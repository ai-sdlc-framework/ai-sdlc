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
    expect(body).toContain('run 111 (event pull_request)');
    expect(body).toContain('run 222 (event workflow_dispatch)');
    expect((await runPrAlarmTick(deps({ listRuns }))).alarms).toHaveLength(0);
    expect(listRuns).toHaveBeenCalledTimes(1);
  });

  it('does not alarm for one run id, and tolerates an unreadable run list', async () => {
    const c = (job: string) => ({
      name: job,
      workflowName: 'W',
      detailsUrl: `https://x/actions/runs/5/job/${job}`,
    });
    snapshot([pr({ statusCheckRollup: [c('1'), c('2')] })]);
    expect((await runPrAlarmTick(deps())).alarms).toHaveLength(0);
    const d = (id: string) => ({
      name: 'g',
      workflowName: 'W',
      detailsUrl: `https://x/actions/runs/${id}/job/1`,
    });
    snapshot([pr({ statusCheckRollup: [d('1'), d('2')] })]);
    const r = await runPrAlarmTick(deps({ listRuns: () => undefined }));
    expect(r.alarms).toHaveLength(1);
    expect(listDecisions({ workDir: work }).decisions[0].spec.body).toContain('event unknown');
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
      'run 1 (event push)',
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
});
