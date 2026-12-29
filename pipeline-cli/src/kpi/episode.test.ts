/**
 * AISDLC-1532 — hermetic: a local bare repo is `origin`; `gh` is injected (no network).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  appendDecisionEvent,
  makeDecisionWithdrawnEvent,
  makeKpiAcknowledgedEvent,
  makeOperatorAnsweredEvent,
  makeSupersededEvent,
  resolveDecisionsDir,
} from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { listDecisions } from '../decisions/projection.js';
import { episodeViews } from './episode-view.js';
import {
  defaultRunner,
  DECISIONS_SYNC_BRANCH,
  type GitRunner,
} from '../decisions/remote-persist.js';
import { claimNext, ensureBoardDirs, writeManifest } from '../dispatch/board.js';
import { readHold, writeHold } from '../hierarchy/hold.js';
import { computeFlowKpis, type FlowPr } from './flow.js';
import {
  BREACH_STATE_FILENAME,
  drivingPrs,
  formatKpiEpisodes,
  runKpiEpisodeTick,
  type KpiEpisodeTickResult,
} from './episode.js';
import { KPI_CONFIG_REL } from './targets.js';

const T0 = Date.parse('2026-03-01T00:00:00.000Z');
const at = (hours: number): Date => new Date(T0 + hours * 3_600_000);

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const runner: GitRunner = (cmd, args, opts) =>
  cmd === 'gh' ? { status: 0, stdout: '[]', stderr: '' } : defaultRunner(cmd, args, opts);

let root: string;
let origin: string;
let work: string;
let board: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'kpi-episode-'));
  origin = path.join(root, 'origin.git');
  work = path.join(root, 'work');
  board = path.join(root, 'board');
  // The untrusted-run rule reads process.env only; CI would otherwise block the fixture push.
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('AI_SDLC_UNTRUSTED_RUN', '');
  env = { ...process.env };
  delete env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST;
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(root, 'clone', origin, work);
  git(work, 'config', 'user.email', 't@t.invalid');
  git(work, 'config', 'user.name', 't');
  writeFileSync(path.join(work, 'README.md'), 'x');
  git(work, 'add', '.');
  git(work, 'commit', '-m', 'init');
  git(work, 'push', '-u', 'origin', 'HEAD:main');
  writeTargets();
});
afterEach(() => {
  vi.unstubAllEnvs();
  removeFixtureDir(root);
});

function writeTargets(extra = ''): void {
  mkdirSync(path.join(work, '.ai-sdlc'), { recursive: true });
  writeFileSync(
    path.join(work, KPI_CONFIG_REL),
    [
      'apiVersion: ai-sdlc.io/v1alpha1',
      'kind: KpiConfig',
      'spec:',
      '  open-task-prs:',
      '    target: { count: 1, oldestAgeHours: 1000 }',
      '    window: 4h',
      '    owner: operator-dispatch',
      '    breachAfter: 2h',
      extra,
    ].join('\n'),
  );
}

const open = (n: number): FlowPr => ({
  number: n,
  headRefName: `ai-sdlc/aisdlc-${n}-x`,
  state: 'OPEN',
  createdAt: at(-n).toISOString(),
  mergeStateStatus: n === 2 ? 'DIRTY' : 'BEHIND',
});
const PAST = [open(1), open(2)];
const WITHIN = [open(1)];

function tick(
  hours: number,
  prs: FlowPr[],
  over: { runner?: GitRunner; deliverWakes?: boolean } = {},
): KpiEpisodeTickResult {
  return runKpiEpisodeTick({
    boardDir: board,
    workDir: work,
    now: () => at(hours),
    report: computeFlowKpis(prs, undefined, at(hours)),
    listed: prs,
    runner,
    env,
    ...over,
  });
}

const episodes = () =>
  listDecisions({ workDir: work }).decisions.filter((d) => d.metadata.scope.startsWith('kpi:'));

/** Commit one episode to a branch of origin from a separate clone, as another checkout would. */
function remoteEpisode(
  branch: string,
  id: string,
  hours: number,
  scope = 'kpi:open-task-prs',
): void {
  const other = path.join(root, `other-${id}`);
  git(root, 'clone', origin, other);
  git(other, 'config', 'user.email', 'o@o.invalid');
  git(other, 'config', 'user.name', 'o');
  if (git(other, 'ls-remote', '--heads', 'origin', branch)) git(other, 'checkout', branch);
  else git(other, 'checkout', '-B', branch);
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: id,
      source: 'ad-hoc',
      scope,
      summary: 'elsewhere',
      options: [{ id: 'recovered', description: 'r' }],
      by: 'other',
      now: at(hours),
    }),
    { workDir: other },
  );
  git(other, 'add', '-f', path.relative(other, resolveDecisionsDir(other)));
  git(other, 'commit', '-m', id);
  git(other, 'push', 'origin', `HEAD:${branch}`);
}

describe('runKpiEpisodeTick', () => {
  it('names the largest stage in a new time-to-land record', () => {
    writeTargets(
      '  time-to-land: { target: 1, window: 4h, owner: operator-dispatch, breachAfter: 2h }',
    );
    const late: FlowPr[] = [
      {
        number: 9,
        headRefName: 'ai-sdlc/aisdlc-9-x',
        state: 'MERGED',
        createdAt: at(-10).toISOString(),
        mergedAt: at(0).toISOString(),
      },
    ];
    const observations = {
      snapshotAt: at(0).toISOString(),
      prs: {
        '9': {
          head: 'a',
          rounds: 0,
          state: null,
          at: at(0).toISOString(),
          lastSeen: at(0).toISOString(),
          seconds: { DIRTY: 0, BEHIND: 0, CI: 0, REVIEW: 0 },
          stages: {
            last: { at: at(0).getTime(), draft: false, working: false },
            readyAt: at(-7).getTime(),
            worked: [],
            idle: [],
            waits: [],
          },
        },
      },
    };
    const run = (hours: number): void => {
      runKpiEpisodeTick({
        boardDir: board,
        workDir: work,
        now: () => at(hours),
        report: computeFlowKpis(late, observations, at(hours)),
        listed: late,
        runner,
        env,
      });
    };
    run(1);
    run(3);
    const d = episodes().find((x) => x.metadata.scope === 'kpi:time-to-land');
    expect(d?.spec.body).toContain(
      'Largest stage: ready until merged, 70% of the time (7h in all, p90 7h).',
    );
  });

  it('opens exactly one record after breachAfter, with series, target and driving PRs', () => {
    expect(tick(0, PAST).opened).toEqual([]);
    expect(tick(1, PAST).opened).toEqual([]);
    expect(episodes()).toHaveLength(0);
    const r = tick(2, PAST);
    expect(r.opened).toHaveLength(1);
    expect(tick(3, PAST).opened).toEqual([]);
    expect(episodes()).toHaveLength(1);
    const d = episodes()[0];
    expect(d.metadata.scope).toBe('kpi:open-task-prs');
    expect(d.spec.body).toContain('Target: {"count":1,"oldestAgeHours":1000}');
    expect(d.spec.body).toContain('2026-03-01T00:00:00.000Z 2 open');
    expect(d.spec.body).toContain('open #2 ai-sdlc/aisdlc-2-x: DIRTY');
    expect(formatKpiEpisodes(r)[0]).toContain('opened');
    // Persisted for the other checkouts.
    expect(git(origin, 'branch', '--list', DECISIONS_SYNC_BRANCH)).toContain('decisions-sync');
  });

  it('opens none when the KPI returns within target before breachAfter', () => {
    tick(0, PAST);
    tick(1, WITHIN);
    tick(2, PAST);
    expect(tick(3, PAST).opened).toEqual([]);
    expect(episodes()).toHaveLength(0);
  });

  it('never opens one for landings per day or closed-unmerged', () => {
    writeTargets('  closed-unmerged: { target: 0, window: 7d, owner: planner, breachAfter: 0h }\n');
    const many: FlowPr[] = Array.from({ length: 40 }, (_, i) => ({
      number: 100 + i,
      headRefName: `ai-sdlc/aisdlc-${100 + i}-x`,
      state: i < 20 ? 'MERGED' : 'CLOSED',
      createdAt: at(-1).toISOString(),
      mergedAt: i < 20 ? at(0).toISOString() : null,
      closedAt: at(0).toISOString(),
    }));
    tick(0, many);
    tick(5, many);
    expect(episodes()).toHaveLength(0);
  });

  it('breaches time-to-land and a landing ratio below target', () => {
    writeTargets(
      [
        '  time-to-land: { target: 5, window: 1h, owner: operator-dispatch, breachAfter: 0h }',
        '  landing-ratio: { target: 1, window: 1h, owner: operator-dispatch, breachAfter: 0h }',
      ].join('\n'),
    );
    const prs: FlowPr[] = [
      {
        number: 7,
        headRefName: 'ai-sdlc/aisdlc-7-x',
        state: 'MERGED',
        createdAt: at(-10).toISOString(),
        mergedAt: at(0).toISOString(),
      },
      { ...open(1), createdAt: at(-9).toISOString() },
    ];
    const r = tick(0, prs);
    expect(r.opened.map((o) => o.kpi).sort()).toEqual(['landing-ratio', 'time-to-land']);
    const ttl = episodes().find((d) => d.metadata.scope === 'kpi:time-to-land');
    expect(ttl?.spec.body).toContain('landed #7');
    // No data at all moves neither timer.
    expect(tick(2, []).closed).toEqual([]);
  });

  it('closes after one window within target, records recovery, and links a reopen', () => {
    tick(0, PAST);
    const first = tick(2, PAST).opened[0].decisionId;
    expect(tick(3, WITHIN).closed).toEqual([]);
    expect(tick(6, WITHIN).closed).toEqual([]);
    const r = tick(7, WITHIN);
    expect(r.closed).toEqual([{ kpi: 'open-task-prs', decisionId: first, recoveryHours: 1 }]);
    expect(formatKpiEpisodes(r)[0]).toContain('recovered after 1h');
    expect(episodes()[0].status.lifecycle).toBe('withdrawn');
    expect(episodes()[0].decisionLog.map((e) => e.type)).not.toContain('operator-answered');
    expect(episodeViews(episodes())[0].recovered).toBe(true);
    expect(JSON.stringify(episodes()[0].decisionLog)).toContain(
      'recovered at 2026-03-01T03:00:00.000Z',
    );

    tick(8, PAST);
    const again = tick(10, PAST);
    expect(again.opened[0].reopenOf).toBe(first);
    expect(formatKpiEpisodes(again)[0]).toContain(`reopen of ${first}`);
    const second = episodes().find((d) => d.metadata.id === again.opened[0].decisionId);
    expect(second?.spec.contextRef).toBe(first);
    expect(second?.spec.body).toContain(`Reopen of ${first}`);
  });

  const closeByHand = {
    'answered mitigate': (decisionId: string) =>
      makeOperatorAnsweredEvent({
        decisionId,
        chosenOptionId: 'mitigate',
        by: 'owner',
        now: at(3),
      }),
    'answered recovered by a person': (decisionId: string) =>
      makeOperatorAnsweredEvent({
        decisionId,
        chosenOptionId: 'recovered',
        by: 'owner',
        now: at(3),
      }),
    superseded: (decisionId: string) =>
      makeSupersededEvent({
        decisionId,
        supersededBy: 'DEC-0999',
        reason: 'r',
        by: 'owner',
        now: at(3),
      }),
    withdrawn: (decisionId: string) =>
      makeDecisionWithdrawnEvent({ decisionId, reason: 'r', by: 'owner', now: at(3) }),
  };

  it.each(Object.entries(closeByHand))(
    'a record %s while still past target is not replaced until the KPI has been within target',
    (_name, close) => {
      tick(0, PAST);
      const first = tick(2, PAST).opened[0].decisionId;
      appendDecisionEvent(close(first), { workDir: work });
      expect(tick(4, PAST).opened).toEqual([]);
      expect(tick(20, PAST).opened).toEqual([]);
      expect(episodes()).toHaveLength(1);

      // One reading within target, then a later breach: a new record, linked as a reopen.
      tick(21, WITHIN);
      expect(tick(22, PAST).opened).toEqual([]);
      expect(tick(24, PAST).opened[0]?.reopenOf).toBe(first);
      expect(episodes()).toHaveLength(2);
    },
  );

  it('a within-target reading from before the closure does not allow a new record', () => {
    tick(0, PAST);
    const first = tick(2, PAST).opened[0].decisionId;
    tick(2.5, WITHIN);
    appendDecisionEvent(closeByHand['answered mitigate'](first), { workDir: work });
    tick(4, PAST);
    expect(tick(8, PAST).opened).toEqual([]);
    expect(episodes()).toHaveLength(1);
  });

  it('links a reopen to the surviving record, not to its closed duplicate', () => {
    remoteEpisode('main', 'DEC-0010', -1);
    remoteEpisode(DECISIONS_SYNC_BRANCH, 'DEC-0011', -2);
    tick(0, PAST);
    tick(2, PAST);
    tick(3, WITHIN);
    expect(tick(7, WITHIN).closed.map((c) => c.decisionId)).toEqual(['DEC-0011']);
    tick(8, PAST);
    expect(tick(10, PAST).opened[0]?.reopenOf).toBe('DEC-0011');
  });

  it.each(['main', DECISIONS_SYNC_BRANCH])('reuses an open record found on %s', (branch) => {
    remoteEpisode(branch, 'DEC-0009', -1);
    tick(0, PAST);
    expect(tick(2, PAST).opened).toEqual([]);
    expect(episodes()).toHaveLength(0);
  });

  it('closes the newer of two open records as a duplicate of the older', () => {
    remoteEpisode('main', 'DEC-0010', -1);
    remoteEpisode(DECISIONS_SYNC_BRANCH, 'DEC-0011', -2);
    tick(0, PAST);
    const r = tick(2, PAST);
    expect(r.duplicates).toEqual([
      { kpi: 'open-task-prs', decisionId: 'DEC-0010', duplicateOf: 'DEC-0011' },
    ]);
    expect(r.opened).toEqual([]);
    expect(formatKpiEpisodes(r)[0]).toContain('duplicate of DEC-0011');
    expect(tick(3, PAST).duplicates).toEqual([]);
  });

  it('a recovery waits a window from a record another checkout opened later', () => {
    tick(0, WITHIN);
    remoteEpisode('main', 'DEC-0012', 5);
    expect(tick(6, WITHIN).closed).toEqual([]);
    expect(tick(9, WITHIN).closed.map((c) => c.decisionId)).toEqual(['DEC-0012']);
  });

  it('opens a new record when a stale local copy was closed on the remote', () => {
    tick(0, PAST);
    const id = tick(2, PAST).opened[0].decisionId;
    const other = path.join(root, 'closer');
    git(root, 'clone', '--branch', DECISIONS_SYNC_BRANCH, origin, other);
    git(other, 'config', 'user.email', 'o@o.invalid');
    git(other, 'config', 'user.name', 'o');
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        decisionId: id,
        chosenOptionId: 'recovered',
        by: 'operator-dispatch',
        now: at(3),
      }),
      { workDir: other },
    );
    git(other, 'add', '-f', path.relative(other, resolveDecisionsDir(other)));
    git(other, 'commit', '-m', 'close');
    git(other, 'push', 'origin', `HEAD:${DECISIONS_SYNC_BRANCH}`);
    // This checkout still reads past target: the closed record is not reused.
    expect(tick(4, PAST).opened[0]?.reopenOf).toBe(id);
  });

  it('opens nothing while the remote cannot be read', () => {
    const offline: GitRunner = (cmd, args, opts) =>
      args[0] === 'fetch' ? { status: 1, stdout: '', stderr: 'offline' } : runner(cmd, args, opts);
    tick(0, PAST, { runner: offline });
    expect(tick(2, PAST, { runner: offline }).opened).toEqual([]);
    expect(episodes()).toHaveLength(0);
  });

  it('does nothing without kpi.yaml', () => {
    rmSync(path.join(work, KPI_CONFIG_REL));
    tick(0, PAST);
    tick(100, PAST);
    expect(episodes()).toHaveLength(0);
  });

  it('reports an invalid file once with the failing key and opens no episode', () => {
    tick(0, PAST);
    writeTargets('  bogus: {}\n');
    const r = tick(5, PAST);
    expect(r.configError).toContain('spec.bogus');
    expect(formatKpiEpisodes(r)[0]).toContain('spec.bogus');
    expect(tick(6, PAST).configError).toBeUndefined();
    expect(episodes()).toHaveLength(0);
    expect(readFileSync(path.join(board, BREACH_STATE_FILENAME), 'utf-8')).toContain('spec.bogus');
  });

  it('an open episode holds nothing: no board hold, and a claim still succeeds', () => {
    tick(0, PAST);
    expect(tick(2, PAST).opened).toHaveLength(1);
    expect(readHold(board)).toBeFalsy();
    ensureBoardDirs(board);
    writeManifest(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-1',
      branch: 'ai-sdlc/aisdlc-1-x',
      worktree: work,
      baseSha: 'a'.repeat(40),
      workerKind: 'any',
      dispatchedAt: at(2).toISOString(),
      dispatchedBy: 'test',
      spec: { taskFile: 'backlog/tasks/aisdlc-1.md', verifyCommands: [] },
    });
    expect(claimNext(board, 'claude-p-shell').claimed).toBe(true);
  });
});

describe('accountability: wakes and notices (AISDLC-1533)', () => {
  const ack = (id: string, hours: number): void => {
    appendDecisionEvent(
      makeKpiAcknowledgedEvent({
        decisionId: id,
        cause: 'ci',
        mitigations: ['retry the flaky job'],
        by: 'operator-dispatch',
        now: at(hours),
      }),
      { workDir: work },
    );
  };

  it('wakes the model once when an episode opens, with the numbers, driving PRs and ack deadline', () => {
    tick(0, PAST);
    expect(tick(1, PAST).wakes).toEqual([]);
    const r = tick(2, PAST);
    expect(r.wakes).toEqual([
      {
        kind: 'opened',
        kpi: 'open-task-prs',
        decisionId: r.opened[0].decisionId,
        owner: 'operator-dispatch',
        reading: '2 open, oldest 4h',
        target: '{"count":1,"oldestAgeHours":1000}',
        prs: expect.arrayContaining([expect.stringContaining('open #2 ai-sdlc/aisdlc-2-x: DIRTY')]),
        ackBy: at(6).toISOString(),
      },
    ]);
    expect(formatKpiEpisodes(r)).toContain(
      `kpi open-task-prs: model woken for ${r.opened[0].decisionId} (opened)`,
    );
    // Nothing else wakes it while the episode is open and inside its window.
    expect(tick(3, PAST).wakes).toEqual([]);
    expect(tick(4, PAST).wakes).toEqual([]);
    expect(tick(5, PAST).notices).toEqual([]);
  });

  it('takes the window from acknowledgeWithin in kpi.yaml', () => {
    writeTargets('');
    const text = readFileSync(path.join(work, KPI_CONFIG_REL), 'utf8');
    writeFileSync(
      path.join(work, KPI_CONFIG_REL),
      text.replace('breachAfter: 2h', 'breachAfter: 2h\n    acknowledgeWithin: 30m'),
    );
    tick(0, PAST);
    expect(tick(2, PAST).wakes[0].ackBy).toBe(
      new Date(at(2).getTime() + 30 * 60_000).toISOString(),
    );
  });

  it('wakes once more and tells the operator once when the window ends unacknowledged', () => {
    tick(0, PAST);
    const id = tick(2, PAST).opened[0].decisionId;
    const end = tick(6, PAST);
    expect(end.wakes).toEqual([
      expect.objectContaining({ kind: 'unacknowledged', decisionId: id, kpi: 'open-task-prs' }),
    ]);
    expect(end.notices).toEqual([
      { key: `kpi-unacknowledged/${id}`, text: expect.stringContaining(`episode ${id}`) },
    ]);
    // Exactly once: later ticks, and a fresh process reading the same state file, send nothing.
    expect(tick(7, PAST)).toMatchObject({ wakes: [], notices: [] });
    expect(tick(30, PAST)).toMatchObject({ wakes: [], notices: [] });
  });

  it('sends nothing at window end for an acknowledged episode', () => {
    tick(0, PAST);
    const id = tick(2, PAST).opened[0].decisionId;
    ack(id, 3);
    expect(tick(6, PAST)).toMatchObject({ wakes: [], notices: [] });
  });

  it('sends nothing at window end for an episode that already closed', () => {
    writeTargets('');
    const text = readFileSync(path.join(work, KPI_CONFIG_REL), 'utf8');
    writeFileSync(
      path.join(work, KPI_CONFIG_REL),
      text
        .replace('window: 4h', 'window: 1h')
        .replace('breachAfter: 2h', 'breachAfter: 2h\n    acknowledgeWithin: 8h'),
    );
    tick(0, PAST);
    tick(2, PAST);
    tick(3, WITHIN);
    expect(tick(4, WITHIN).closed).toHaveLength(1);
    expect(tick(10, WITHIN)).toMatchObject({ wakes: [], notices: [] });
  });

  // Many real git subprocesses: a loaded host takes over the 30 s default.
  it('wakes with kind reopened, and notices the operator once at the third reopen in 7 days', () => {
    tick(0, PAST);
    const first = tick(2, PAST).opened[0].decisionId;
    ack(first, 3);
    let previous = first;
    const reopens: KpiEpisodeTickResult[] = [];
    for (const base of [3, 16, 29]) {
      // within target for one window, then past target for breachAfter
      tick(base + 1, WITHIN);
      expect(tick(base + 5, WITHIN).closed).toHaveLength(1);
      tick(base + 6, PAST);
      const r = tick(base + 8, PAST);
      expect(r.opened[0].reopenOf).toBe(previous);
      expect(r.wakes[0]).toMatchObject({ kind: 'reopened', reopenOf: previous });
      ack(r.opened[0].decisionId, base + 9);
      previous = r.opened[0].decisionId;
      reopens.push(r);
    }
    expect(reopens[0].notices).toEqual([]);
    expect(reopens[1].notices).toEqual([]);
    expect(reopens[2].notices).toEqual([
      {
        key: `kpi-reopen/${previous}`,
        text: expect.stringContaining('reopened 3 times in 7 days'),
      },
    ]);
    // Once: the next ticks of the open episode add nothing.
    expect(tick(40, PAST).notices).toEqual([]);
  }, 120_000);

  it('does not count reopens older than 7 days', () => {
    tick(0, PAST);
    const first = tick(2, PAST).opened[0].decisionId;
    ack(first, 3);
    let previous = first;
    let last: KpiEpisodeTickResult | undefined;
    // three reopens, each 4 days after the last: never three inside 7 days
    for (const base of [3, 99, 195]) {
      tick(base + 1, WITHIN);
      expect(tick(base + 5, WITHIN).closed).toHaveLength(1);
      tick(base + 6, PAST);
      last = tick(base + 8, PAST);
      expect(last.opened[0].reopenOf).toBe(previous);
      ack(last.opened[0].decisionId, base + 9);
      previous = last.opened[0].decisionId;
    }
    expect(last?.notices).toEqual([]);
  });

  it('holds the wakes of a scheduler tick for the next host tick', () => {
    tick(0, PAST);
    const id = tick(2, PAST, { deliverWakes: false }).opened[0].decisionId;
    const held = tick(3, PAST);
    expect(held.wakes).toEqual([expect.objectContaining({ kind: 'opened', decisionId: id })]);
    expect(tick(4, PAST).wakes).toEqual([]);
  });
});

describe('no KPI blocks work (RFC-0063 Goal 5)', () => {
  it('only the dispatch tick reads the episode module, so no claim, merge or push gate can', () => {
    const src = fileURLToPath(new URL('..', import.meta.url));
    const importers = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .filter((f) =>
        /from '[./]+(kpi\/)?episode\.js'/.test(readFileSync(path.join(src, f), 'utf-8')),
      )
      .map((f) => f.split(path.sep).join('/'));
    expect(importers).toEqual(['hierarchy/dispatch-loop.ts']);
  });
});

describe('drivingPrs', () => {
  it('lists the five oldest open task PRs and marks drafts', () => {
    const prs = [1, 2, 3, 4, 5, 6].map(open);
    const out = drivingPrs('open-task-prs', [...prs, { ...open(9), isDraft: true }], [], at(0));
    expect(out).toHaveLength(5);
    expect(out[0]).toContain('#9 ai-sdlc/aisdlc-9-x: DRAFT');
  });
});

describe('closing notice for the planner (AISDLC-1534)', () => {
  it('names a board hold whose reason carries the episode id, and leaves the hold set', () => {
    tick(0, PAST);
    const id = tick(2, PAST).opened[0].decisionId;
    writeHold(board, {
      reason: `${id}: review backlog`,
      since: at(2).toISOString(),
      by: 'planner',
    });
    tick(3, WITHIN);
    const r = tick(7, WITHIN);
    expect(r.plannerNotices).toHaveLength(1);
    expect(r.plannerNotices[0].key).toBe(`kpi-closed/${id}`);
    expect(r.plannerNotices[0].text).toContain('still set');
    expect(r.plannerNotices[0].text).toContain(`${id}: review backlog`);
    expect(readHold(board)?.reason).toBe(`${id}: review backlog`);
  });

  it('does not mention a hold that does not name the episode', () => {
    tick(0, PAST);
    tick(2, PAST);
    writeHold(board, { reason: 'something else', since: at(2).toISOString(), by: 'planner' });
    tick(3, WITHIN);
    const r = tick(7, WITHIN);
    expect(r.plannerNotices[0].text).not.toContain('hold');
  });
});
