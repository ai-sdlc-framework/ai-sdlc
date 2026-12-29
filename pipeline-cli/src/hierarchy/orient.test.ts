/** AISDLC-1546: `orient --role planner` shows what needs the planner and stays inside its budget. */
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runHierarchyCli } from '../cli/hierarchy.js';
import { writeLanding } from './reconcile.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  formatOrientation,
  ORIENT_BUDGET_CHARS,
  prNeedsAction,
  roleWarningLine,
  type OrientInput,
} from './orient.js';
import type { StatusResult } from './status.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeFixtureDir(d);
});

function healthy(): StatusResult {
  return {
    rows: [
      {
        entry: { role: 'planner', name: 'p-planner', startedAt: '2026-01-01T00:00:00.000Z' },
        state: 'idle',
        module: { state: 'loaded' },
      },
      {
        entry: {
          role: 'operator-dispatch',
          name: 'p-dispatch',
          startedAt: '2026-01-01T00:00:00.000Z',
        },
        state: 'idle',
        module: { state: 'loaded' },
      },
    ],
    board: { queued: 3, inflight: 1, done: 9, failed: 0 },
    webhook: { state: 'up', port: 1, pid: 2 },
    webhookHealth: { class: 'healthy', signals: {} },
    scheduler: { state: 'up', pid: 7 },
    budget: { at: 'x', overridden: false },
  } as unknown as StatusResult;
}

function input(over: Partial<OrientInput> = {}): OrientInput {
  return {
    status: healthy(),
    prs: [],
    decisions: [],
    digestLine: null,
    briefs: [],
    ...over,
  };
}

describe('orient --role planner', () => {
  it('prints counts and nothing for healthy parts', () => {
    const text = formatOrientation(input()).join('\n');
    expect(text).toContain('roster: 2 sessions (1 planner, 1 operator-dispatch)');
    expect(text).toContain('board: 3 queued, 1 inflight, 9 done, 0 failed');
    expect(text).toContain('open PRs: 0, 0 need action');
    expect(text).toContain('decisions: 0 open, 0 design');
    expect(text).toContain('briefs: 0 with work outstanding, 0 total');
    for (const w of ['scheduler', 'webhook', 'BUDGET', 'dispatch module', 'executor ']) {
      expect(text).not.toContain(w);
    }
  });

  it('shows held PRs, a stalled scheduler, a failing dispatch module and a finished executor', () => {
    const s = healthy();
    s.routedToPlanner = [{ pr: 5, waitMs: 60_000, reason: 'Build failed' }];
    s.scheduler = { state: 'up', pid: 7, stalled: { ageSec: 900 } };
    s.rows[1]!.module = { state: 'stale', reason: 'no heartbeat' };
    s.rows.push({
      entry: { role: 'executor', name: 'p-exec', taskId: 'AISDLC-9', startedAt: 'x' },
      state: 'idle',
      module: { state: 'loaded' },
      finishedNotStopped: true,
      downFailure: { count: 2, reason: 'tmux gone' },
    } as never);
    const text = formatOrientation(input({ status: s })).join('\n');
    expect(text).toContain('held for planner: PR #5 waiting 1m (Build failed)');
    expect(text).toContain('scheduler: STALLED');
    expect(text).toContain('dispatch module p-dispatch: stale: no heartbeat');
    expect(text).toContain('executor p-exec finished task AISDLC-9 and was not stopped');
  });

  it('lists only PRs needing action and open design decisions, plus digest and brief counts', () => {
    const prs = [
      { pr: 1, lane: 'task', action: 'wait', reason: 'ci', owner: 'executor' },
      { pr: 2, lane: 'task', action: 'route', reason: 'dirty', owner: 'planner' },
      { pr: 3, lane: 'task', action: 'merge (failed x2)', reason: 'x', owner: 'dispatch' },
    ];
    expect(prs.map(prNeedsAction)).toEqual([false, true, true]);
    const text = formatOrientation(
      input({
        prs,
        decisions: [
          { id: 'DEC-1', lifecycle: 'open', summary: 'design q', tier: 'design' },
          { id: 'DEC-2', lifecycle: 'open', summary: 'ops q', tier: 'operational' },
        ],
        digestLine: '2 delivered, none reviewed',
        briefs: [
          { file: 'a.md', done: 1, total: 2 },
          { file: 'b.md', done: 2, total: 2 },
        ],
      }),
    ).join('\n');
    expect(text).toContain('open PRs: 3, 2 need action');
    expect(text).toContain('#2 task');
    expect(text).toContain('#3 task');
    expect(text).not.toContain('#1 task');
    expect(text).toContain('decisions: 2 open, 1 design');
    expect(text).toContain('DEC-1 open: design q');
    expect(text).not.toContain('DEC-2');
    expect(text).toContain('digest: 2 delivered, none reviewed');
    expect(text).toContain('briefs: 1 with work outstanding, 2 total');
  });

  it('stays within the budget on a large board and never drops a held line', () => {
    const s = healthy();
    s.routedToPlanner = Array.from({ length: 5 }, (_, i) => ({
      pr: 100 + i,
      waitMs: 60_000,
      reason: 'Build failed',
    }));
    const prs = Array.from({ length: 20 }, (_, i) => ({
      pr: i + 1,
      lane: 'task',
      action: 'route-to-planner',
      reason: 'r'.repeat(300),
      owner: ['planner', 'operator', 'unowned', 'executor'][i % 4]!,
    }));
    const decisions = Array.from({ length: 400 }, (_, i) => ({
      id: `DEC-${i}`,
      lifecycle: 'open',
      summary: 's'.repeat(300),
    }));
    const briefs = Array.from({ length: 50 }, (_, i) => ({ file: `b${i}.md`, done: 0, total: 3 }));
    const lines = formatOrientation(input({ status: s, prs, decisions, briefs }));
    const text = lines.join('\n');
    expect(text.length).toBeLessThanOrEqual(ORIENT_BUDGET_CHARS);
    expect(lines.filter((l) => l.startsWith('held for planner: '))).toHaveLength(5);
    expect(text).toContain('truncated: decisions');
  });

  it('keeps held lines even when they alone exceed a tiny budget', () => {
    const s = healthy();
    s.routedToPlanner = [{ pr: 1, waitMs: 0, reason: 'x'.repeat(100) }];
    const lines = formatOrientation(input({ status: s }), 50);
    expect(lines[0]).toContain('held for planner: PR #1');
  });

  it.each([
    [
      'webhook',
      (s: StatusResult) => {
        s.webhookHealth = { class: 'degraded', signals: {} } as never;
        s.webhook = { state: 'down', reason: 'port collision' } as never;
      },
      'webhook',
    ],
    [
      'HOLD',
      (s: StatusResult) => {
        s.hold = { by: 'planner', since: 'x', reason: 'pause drain' };
      },
      'HOLD by planner: pause drain',
    ],
    [
      'budget',
      (s: StatusResult) => {
        s.budget = { at: 'x', overridden: true };
      },
      'BUDGET',
    ],
    [
      'modelFallback',
      (s: StatusResult) => {
        s.modelFallback = 'model fallback active';
      },
      'model fallback active',
    ],
    [
      'drainStall',
      (s: StatusResult) => {
        s.drainStall = {
          stage: 'claim',
          since: 'x',
          openedAt: 'x',
          eligible: 4,
          idleExecutors: [],
        } as never;
      },
      'drain-stall: stage claim, 4 eligible queued',
    ],
    [
      'stuck',
      (s: StatusResult) => {
        s.stuck = [{ pr: 7, taskId: 'AISDLC-7', cause: 'no verdict', ageMinutes: 90 }] as never;
      },
      'stuck: PR #7 (AISDLC-7) no verdict, age 90m',
    ],
    [
      'kpiBreaches',
      (s: StatusResult) => {
        s.kpiBreaches = ['KPI merge-rate breached'];
      },
      'KPI merge-rate breached',
    ],
    [
      'scheduler off',
      (s: StatusResult) => {
        s.scheduler = { state: 'off' };
      },
      'scheduler: off',
    ],
  ])('prints the %s line only when unhealthy', (_name, mutate, expected) => {
    const s = healthy();
    mutate(s);
    expect(formatOrientation(input({ status: s })).join('\n')).toContain(expected);
  });

  it('prints a held wait of an hour or more and clips a long reason', () => {
    const s = healthy();
    s.routedToPlanner = [{ pr: 9, waitMs: 3_900_000, reason: 'w '.repeat(300) }];
    const line = formatOrientation(input({ status: s }))[0]!;
    expect(line).toContain('waiting 1h5m');
    expect(line.length).toBeLessThan(300);
  });

  it('names every omitted section in the truncated note', () => {
    const decisions = Array.from({ length: 5 }, (_, i) => ({
      id: `DEC-${i}`,
      lifecycle: 'open',
      summary: 'd'.repeat(80),
    }));
    const lines = formatOrientation(
      input({
        decisions,
        digestLine: '1 delivered',
        briefs: [{ file: 'a.md', done: 0, total: 1 }],
      }),
      600,
    );
    const text = lines.join('\n');
    expect(text.length).toBeLessThanOrEqual(600);
    const notes = lines.filter((l) => l.startsWith('truncated: '));
    expect(notes.some((n) => n.includes('decisions'))).toBe(true);
    expect(notes.some((n) => n.includes('digest'))).toBe(true);
    expect(notes.some((n) => n.includes('briefs'))).toBe(true);
  });

  it('prints a non-empty landing board through the CLI', async () => {
    const boardDir = mkdtempSync(path.join(os.tmpdir(), 'orient-'));
    dirs.push(boardDir);
    writeLanding(boardDir, {
      pr: 42,
      kind: 'task',
      history: [],
      owner: 'planner',
      state: 'open',
      action: 'route-to-planner',
    } as never);
    writeLanding(boardDir, {
      pr: 43,
      kind: 'task',
      history: [],
      owner: 'executor',
      state: 'open',
      action: 'wait',
    } as never);
    writeLanding(boardDir, {
      pr: 44,
      kind: 'task',
      history: [],
      owner: 'planner',
      state: 'merged',
      action: 'none',
      landed: 'x',
    } as never);
    const out: string[] = [];
    const deps = {
      boardDir,
      cwd: boardDir,
      env: {},
      resolveRoot: (c: string) => c,
      run: () => ({ status: 1, stdout: '', stderr: '' }),
      registryDir: path.join(boardDir, 'sessions'),
      resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
      loadPolicy: () => ({ forcePushMode: 'lease' as const, operational: [] }),
      now: () => new Date('2026-01-01T00:00:00.000Z'),
      log: (l: string) => out.push(l),
    };
    expect(await runHierarchyCli(['orient', '--role', 'planner'], deps)).toBe(0);
    const text = out.join('\n');
    expect(text).toContain('open PRs: 2, 1 need action');
    expect(text).toContain('held for planner: PR #42');
    expect(text).not.toContain('#43');
    expect(text).not.toContain('#44');
  });

  it('runs through the CLI and rejects another role', async () => {
    const boardDir = mkdtempSync(path.join(os.tmpdir(), 'orient-'));
    dirs.push(boardDir);
    const out: string[] = [];
    const deps = {
      boardDir,
      cwd: boardDir,
      env: {},
      resolveRoot: (c: string) => c,
      run: () => ({ status: 1, stdout: '', stderr: '' }),
      registryDir: path.join(boardDir, 'sessions'),
      resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
      loadPolicy: () => ({ forcePushMode: 'lease' as const, operational: [] }),
      now: () => new Date('2026-01-01T00:00:00.000Z'),
      log: (l: string) => out.push(l),
    };
    expect(await runHierarchyCli(['orient', '--role', 'planner'], deps)).toBe(0);
    expect(out.join('\n')).toContain('roster:');
    expect(await runHierarchyCli(['orient', '--role', 'executor'], deps)).toBe(2);
  });
});

describe('planner role warning (AISDLC-1773)', () => {
  async function orientAs(envRole: string | undefined, rosterRole: string | null) {
    const boardDir = mkdtempSync(path.join(os.tmpdir(), 'orient-role-'));
    dirs.push(boardDir);
    const out: string[] = [];
    const code = await runHierarchyCli(
      ['orient', '--role', 'planner'],
      {
        boardDir,
        cwd: boardDir,
        env: envRole === undefined ? {} : { AI_SDLC_HIERARCHY_ROLE: envRole },
        resolveRoot: (c: string) => c,
        run: () => ({ status: 1, stdout: '', stderr: '' }),
        registryDir: path.join(boardDir, 'sessions'),
        resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
        loadPolicy: () => ({ forcePushMode: 'lease' as const, operational: [] }),
        now: () => new Date('2026-01-01T00:00:00.000Z'),
        log: (l: string) => out.push(l),
      },
      {
        identity: {
          readSessions: () =>
            rosterRole === null
              ? []
              : [{ name: 'p-x', role: rosterRole, pid: 100, status: 'running' }],
          parentPid: () => null,
          comm: () => 'claude',
          startPid: 100,
        },
      },
    );
    return { code, lines: out.filter((l) => l.startsWith('no planner role: ')), first: out[0] };
  }

  const NOT_SET = 'AI_SDLC_HIERARCHY_ROLE is not set';
  const NO_ENTRY = 'the roster has no planner entry for this session';

  it.each([
    ['a missing variable', undefined, 'planner', [NOT_SET], [NO_ENTRY]],
    ['another role', 'executor', 'planner', ["is 'executor', not 'planner'"], [NO_ENTRY]],
    ['a missing roster entry', 'planner', null, [NO_ENTRY], ['AI_SDLC_HIERARCHY_ROLE']],
    ['a roster entry of another role', 'planner', 'executor', [NO_ENTRY], [NOT_SET]],
    ['both missing', undefined, null, [NOT_SET, NO_ENTRY], []],
  ])('prints one line for %s, exit code 0', async (_n, env, roster, present, absent) => {
    const { code, lines, first } = await orientAs(env, roster);
    expect(code).toBe(0);
    expect(lines).toHaveLength(1);
    expect(first).toBe(lines[0]);
    for (const p of present) expect(lines[0]).toContain(p);
    for (const a of absent) expect(lines[0]).not.toContain(a);
    expect(lines[0]).toContain('cli-hierarchy up');
  });

  it('prints no line in a normal planner session', async () => {
    const { code, lines } = await orientAs('planner', 'planner');
    expect(code).toBe(0);
    expect(lines).toEqual([]);
  });

  it('keeps the line past the budget and on one line', () => {
    const roleWarning = roleWarningLine('x\ny'.repeat(100), null)!;
    expect(roleWarning).not.toContain('\n');
    expect(roleWarning.length).toBeLessThan(300);
    expect(formatOrientation(input({ roleWarning }), 50)[0]).toBe(roleWarning);
  });
});
