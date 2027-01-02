import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appendDecisionEvent, makeDecisionWithdrawnEvent } from '../decisions/event-log.js';
import { listDecisions } from '../decisions/projection.js';
import * as remote from '../decisions/remote-persist.js';
import type { GitRunner } from '../decisions/remote-persist.js';
import {
  formatPrAlarms,
  runPrAlarmTick,
  VERDICT_CHECK_NAME,
  type PrAlarmDeps,
} from './pr-alarms.js';

const NOW = new Date('2026-12-13T18:00:00Z');
const runner: GitRunner = (_c, _a, _o) => ({ status: 1, stdout: '', stderr: '' });

let root: string;
let board: string;
let work: string;

function snapshot(prs: unknown[]): void {
  writeFileSync(
    path.join(board, 'pr-snapshot.json'),
    JSON.stringify({ fetchedAt: NOW.toISOString(), prs }),
  );
}
const pr = (over: Record<string, unknown> = {}) => ({
  number: 7,
  headRefName: 'ai-sdlc/aisdlc-7-x',
  headRefOid: 'a'.repeat(40),
  createdAt: '2026-12-13T17:00:00Z',
  statusCheckRollup: [],
  ...over,
});
const deps = (over: Partial<PrAlarmDeps> = {}): PrAlarmDeps => ({
  boardDir: board,
  workDir: work,
  now: () => NOW,
  runner,
  env: { AI_SDLC_REMOTE_DECISIONS: '0', AI_SDLC_DECISIONS_REMOTE: '0' },
  headVerdict: () => 'present',
  listRuns: () => [],
  bootTime: () => new Date(0),
  ...over,
});

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pr-alarms-'));
  board = path.join(root, 'board');
  work = path.join(root, 'work');
  mkdirSync(board, { recursive: true });
  mkdirSync(path.join(work, '.ai-sdlc'), { recursive: true });
  writeFileSync(
    path.join(work, '.ai-sdlc', 'kpi.yaml'),
    `apiVersion: ai-sdlc.io/v1alpha1
kind: KpiConfig
metadata:
  name: kpi
spec:
  time-to-land:
    target: 24
    window: 1h
    owner: operator-dispatch
    breachAfter: 1h
`,
  );
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('CI', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const scopes = (): string[] =>
  listDecisions({ workDir: work }).decisions.map((d) => d.metadata.scope);

describe('runPrAlarmTick', () => {
  it('raises one late-pr alarm across ticks, with age and per-state times', async () => {
    snapshot([pr({ createdAt: '2026-12-11T18:00:00Z' })]);
    writeFileSync(
      path.join(board, 'kpi-observations.json'),
      JSON.stringify({
        snapshotAt: NOW.toISOString(),
        prs: {
          '7': {
            head: 'a',
            rounds: 0,
            state: 'CI',
            at: NOW.toISOString(),
            lastSeen: NOW.toISOString(),
            seconds: { DIRTY: 7200, BEHIND: 0, CI: 3600, REVIEW: 0 },
          },
        },
      }),
    );
    const first = await runPrAlarmTick(deps());
    const second = await runPrAlarmTick(deps());
    const third = await runPrAlarmTick(deps());
    expect(first.alarms).toHaveLength(1);
    expect(second.alarms).toHaveLength(0);
    expect(third.alarms).toHaveLength(0);
    expect(first.alarms[0].cause).toBe('late-pr');
    expect(first.alarms[0].owner).toBe('operator-dispatch');
    expect(scopes()).toEqual(['kpi-alarm:late-pr']);
    const body = listDecisions({ workDir: work }).decisions[0].spec.body ?? '';
    expect(body).toContain('age 48h');
    expect(body).toContain('DIRTY 2h');
    expect(body).toContain('CI 1h');
    expect(formatPrAlarms(first).at(-1)).toBe(
      'kpi alarms by cause: late-pr 1, push-before-verdict 0, duplicate-gate-run 0',
    );
  });

  it('raises nothing for a young PR or when no targets exist', async () => {
    snapshot([pr()]);
    expect((await runPrAlarmTick(deps())).alarms).toHaveLength(0);
    rmSync(path.join(work, '.ai-sdlc', 'kpi.yaml'));
    snapshot([pr({ createdAt: '2026-01-01T00:00:00Z' })]);
    expect((await runPrAlarmTick(deps())).alarms).toHaveLength(0);
  });

  it('raises push-before-verdict only for a missing verdict', async () => {
    const check = { name: VERDICT_CHECK_NAME, status: 'IN_PROGRESS' };
    snapshot([pr({ statusCheckRollup: [check] })]);
    for (const status of ['present', 'carried', 'unknown'] as const) {
      expect((await runPrAlarmTick(deps({ headVerdict: () => status }))).alarms).toHaveLength(0);
    }
    const hit = await runPrAlarmTick(
      deps({ headVerdict: () => 'missing', pushSource: () => 'update-branch' }),
    );
    expect(hit.alarms).toHaveLength(1);
    expect(hit.alarms[0].cause).toBe('push-before-verdict');
    expect(listDecisions({ workDir: work }).decisions[0].spec.body).toContain('update-branch');
    // not again for the same head
    expect((await runPrAlarmTick(deps({ headVerdict: () => 'missing' }))).alarms).toHaveLength(0);
  });

  it('ignores a finished verdict check', async () => {
    snapshot([pr({ statusCheckRollup: [{ name: VERDICT_CHECK_NAME, status: 'COMPLETED' }] })]);
    expect((await runPrAlarmTick(deps({ headVerdict: () => 'missing' }))).alarms).toHaveLength(0);
  });

  it('raises one duplicate-gate-run alarm naming both run ids', async () => {
    const c = (id: string) => ({
      name: 'gate',
      workflowName: 'AI-SDLC PR Ready Gate',
      status: 'COMPLETED',
      detailsUrl: `https://github.com/o/r/actions/runs/${id}/job/1`,
    });
    snapshot([pr({ statusCheckRollup: [c('111'), c('222')] })]);
    const listRuns = vi.fn(() => [
      { id: '111', event: 'pull_request' },
      { id: '222', event: 'workflow_dispatch' },
    ]);
    const r = await runPrAlarmTick(deps({ listRuns }));
    expect(r.alarms).toHaveLength(1);
    expect(r.alarms[0].cause).toBe('duplicate-gate-run');
    const body = listDecisions({ workDir: work }).decisions[0].spec.body ?? '';
    expect(body).toContain('run 111 (event pull_request; action not read');
    expect(body).toContain('run 222 (event workflow_dispatch; action none');
    expect((await runPrAlarmTick(deps({ listRuns }))).alarms).toHaveLength(0);
    expect(listRuns).toHaveBeenCalledTimes(1);
  });

  it('does not alarm for one run id', async () => {
    const c = (job: string) => ({
      name: job,
      workflowName: 'W',
      detailsUrl: `https://x/actions/runs/5/job/${job}`,
    });
    snapshot([pr({ statusCheckRollup: [c('1'), c('2')] })]);
    expect((await runPrAlarmTick(deps())).alarms).toHaveLength(0);
  });

  it('formats nothing for no alarms and reads state file', async () => {
    snapshot([]);
    const r = await runPrAlarmTick(deps());
    expect(formatPrAlarms(r)).toEqual([]);
  });

  it('default probes: ls-remote present means no alarm; gh run list names events', async () => {
    const calls: string[] = [];
    const mk =
      (lsOut: string): GitRunner =>
      (cmd, args) => {
        calls.push(`${cmd} ${args.slice(0, 2).join(' ')}`);
        if (cmd === 'gh') {
          return {
            status: 0,
            stdout: JSON.stringify([{ databaseId: 1, event: 'push', workflowName: 'W' }]),
            stderr: '',
          };
        }
        if (args[0] === 'ls-remote') return { status: 0, stdout: lsOut, stderr: '' };
        return { status: 1, stdout: '', stderr: '' };
      };
    const check = { name: VERDICT_CHECK_NAME, status: 'QUEUED' };
    snapshot([pr({ statusCheckRollup: [check] })]);
    const present = await runPrAlarmTick({
      ...deps({ runner: mk('abc\trefs/x') }),
      headVerdict: undefined,
    });
    expect(present.alarms).toHaveLength(0);
    // the ref is missing and the head cannot be fetched: unknown, so no alarm
    const unknown = await runPrAlarmTick({ ...deps({ runner: mk('') }), headVerdict: undefined });
    expect(unknown.alarms).toHaveLength(0);
    const d = (id: string) => ({
      name: 'g',
      workflowName: 'W',
      detailsUrl: `https://x/actions/runs/${id}/job/1`,
    });
    snapshot([pr({ number: 8, statusCheckRollup: [d('1'), d('2')] })]);
    const dup = await runPrAlarmTick({ ...deps({ runner: mk('') }), listRuns: undefined });
    expect(dup.alarms).toHaveLength(1);
    expect(listDecisions({ workDir: work }).decisions.at(-1)?.spec.body).toContain(
      'run 1 (event push; action none',
    );
    expect(calls.some((c) => c.startsWith('gh run'))).toBe(true);
  });

  it('default probe: a fetched head with no carry-forward is missing', async () => {
    const run: GitRunner = (cmd, args) => {
      if (args[0] === 'ls-remote') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'fetch') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'merge-base') return { status: 0, stdout: 'c'.repeat(40) + '\n', stderr: '' };
      return { status: 1, stdout: '', stderr: cmd };
    };
    snapshot([pr({ statusCheckRollup: [{ name: VERDICT_CHECK_NAME, status: 'IN_PROGRESS' }] })]);
    const r = await runPrAlarmTick({ ...deps({ runner: run }), headVerdict: undefined });
    expect(r.alarms.map((a) => a.cause)).toEqual(['push-before-verdict']);
  });

  it('default probe: a record below the base policy tier is not a review', async () => {
    const run: GitRunner = (_cmd, args) => {
      const ok = (stdout: string) => ({ status: 0, stdout, stderr: '' });
      if (args[0] === 'ls-remote') return ok('abc\trefs/x');
      if (args[0] === 'ls-tree') return ok('blob\n');
      if (args[0] === 'show' && args[1]!.endsWith('independence-policy.yaml')) {
        return ok('requiredTier: attested\n');
      }
      // The record cannot be read back, so it cannot meet the tier.
      return { status: 1, stdout: '', stderr: '' };
    };
    snapshot([pr({ statusCheckRollup: [{ name: VERDICT_CHECK_NAME, status: 'QUEUED' }] })]);
    const r = await runPrAlarmTick({ ...deps({ runner: run }), headVerdict: undefined });
    expect(r.alarms.map((a) => a.cause)).toEqual(['push-before-verdict']);
    expect(listDecisions({ workDir: work }).decisions.at(-1)?.spec.body).toContain(
      'below the required independence tier',
    );
  });

  // AISDLC-1668
  const check = (name: string, run: number) => ({
    name,
    workflowName: 'PR Ready Gate',
    status: 'COMPLETED',
    detailsUrl: `https://github.com/o/r/actions/runs/${run}/job/1`,
  });
  const manyJobs = () =>
    pr({
      statusCheckRollup: ['Lint', 'Typecheck', 'Build'].flatMap((n) => [check(n, 1), check(n, 2)]),
    });
  const stateFile = () => path.join(board, 'kpi-alarms.json');

  it('opens one duplicate-gate-run decision for a workflow with several doubled jobs', async () => {
    snapshot([manyJobs()]);
    const r = await runPrAlarmTick(deps());
    expect(r.alarms).toHaveLength(1);
    expect(scopes()).toEqual(['kpi-alarm:duplicate-gate-run']);
  });

  it.each(['open', 'withdrawn'])(
    'does not reopen a %s catalog decision when the state file is lost',
    async (lifecycle) => {
      snapshot([{ ...manyJobs(), createdAt: '2026-12-11T18:00:00Z' }]);
      const first = await runPrAlarmTick(deps());
      expect(first.alarms).toHaveLength(2);
      if (lifecycle === 'withdrawn') {
        for (const a of first.alarms) {
          appendDecisionEvent(
            makeDecisionWithdrawnEvent({
              decisionId: a.decisionId,
              reason: 'duplicate',
              by: 'planner',
              now: NOW,
            }),
            { workDir: work },
          );
        }
      }
      expect((await runPrAlarmTick(deps())).alarms).toHaveLength(0);
      rmSync(stateFile());
      // A later clock changes the late-pr summary; it is still the same alarm.
      const later = () => new Date(NOW.getTime() + 3_600_000);
      expect((await runPrAlarmTick(deps({ now: later }))).alarms).toHaveLength(0);
      expect(scopes()).toHaveLength(2);
      expect(Object.keys(JSON.parse(readFileSync(stateFile(), 'utf-8')).fired)).toHaveLength(2);
    },
  );

  it('keeps the keys already raised when a later decision fails, and says why', async () => {
    snapshot([
      pr({ createdAt: '2026-12-11T18:00:00Z' }),
      pr({ number: 8, createdAt: '2026-12-11T18:00:00Z' }),
    ]);
    const spy = vi.spyOn(remote, 'nextDecisionIdDurable');
    spy.mockReturnValueOnce('DEC-0001').mockImplementationOnce(() => {
      throw new Error('open-PR scan failed');
    });
    const r = await runPrAlarmTick(deps());
    expect(r.alarms.map((a) => a.key)).toEqual(['late-pr/7']);
    expect(Object.keys(JSON.parse(readFileSync(stateFile(), 'utf-8')).fired)).toEqual([
      'late-pr/7',
    ]);
    expect(readFileSync(path.join(board, 'tick-log.jsonl'), 'utf-8')).toContain(
      '[kpi-alarms] late-pr/8 not raised: open-PR scan failed',
    );
    spy.mockRestore();
    expect((await runPrAlarmTick(deps())).alarms.map((a) => a.key)).toEqual(['late-pr/8']);
  });

  // AISDLC-1677
  const gateRollup = (...ids: number[]) =>
    pr({ statusCheckRollup: ids.map((id) => check('Detect Changes', id)) });
  const run = (id: number, createdAt: string, over: Record<string, string> = {}) => ({
    id: String(id),
    event: 'pull_request',
    status: 'completed',
    createdAt,
    ...over,
  });
  const fullJobs = () => [
    { name: 'Detect Changes', conclusion: 'success' },
    { name: 'Build & Test', conclusion: 'success' },
  ];
  const draftJobs = () => [
    { name: 'Detect Changes', conclusion: 'success' },
    { name: 'Build & Test', conclusion: 'skipped' },
  ];
  const body = (): string => listDecisions({ workDir: work }).decisions[0].spec.body ?? '';

  it('skips the push plus ready-flip pair and does not read it again (DEC-0562)', async () => {
    snapshot([gateRollup(50713683912, 50713686195)]);
    const listRuns = vi.fn(() => [
      run(50713683912, '2026-12-13T02:21:18Z'),
      run(50713686195, '2026-12-13T02:21:19Z'),
    ]);
    const readyFlips = vi.fn(() => ['2026-12-13T02:21:17Z']);
    const d = deps({ listRuns, readyFlips, listJobs: fullJobs });
    expect((await runPrAlarmTick(d)).alarms).toHaveLength(0);
    expect((await runPrAlarmTick(d)).alarms).toHaveLength(0);
    expect(listRuns).toHaveBeenCalledTimes(1);
    expect(readyFlips).toHaveBeenCalledTimes(1);
    expect(scopes()).toEqual([]);
  });

  it('alarms for two full runs with no ready flip within 60s', async () => {
    snapshot([gateRollup(1, 2)]);
    const r = await runPrAlarmTick(
      deps({
        listRuns: () => [run(1, '2026-12-13T02:21:18Z'), run(2, '2026-12-13T02:30:00Z')],
        readyFlips: () => ['2026-12-13T02:21:17Z'],
        listJobs: fullJobs,
      }),
    );
    expect(r.alarms).toHaveLength(1);
    expect(body()).toContain('has 2 runs');
    expect(body()).toContain('action ready_for_review or synchronize, next to a ready flip');
    expect(body()).toContain('action opened, synchronize or reopened, no ready flip within 60s');
  });

  it('alarms for three full runs next to a ready flip', async () => {
    snapshot([gateRollup(1, 2, 3)]);
    const at = '2026-12-13T02:21:18Z';
    const r = await runPrAlarmTick(
      deps({
        listRuns: () => [run(1, at), run(2, at), run(3, at)],
        readyFlips: () => [at],
        listJobs: fullJobs,
      }),
    );
    expect(r.alarms).toHaveLength(1);
    expect(body()).toContain('has 3 runs');
  });

  it('does not count a draft run made long before the ready flip (DEC-0563)', async () => {
    snapshot([gateRollup(50721187904, 50721563372)]);
    const readyFlips = vi.fn(() => ['2026-12-13T03:29:58Z']);
    const r = await runPrAlarmTick(
      deps({
        listRuns: () => [
          run(50721187904, '2026-12-13T03:26:35Z'),
          run(50721563372, '2026-12-13T03:30:00Z'),
        ],
        listJobs: (id) => (id === '50721187904' ? draftJobs() : fullJobs()),
        readyFlips,
      }),
    );
    expect(r.alarms).toHaveLength(0);
    expect(readyFlips).not.toHaveBeenCalled();
  });

  it('waits for a running run that only shows detect, then judges it', async () => {
    snapshot([gateRollup(1, 2)]);
    const at = '2026-12-13T02:00:00Z';
    const jobs = () => [{ name: 'Detect Changes' }];
    const running = () => [run(1, at), run(2, at, { status: 'in_progress' })];
    const first = await runPrAlarmTick(
      deps({ listRuns: running, listJobs: (id) => (id === '1' ? fullJobs() : jobs()) }),
    );
    expect(first.alarms).toHaveLength(0);
    const second = await runPrAlarmTick(
      deps({ listRuns: () => [run(1, at), run(2, at)], listJobs: fullJobs }),
    );
    expect(second.alarms).toHaveLength(1);
    expect(body()).toContain('the PR timeline was unreadable');
  });

  it('reads jobs and the timeline through gh, and only for a head with two runs', async () => {
    const calls: string[] = [];
    const gh: GitRunner = (cmd, args) => {
      calls.push(`${cmd} ${args[0]} ${args[1]}`);
      const ok = (stdout: string) => ({ status: 0, stdout, stderr: '' });
      if (args[1] === 'list') {
        return ok(
          JSON.stringify(
            [1, 2].map((databaseId) => ({
              databaseId,
              event: 'pull_request',
              status: 'completed',
              createdAt: '2026-12-13T02:21:18Z',
            })),
          ),
        );
      }
      if (args[1] === 'view') return ok(JSON.stringify({ jobs: fullJobs() }));
      return ok('2026-12-13T02:21:17Z\n');
    };
    const real = () => ({ ...deps({ runner: gh }), listRuns: undefined });
    snapshot([gateRollup(1)]);
    expect((await runPrAlarmTick(real())).alarms).toHaveLength(0);
    expect(calls).toEqual([]);
    snapshot([gateRollup(1, 2)]);
    expect((await runPrAlarmTick(real())).alarms).toHaveLength(0);
    expect(calls).toEqual([
      'gh run list',
      'gh run view',
      'gh run view',
      'gh api repos/{owner}/{repo}/issues/7/timeline',
    ]);
  });

  // AISDLC-1722
  const skippedJobs = () => [
    { name: 'Detect Changes', conclusion: 'skipped' },
    { name: 'Build & Test', conclusion: 'skipped' },
  ];
  const at = (ids: number[]) => () => ids.map((id) => run(id, '2026-12-13T02:00:00Z'));

  it('raises no alarm for two runs whose jobs were all skipped', async () => {
    snapshot([gateRollup(1, 2)]);
    const r = await runPrAlarmTick(deps({ listRuns: at([1, 2]), listJobs: skippedJobs }));
    expect(r.alarms).toHaveLength(0);
    expect(scopes()).toEqual([]);
  });

  it.each([
    [[1, 2], 0],
    [[1, 2, 3], 1],
  ])('does not count the all-skipped run 1 among runs %j', async (ids, alarms) => {
    snapshot([gateRollup(...ids)]);
    const r = await runPrAlarmTick(
      deps({
        listRuns: at(ids),
        listJobs: (id) => (id === '1' ? skippedJobs() : fullJobs()),
        readyFlips: () => [],
      }),
    );
    expect(r.alarms).toHaveLength(alarms);
    if (alarms) {
      expect(body()).toContain('has 2 runs');
      expect(body()).toContain('all jobs skipped, not counted');
    }
  });

  it('counts a run whose job list is empty', async () => {
    snapshot([gateRollup(1, 2)]);
    const r = await runPrAlarmTick(
      deps({ listRuns: at([1, 2]), listJobs: () => [], readyFlips: () => [] }),
    );
    expect(r.alarms).toHaveLength(1);
  });

  it('counts a running run whose listed jobs are all skipped', async () => {
    snapshot([gateRollup(1, 2)]);
    const listRuns = () => [
      run(1, '2026-12-13T02:00:00Z'),
      run(2, '2026-12-13T02:00:00Z', { status: 'in_progress' }),
    ];
    const r = await runPrAlarmTick(
      deps({
        listRuns,
        listJobs: (id) => (id === '1' ? fullJobs() : skippedJobs()),
        readyFlips: () => [],
      }),
    );
    expect(r.alarms).toHaveLength(1);
  });

  it.each(['not json', '{}'])('counts a run whose jobs read as %s', async (stdout) => {
    snapshot([gateRollup(1, 2)]);
    const r = await runPrAlarmTick(
      deps({
        runner: (cmd) => ({ status: cmd === 'gh' ? 0 : 1, stdout, stderr: '' }),
        listRuns: () => [run(1, '2026-12-13T02:00:00Z')],
        readyFlips: () => [],
      }),
    );
    expect(r.alarms).toHaveLength(1);
    expect(body()).toContain('jobs unreadable');
    expect(body()).toContain('run 2 (event and action not read: not in `gh run list`)');
  });

  // AISDLC-1892
  const after = (minutes: number) => () => new Date(NOW.getTime() + minutes * 60_000);
  const failed = () => undefined;

  it('raises nothing on one failed run list and reads it again next tick', async () => {
    snapshot([gateRollup(1, 2)]);
    const listRuns = vi.fn(failed);
    expect((await runPrAlarmTick(deps({ listRuns }))).alarms).toHaveLength(0);
    expect((await runPrAlarmTick(deps({ listRuns, now: after(1) }))).alarms).toHaveLength(0);
    expect(listRuns).toHaveBeenCalledTimes(2);
    expect(scopes()).toEqual([]);
  });

  it.each([
    ['only skipped jobs', skippedJobs, 0],
    ['real work', fullJobs, 1],
  ])('judges a good read after a failed one: runs with %s', async (_name, listJobs, alarms) => {
    snapshot([gateRollup(1, 2)]);
    await runPrAlarmTick(deps({ listRuns: failed }));
    const r = await runPrAlarmTick(
      deps({ listRuns: at([1, 2]), listJobs, readyFlips: () => [], now: after(1) }),
    );
    expect(r.alarms).toHaveLength(alarms);
    expect(JSON.parse(readFileSync(stateFile(), 'utf-8')).unread).toEqual({});
  });

  it('raises the not-read alarm once reads have failed for 60 minutes', async () => {
    snapshot([gateRollup(1, 2)]);
    const tick = (minutes: number) =>
      runPrAlarmTick(deps({ listRuns: failed, now: after(minutes) }));
    expect((await tick(0)).alarms).toHaveLength(0);
    expect((await tick(59)).alarms).toHaveLength(0);
    expect((await tick(60)).alarms).toHaveLength(1);
    expect(body()).toContain('Event and action not read: `gh run list` failed');
    expect((await tick(61)).alarms).toHaveLength(0);
  });

  it('starts the wait again after a good read', async () => {
    snapshot([gateRollup(1, 2)]);
    await runPrAlarmTick(deps({ listRuns: failed }));
    // A run still going: no verdict yet, but the list was read.
    await runPrAlarmTick(
      deps({
        listRuns: () => [run(1, NOW.toISOString(), { status: 'in_progress' }), run(2, '')],
        listJobs: () => [{ name: 'Detect Changes' }],
        now: after(30),
      }),
    );
    const r = await runPrAlarmTick(deps({ listRuns: failed, now: after(61) }));
    expect(r.alarms).toHaveLength(0);
  });

  it('forgets an unread head after the retention time', async () => {
    snapshot([gateRollup(1, 2)]);
    await runPrAlarmTick(deps({ listRuns: failed }));
    snapshot([]);
    await runPrAlarmTick(deps({ now: after(31 * 24 * 60) }));
    expect(JSON.parse(readFileSync(stateFile(), 'utf-8')).unread).toEqual({});
  });
});
