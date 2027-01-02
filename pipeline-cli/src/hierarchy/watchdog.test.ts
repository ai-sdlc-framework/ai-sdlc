import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runHierarchyCli } from '../cli/hierarchy.js';
import { REPAIR_IDS } from './watchdog-repairs.js';
import { HANDOFF_ROWS, resolveLimit } from './handoff-table.js';
import { parsePrLifecycleConfig, PR_LIFECYCLE_DEFAULTS } from './pr-lifecycle-config.js';
import {
  boardDirProblem,
  formatWatchdogStatus,
  hasOpenWatchdogGap,
  runWatchdog,
  WATCHDOG_LOG_FILE,
  WATCHDOG_REPORT_FILE,
} from './watchdog.js';
import {
  readEscalationToAnswer,
  readMergeToLanded,
  type WatchdogContext,
} from './handoff-readers.js';
import { recordCpuReading } from './cpu-idle.js';

vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>();
  const refuse = () => {
    throw new Error('the watchdog started a process');
  };
  return {
    ...real,
    spawn: refuse,
    spawnSync: refuse,
    execFileSync: refuse,
    execSync: refuse,
    exec: refuse,
    execFile: refuse,
    execFileSync_: refuse,
  };
});

const NOW = new Date('2026-12-06T12:00:00.000Z');
const OLD = '2026-12-06T10:00:00.000Z';
const deps = {
  now: () => NOW,
  resources: () => ({ availableBytes: null, loadAvg1: 0.5, cpus: 8 }),
  isAlive: () => true,
  // the failed-verdict reader must not scan this host's own logs: slow enough under load to time out
  env: { AI_SDLC_TIMINGS_FILE: 'off', AI_SDLC_LOG_DIR: 'off', AI_SDLC_DESKTOP_LOG_DIR: 'off' },
};

let root: string;
let board: string;

const write = (rel: string, body: unknown): void => {
  const file = path.join(board, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
};

function tree(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    .sort();
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'watchdog-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = (over: Partial<WatchdogContext> = {}): WatchdogContext => ({
  boardDir: board,
  now: NOW,
  config: PR_LIFECYCLE_DEFAULTS,
  resources: deps.resources,
  isAlive: deps.isAlive,
  env: {},
  ...over,
});

describe('the hand-off table', () => {
  it('declares the seventeen rows with id, reader, owner, limit, outcome and repair id', () => {
    expect(HANDOFF_ROWS.map((r) => r.id)).toEqual([
      'brief-to-queue',
      'queue-to-claim',
      'claim-to-verdict',
      'verdict-to-dispatch',
      'failed-verdict',
      'pr-to-merge',
      'pr-held-for-planner',
      'merge-to-landed',
      'control-line',
      'escalation-to-answer',
      'decision-at-operator',
      'decision-to-research',
      'worktree-to-removal',
      'component-liveness',
      'disk-growth',
      'host-warning',
      'staged-trial',
      'unfiled-task',
    ]);
    for (const r of HANDOFF_ROWS) {
      expect(typeof r.read).toBe('function');
      expect(r.owner).not.toBe('');
      expect(['repair', 'report', 'escalation']).toContain(r.outcome);
      expect(r.repairId === null || REPAIR_IDS.includes(r.repairId as never)).toBe(true);
      expect(r.limit.kind).toBeTruthy();
    }
  });

  it('gives each row the limit its rule names, with the source', () => {
    const limit = (id: string, c = ctx()) =>
      resolveLimit(
        HANDOFF_ROWS.find((r) => r.id === id)!,
        c,
      );
    expect(limit('queue-to-claim')).toMatchObject({ seconds: 1800 });
    expect(limit('pr-held-for-planner')).toMatchObject({ seconds: 3600 });
    expect(limit('pr-to-merge')).toMatchObject({ seconds: 6 * 3600 });
    expect(limit('component-liveness')).toMatchObject({ seconds: 90 });
    expect(limit('worktree-to-removal')).toMatchObject({ seconds: 6 * 3600 });
    for (const id of [
      'brief-to-queue',
      'claim-to-verdict',
      'verdict-to-dispatch',
      'control-line',
    ]) {
      expect(limit(id)).toMatchObject({ seconds: 90, source: expect.stringContaining('three') });
    }
    for (const id of ['escalation-to-answer', 'failed-verdict']) {
      expect(limit(id)).toMatchObject({ seconds: 3600 });
    }
  });

  it('reads stallAfterMinutes and stuckAfterMinutes from the board config.json', () => {
    write('config.json', { stallAfterMinutes: 10, stuckAfterMinutes: 20 });
    const q = resolveLimit(HANDOFF_ROWS[1]!, ctx());
    expect(q).toEqual({ seconds: 600, source: 'board config.json stallAfterMinutes' });
    expect(resolveLimit(HANDOFF_ROWS[6]!, ctx()).seconds).toBe(1200);
  });

  it('replaces the default of a row with no limit today from the watchdog block, and the worktree limit from its own block', () => {
    const config = parsePrLifecycleConfig(
      [
        'spec:',
        '  watchdog:',
        '    limitSeconds:',
        '      control-line: 300',
        '      pr-to-merge: 5',
        '  hierarchy:',
        '    worktrees:',
        '      noPrGraceMs: 7200000',
      ].join('\n'),
    );
    expect(config.watchdog.limitSeconds).toEqual({ 'control-line': 300 });
    const c = ctx({ config });
    expect(
      resolveLimit(
        HANDOFF_ROWS.find((r) => r.id === 'control-line')!,
        c,
      ),
    ).toEqual({
      seconds: 300,
      source: '.ai-sdlc/pr-lifecycle.yaml watchdog.limitSeconds.control-line',
    });
    // a row with a limit today ignores the block
    expect(
      resolveLimit(
        HANDOFF_ROWS.find((r) => r.id === 'pr-to-merge')!,
        c,
      ).seconds,
    ).toBe(21600);
    expect(
      resolveLimit(
        HANDOFF_ROWS.find((r) => r.id === 'worktree-to-removal')!,
        c,
      ),
    ).toMatchObject({
      seconds: 7200,
    });
  });
});

describe('boardDirProblem and the command', () => {
  it('refuses a missing, bare or relative board directory', () => {
    expect(boardDirProblem(undefined)).toMatch(/required/);
    expect(boardDirProblem('true')).toMatch(/required/);
    expect(boardDirProblem('.ai-sdlc/dispatch')).toMatch(/absolute/);
    expect(boardDirProblem(board)).toBeUndefined();
  });

  it('exits non-zero for a missing or relative --board-dir and writes nothing', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(await runHierarchyCli(['watchdog', 'run'])).toBe(2);
      expect(await runHierarchyCli(['watchdog', 'run', '--board-dir', 'rel/dir'])).toBe(2);
      expect(await runHierarchyCli(['watchdog'])).toBe(2);
    } finally {
      err.mockRestore();
    }
    expect(existsSync(path.join(board, WATCHDOG_REPORT_FILE))).toBe(false);
  });

  it('runs against an absolute board directory', async () => {
    const logs: string[] = [];
    expect(
      await runHierarchyCli(
        ['watchdog', 'run', '--board-dir', board],
        { log: (l) => logs.push(l) },
        {
          watchdog: deps,
        },
      ),
    ).toBe(0);
    expect(existsSync(path.join(board, WATCHDOG_REPORT_FILE))).toBe(true);
    expect(logs[0]).toMatch(/^watchdog: 18 row\(s\)/);
  });
});

function fixtures(): void {
  // a brief naming tasks that are not on the board
  write(
    'briefs/wave.md',
    '# brief\n\n```yaml\ndispatchBrief:\n  - task: AISDLC-9001\n    wave: 1\n```\n',
  );
  // a claim whose verdict is already in done/
  write('inflight/AISDLC-9002.dispatch.json', { taskId: 'AISDLC-9002' });
  write('done/AISDLC-9002.verdict.json', {
    taskId: 'AISDLC-9002',
    outcome: 'success',
    completedAt: OLD,
  });
  // an unconsumed verdict
  write('done/AISDLC-9003.verdict.json', {
    taskId: 'AISDLC-9003',
    outcome: 'success',
    completedAt: OLD,
  });
  // a control line with no reply
  write('message-requests/1-abc.json', { id: '1-abc', to: 'planner', text: 'x', at: OLD });
  // a control line with a reply is not pending
  write('message-requests/2-def.json', { id: '2-def', to: 'planner', text: 'x', at: OLD });
  write('message-requests/2-def.delivered', '');
}

describe('a run', () => {
  it('does not report a verdict the host already handled', () => {
    write('done/AISDLC-9020.verdict.json', {
      taskId: 'AISDLC-9020',
      outcome: 'success',
      completedAt: OLD,
    });
    write('failed/AISDLC-9021.verdict.json', {
      taskId: 'AISDLC-9021',
      outcome: 'failure',
      completedAt: OLD,
    });
    write('failed/AISDLC-9022.verdict.json', {
      taskId: 'AISDLC-9022',
      outcome: 'failure',
      completedAt: OLD,
    });
    write('operator-dispatch.state.json', {
      schemaVersion: 'v1',
      ingested: {},
      rejected: {},
      handled: [`done:AISDLC-9020:${OLD}`, `failed:AISDLC-9021:${OLD}`],
    });
    const report = runWatchdog(board, deps);
    const row = report.rows.find((r) => r.id === 'verdict-to-dispatch')!;
    expect(row.pending.map((i) => i.id)).toEqual(['failed/AISDLC-9022']);
  });

  it('reports each fixture pending and as a gap past 90 seconds', () => {
    fixtures();
    // the brief file is older than the limit
    const briefAt = new Date(NOW.getTime() - 600_000);
    const { utimesSync } = require_fs();
    utimesSync(path.join(board, 'briefs/wave.md'), briefAt, briefAt);
    const report = runWatchdog(board, deps);
    const row = (id: string) => report.rows.find((r) => r.id === id)!;
    expect(row('brief-to-queue').unreadable).toBeUndefined();
    expect(row('brief-to-queue').pending).toMatchObject([{ id: 'wave.md', gap: true }]);
    expect(row('claim-to-verdict').pending).toMatchObject([
      { id: 'AISDLC-9002', ageSeconds: 7200, gap: true },
    ]);
    expect(
      row('verdict-to-dispatch')
        .pending.map((i) => i.id)
        .sort(),
    ).toEqual(['done/AISDLC-9002', 'done/AISDLC-9003']);
    expect(row('verdict-to-dispatch').pending.every((i) => i.gap)).toBe(true);
    expect(row('control-line').pending).toMatchObject([{ id: '1-abc', gap: true }]);
    expect(row('control-line').limitSeconds).toBe(90);
    expect(report.openGaps).toBeGreaterThanOrEqual(5);
  });

  it('writes the report atomically and appends one log line per run', () => {
    fixtures();
    runWatchdog(board, deps);
    runWatchdog(board, deps);
    const files = readdirSync(board);
    expect(files.filter((f) => f.includes('.tmp-'))).toEqual([]);
    const report = JSON.parse(readFileSync(path.join(board, WATCHDOG_REPORT_FILE), 'utf8'));
    expect(report.schemaVersion).toBe('v1');
    expect(report.rows).toHaveLength(18);
    const lines = readFileSync(path.join(board, WATCHDOG_LOG_FILE), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toMatchObject({ at: NOW.toISOString() });
  });

  it('marks a throwing reader unreadable and still evaluates the other rows', () => {
    fixtures();
    const rows = HANDOFF_ROWS.map((r) =>
      r.id === 'brief-to-queue'
        ? {
            ...r,
            read: () => {
              throw new Error('boom');
            },
          }
        : r,
    );
    const report = runWatchdog(board, { ...deps, rows });
    expect(report.rows.find((r) => r.id === 'brief-to-queue')).toMatchObject({
      unreadable: 'boom',
      pending: [],
    });
    expect(report.rows.find((r) => r.id === 'control-line')!.pending).toHaveLength(1);
    const line = JSON.parse(readFileSync(path.join(board, WATCHDOG_LOG_FILE), 'utf8').trim());
    expect(line.rows['brief-to-queue']).toEqual({ unreadable: true });
  });

  it('carries the cap input, the load, the usage state and the held PRs with a date field', () => {
    write('landing/41.json', {
      pr: 41,
      kind: 'task',
      taskId: 'AISDLC-9004',
      owner: 'planner',
      state: 'pending',
      action: 'route-to-planner',
      note: 'loop guard',
      lastActionAt: OLD,
      history: [],
    });
    const report = runWatchdog(board, {
      ...deps,
      resources: () => ({ availableBytes: null, loadAvg1: 7.5, cpus: 8 }),
    });
    expect(report.cap).toMatchObject({ cap: 0, limitedBy: 'load headroom' });
    expect(report.load).toEqual({ availableBytes: null, loadAvg1: 7.5, cpus: 8 });
    expect(report.usage).toBe('unknown');
    expect(report.heldPrs).toEqual([
      { pr: 41, taskId: 'AISDLC-9004', reason: 'loop guard', holdDate: null },
    ]);
    const held = report.rows.find((r) => r.id === 'pr-held-for-planner')!;
    expect(held.pending).toMatchObject([{ id: 'pr-41', ageSeconds: 7200, gap: true }]);
    expect(typeof report.startedAt).toBe('string');
    expect(typeof report.durationMs).toBe('number');
  });

  describe('held PR dates (AISDLC-1529)', () => {
    const held = (pr: number, extra: Record<string, unknown>): void =>
      write(`landing/${pr}.json`, {
        pr,
        kind: 'task',
        owner: 'planner',
        state: 'no-match',
        action: 'held',
        lastActionAt: OLD,
        history: [],
        ...extra,
      });

    it('does not report a hold with a future date, and lists it with its date', () => {
      held(50, { holdUntil: '2026-12-09T00:00:00.000Z' });
      const report = runWatchdog(board, deps);
      expect(report.heldPrs).toEqual([
        expect.objectContaining({ pr: 50, holdDate: '2026-12-09T00:00:00.000Z' }),
      ]);
      expect(report.rows.find((r) => r.id === 'pr-held-for-planner')!.pending).toEqual([]);
      expect(report.rows.find((r) => r.id === 'pr-to-merge')!.pending).toEqual([]);
      expect(report.openGaps).toBe(0);
    });

    it('reports a hold with no date or a past date on every run until cleared', () => {
      held(51, {});
      held(52, { holdUntil: '2026-12-06T09:00:00.000Z' });
      for (let i = 0; i < 2; i++) {
        const report = runWatchdog(board, deps);
        expect(report.rows.find((r) => r.id === 'pr-held-for-planner')!.pending).toMatchObject([
          { id: 'pr-51', gap: true },
          { id: 'pr-52', since: '2026-12-06T09:00:00.000Z', gap: true },
        ]);
        expect(report.openGaps).toBe(2);
      }
    });

    it('records in watchdog.jsonl a dated hold that is green and clean', () => {
      held(53, { holdUntil: '2026-12-09T00:00:00.000Z', heldReady: true });
      held(54, { heldReady: true });
      runWatchdog(board, deps);
      const line = JSON.parse(readFileSync(path.join(board, WATCHDOG_LOG_FILE), 'utf8').trim());
      expect(line.heldReady).toEqual([{ pr: 53, holdUntil: '2026-12-09T00:00:00.000Z' }]);
    });
  });

  it('reads a dead executor, an unanswered escalation and a stale host tick', () => {
    write('inflight/AISDLC-9005.dispatch.json', { taskId: 'AISDLC-9005' });
    write('inflight/AISDLC-9005.state.json', { pid: 4242, lastHeartbeat: OLD });
    write('escalations/AISDLC-9006-1.json', { taskId: 'AISDLC-9006', createdAt: OLD });
    write('escalations/AISDLC-9007-1.json', { taskId: 'AISDLC-9007', createdAt: OLD });
    write('escalations/AISDLC-9007-1.answered', '');
    write('operator-dispatch.state.json', {
      schemaVersion: 'v1',
      ingested: {},
      rejected: {},
      handled: [],
      lastTickAt: OLD,
    });
    write('reconcile-scheduler.json', { pid: 4243 });
    const report = runWatchdog(board, { ...deps, isAlive: () => false });
    const row = (id: string) => report.rows.find((r) => r.id === id)!;
    expect(row('claim-to-verdict').pending).toMatchObject([{ id: 'AISDLC-9005', gap: true }]);
    expect(row('escalation-to-answer').pending.map((i) => i.id)).toEqual(['AISDLC-9006-1.json']);
    expect(row('component-liveness').pending.map((i) => i.id)).toEqual(['host-tick', 'scheduler']);
  });

  it('reports queued work with free cap, a requeueable failure, a merged PR not yet completed and eligible worktrees', () => {
    // idle CPU measured: one more executor may start
    recordCpuReading(board, new Date(NOW.getTime() - 300_000), { idle: 0, total: 0 });
    recordCpuReading(board, NOW, { idle: 50, total: 100 });
    const queuedFile = path.join(root, 'backlog', 'tasks', 'aisdlc-9010 - x.md');
    mkdirSync(path.dirname(queuedFile), { recursive: true });
    writeFileSync(queuedFile, '---\nid: AISDLC-9010\ntitle: t\n---\n');
    write('queue/AISDLC-9010.dispatch.json', {
      taskId: 'AISDLC-9010',
      dispatchedAt: OLD,
    });
    write('failed/AISDLC-9011.verdict.json', {
      taskId: 'AISDLC-9011',
      outcome: 'failed',
      cause: 'ci',
      completedAt: OLD,
    });
    write('failed/AISDLC-9011.manifest.json', { taskId: 'AISDLC-9011' });
    write('landing/50.json', {
      pr: 50,
      kind: 'task',
      taskId: 'AISDLC-9012',
      owner: 'reconcile',
      state: 'merged',
      action: 'mark-done-sync-parent-start-next',
      landed: OLD,
      history: [],
    });
    write('landing/51.json', {
      pr: 51,
      kind: 'task',
      taskId: 'AISDLC-9013',
      owner: 'reconcile',
      state: 'pending',
      action: 'wait',
      lastActionAt: '2026-12-06T01:00:00.000Z',
      history: [],
    });
    mkdirSync(path.join(root, 'backlog', 'completed'), { recursive: true });
    mkdirSync(path.join(root, '.git'), { recursive: true });
    writeFileSync(
      path.join(root, '.git', 'ai-sdlc-sweep-status.json'),
      JSON.stringify({ eligible: 2, count: 3 }),
    );
    const first = runWatchdog(board, deps);
    const row = (id: string) => first.rows.find((r) => r.id === id)!;
    expect(row('queue-to-claim').pending).toMatchObject([{ id: 'AISDLC-9010', gap: true }]);
    expect(row('failed-verdict').pending).toMatchObject([{ id: 'AISDLC-9011', gap: true }]);
    expect(row('verdict-to-dispatch').pending).toEqual([]);
    expect(row('merge-to-landed').pending).toMatchObject([{ id: 'pr-50' }]);
    expect(row('pr-to-merge').pending).toMatchObject([
      { id: 'pr-51', ageSeconds: 39600, gap: true },
    ]);
    // first seen: now on the first run, carried over on the second
    expect(row('worktree-to-removal').pending).toMatchObject([
      { id: 'worktree-sweep', ageSeconds: 0 },
    ]);
    const later = new Date(NOW.getTime() + 7 * 3600_000);
    const second = runWatchdog(board, { ...deps, now: () => later });
    expect(second.rows.find((r) => r.id === 'worktree-to-removal')!.pending).toMatchObject([
      { ageSeconds: 7 * 3600, gap: true },
    ]);
    // completed on main clears the merged row
    writeFileSync(path.join(root, 'backlog', 'completed', 'AISDLC-9012 - done.md'), '');
    expect(runWatchdog(board, deps).rows.find((r) => r.id === 'merge-to-landed')!.pending).toEqual(
      [],
    );
  });

  it('changes nothing on the board but its two files, and starts no process', () => {
    fixtures();
    const before = tree(root);
    runWatchdog(board, deps);
    const added = tree(root).filter((f) => !before.includes(f));
    expect(added.sort()).toEqual(
      [path.join(board, WATCHDOG_LOG_FILE), path.join(board, WATCHDOG_REPORT_FILE)].sort(),
    );
    for (const f of before) expect(existsSync(f)).toBe(true);
  });
});

describe('status', () => {
  const overrides = () => ({
    boardDir: board,
    cwd: root,
    run: () => ({ status: 1, stdout: '', stderr: '' }),
    resources: deps.resources,
    now: () => NOW,
    log: (l: string) => logs.push(l),
  });
  let logs: string[];
  beforeEach(() => {
    logs = [];
    vi.stubEnv('ARTIFACTS_DIR', path.join(root, 'artifacts'));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('prints nothing and exits 0 when no report exists', async () => {
    expect(formatWatchdogStatus(board, NOW)).toEqual([]);
    expect(await runHierarchyCli(['status', '--check'], overrides())).toBe(0);
    expect(logs.some((l) => l.startsWith('watchdog'))).toBe(false);
  });

  it('prints the open gaps and the report age; --check fails on a gap and passes on none', async () => {
    fixtures();
    runWatchdog(board, { ...deps, now: () => new Date(NOW.getTime() - 120_000) });
    expect(hasOpenWatchdogGap(board)).toBe(true);
    expect(await runHierarchyCli(['status', '--check'], overrides())).toBe(1);
    expect(logs.some((l) => /^watchdog: report 120s old, \d+ open gap/.test(l))).toBe(true);
  });

  it('exits 0 with --check when the report has no gap', async () => {
    runWatchdog(board, deps);
    expect(hasOpenWatchdogGap(board)).toBe(false);
    expect(await runHierarchyCli(['status', '--check'], overrides())).toBe(0);
    expect(logs).toContain('watchdog: report 0s old, 0 open gap(s)');
    logs.length = 0;
    expect(await runHierarchyCli(['status', '--json'], overrides())).toBe(0);
    expect(JSON.parse(logs[0]!).watchdog.openGaps).toBe(0);
  });
});

function require_fs(): typeof import('node:fs') {
  return fsModule;
}
import * as fsModule from 'node:fs';

describe('what merge-to-landed and escalation-to-answer count (AISDLC-1551)', () => {
  const landing = (pr: number, taskId: string, over: Record<string, unknown> = {}) =>
    write(`landing/${pr}.json`, {
      pr,
      kind: 'task',
      taskId,
      owner: 'reconcile',
      state: 'merged',
      action: 'mark-landed',
      landed: OLD,
      history: [],
      ...over,
    });
  const completed = (name: string) => {
    mkdirSync(path.join(root, 'backlog', 'completed'), { recursive: true });
    writeFileSync(path.join(root, 'backlog', 'completed', name), '');
  };
  const c = () => ctx({ repoRoot: root });

  it('does not count a task whose lower-case completed file exists, and keeps one still open', () => {
    completed('aisdlc-940 - x.md');
    landing(1, 'AISDLC-940');
    mkdirSync(path.join(root, 'backlog', 'tasks'), { recursive: true });
    writeFileSync(path.join(root, 'backlog', 'tasks', 'aisdlc-941 - y.md'), '');
    landing(2, 'AISDLC-941');
    expect(readMergeToLanded(c()).map((i) => i.id)).toEqual(['pr-2']);
  });

  it('does not count decision or RFC ids, nor filing and update PRs of an open task', () => {
    landing(3, 'DEC-0284', { kind: 'docs' });
    landing(4, 'RFC-0042');
    landing(5, 'AISDLC-1544', { kind: 'docs', headBranch: 'ai-sdlc/file-aisdlc-1544' });
    landing(6, 'AISDLC-1549', { headBranch: 'ai-sdlc/update-aisdlc-1549' });
    landing(7, 'AISDLC-1542', { kind: 'docs' });
    expect(readMergeToLanded(c())).toEqual([]);
  });

  it('marks an escalation of a completed task answered with a reason, and keeps an open task a gap', () => {
    completed('aisdlc-1471 - done.md');
    write('escalations/AISDLC-1471-1.json', { taskId: 'AISDLC-1471', createdAt: OLD });
    write('escalations/AISDLC-1472-1.json', { taskId: 'AISDLC-1472', createdAt: OLD });
    expect(readEscalationToAnswer(c()).map((i) => i.id)).toEqual(['AISDLC-1472-1.json']);
    const marker = path.join(board, 'escalations', 'AISDLC-1471-1.answered');
    expect(readFileSync(marker, 'utf8')).toContain('completed on main');
    expect(readEscalationToAnswer(c()).map((i) => i.id)).toEqual(['AISDLC-1472-1.json']);
  });
});

describe('a queue that does not move (AISDLC-1932)', () => {
  it('is a gap only past the queue-to-claim limit', () => {
    const taskFile = path.join(root, 'backlog', 'tasks', 'aisdlc-9100 - x.md');
    mkdirSync(path.dirname(taskFile), { recursive: true });
    writeFileSync(taskFile, '---\nid: AISDLC-9100\ntitle: t\n---\n');
    write('queue/AISDLC-9100.dispatch.json', {
      taskId: 'AISDLC-9100',
      dispatchedAt: NOW.toISOString(),
    });
    const at = (minutes: number) => {
      const now = new Date(NOW.getTime() + minutes * 60_000);
      // two fresh CPU readings, so the executor cap is not held at zero
      recordCpuReading(board, new Date(now.getTime() - 300_000), { idle: 0, total: 0 });
      recordCpuReading(board, now, { idle: 50 * minutes, total: 100 * minutes });
      const report = runWatchdog(board, { ...deps, now: () => now });
      return report.rows.find((r) => r.id === 'queue-to-claim')!.pending;
    };
    expect(at(29)).toMatchObject([{ id: 'AISDLC-9100', gap: false }]);
    expect(at(31)).toMatchObject([{ id: 'AISDLC-9100', gap: true }]);
    expect(hasOpenWatchdogGap(board)).toBe(true);
  });
});

describe('the deleted stall-notice command (AISDLC-1932)', () => {
  it('is an unknown command', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      expect(await runHierarchyCli(['stall-notice'], { boardDir: board })).toBe(2);
      expect(err.mock.calls.join('')).toContain("unknown command 'stall-notice'");
    } finally {
      err.mockRestore();
    }
  });
});
