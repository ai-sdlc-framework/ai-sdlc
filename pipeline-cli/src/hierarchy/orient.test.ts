/** AISDLC-1546: `orient --role planner` shows what needs the planner and stays inside its budget. */
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runHierarchyCli } from '../cli/hierarchy.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  formatOrientation,
  ORIENT_BUDGET_CHARS,
  prNeedsAction,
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
    nowMs: 0,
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
      owner: 'planner',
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
