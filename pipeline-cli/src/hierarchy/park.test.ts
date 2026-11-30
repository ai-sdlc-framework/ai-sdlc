/** Operator park of an open task PR (AISDLC-1480). Hermetic: temp board, injected runners. */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runHierarchyCli } from '../cli/hierarchy.js';
import { writeVerdict } from '../dispatch/board.js';
import { enqueueTasks } from '../dispatch/enqueue.js';
import type { DispatchVerdict } from '../dispatch/types.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runDispatchTick, type LoopDeps } from './dispatch-loop.js';
import { findStuckCandidates } from './drain-stall.js';
import { landEligiblePrs } from './land-eligible.js';
import {
  acquireReconcileLock,
  countedTaskPrs,
  formatOpenPrs,
  openPrState,
  releaseReconcileLock,
} from './open-pr-limit.js';
import { parkCallerRefusal, setParked } from './park.js';
import { formatPrTable } from './pr-rows.js';
import { readLanding, reconcile, type ReconcilePr } from './reconcile.js';
import type { CommandRunner } from './types.js';

let tmp: string;
let board: string;
const clock = Date.parse('2026-11-29T12:00:00.000Z');
const now = () => new Date(clock);

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'park-'));
  board = path.join(tmp, 'dispatch');
  mkdirSync(board, { recursive: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  removeFixtureDir(tmp);
});

function landing(pr: number, over: Record<string, unknown> = {}): void {
  mkdirSync(path.join(board, 'landing'), { recursive: true });
  writeFileSync(
    path.join(board, 'landing', `${pr}.json`),
    JSON.stringify({
      pr,
      kind: 'task',
      taskId: `AISDLC-${pr}`,
      owner: 'unowned',
      state: 'open',
      action: 'none',
      history: [],
      ...over,
    }),
  );
}

async function cli(argv: string[], env: Record<string, string | undefined> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation(
    (c: string | Uint8Array) => (err.push(String(c)), true),
  );
  const code = await runHierarchyCli(argv, {
    boardDir: board,
    cwd: tmp,
    env,
    now,
    log: (l) => out.push(l),
  });
  return { code, out, err: err.join('') };
}

describe('park-pr and unpark-pr (AC-1)', () => {
  it('sets parked { at, reason } and clears it', async () => {
    landing(16);
    const p = await cli(['park-pr', '16', '--reason', 'stale draft, unowned 99h']);
    expect(p.code).toBe(0);
    expect(JSON.parse(p.out[0]!)).toEqual({ ok: true, pr: 16, parked: true });
    expect(readLanding(board, 16)?.parked).toEqual({
      at: '2026-11-29T12:00:00.000Z',
      reason: 'stale draft, unowned 99h',
    });
    const u = await cli(['unpark-pr', '16']);
    expect(u.code).toBe(0);
    expect(JSON.parse(u.out[0]!)).toEqual({ ok: true, pr: 16, parked: false });
    expect(readLanding(board, 16)?.parked).toBeUndefined();
  });

  it('refuses a hierarchy agent session, naming the operator, and writes nothing', async () => {
    landing(16);
    for (const env of [
      { AI_SDLC_HIERARCHY_ROLE: 'planner' },
      { AI_SDLC_HIERARCHY_SESSION: 'proj-dispatch' },
    ]) {
      for (const cmd of ['park-pr', 'unpark-pr']) {
        const r = await cli([cmd, '16', '--reason', 'x'], env);
        expect(r.code).toBe(1);
        expect(r.err).toMatch(/only the operator may (un)?park a PR/);
      }
    }
    expect(readLanding(board, 16)?.parked).toBeUndefined();
    expect(parkCallerRefusal('park', { AI_SDLC_HIERARCHY_ROLE: '  ' })).toBeUndefined();
  });

  it('refuses a non-task kind, a landed or closed record, a missing record, an empty reason', async () => {
    landing(1, { kind: 'docs' });
    landing(2, { landed: 'x' });
    landing(3, { closedUnlanded: 'x' });
    landing(4);
    const err = async (argv: string[]) => {
      const r = await cli(argv);
      return { code: r.code, err: r.err };
    };
    expect(await err(['park-pr', '1', '--reason', 'x'])).toMatchObject({
      code: 1,
      err: expect.stringMatching(/docs PR; only a task PR/),
    });
    expect((await err(['park-pr', '2', '--reason', 'x'])).err).toMatch(/has landed/);
    expect((await err(['park-pr', '3', '--reason', 'x'])).err).toMatch(/is closed/);
    expect((await err(['park-pr', '9', '--reason', 'x'])).err).toMatch(/no landing record/);
    expect((await err(['park-pr', '4'])).code).toBe(2);
    expect((await err(['park-pr', '4', '--reason', '   '])).code).toBe(2);
    expect((await err(['unpark-pr'])).code).toBe(2);
    expect(setParked(board, 4, { reason: ' ' }, now())).toEqual({
      ok: false,
      error: '--reason <text> is required',
    });
    expect(readLanding(board, 4)?.parked).toBeUndefined();
  });

  it('refuses while a reconcile pass holds the lock', () => {
    landing(4);
    expect(acquireReconcileLock(board, now())).toBe(true);
    expect(setParked(board, 4, { reason: 'x' }, now())).toMatchObject({ ok: false });
    releaseReconcileLock(board);
    expect(setParked(board, 4, { reason: 'x' }, now())).toEqual({ ok: true, pr: 4, parked: true });
  });
});

function queue(taskId: string): void {
  enqueueTasks(board, [{ taskId, wave: 1 }], {
    baseSha: 'abc1234',
    dispatchedBy: 'operator-dispatch',
    resolveTaskFile: (id) => `backlog/tasks/${id.toLowerCase()}.md`,
  });
}

function tickDeps(spawns: string[], limit: number): LoopDeps {
  return {
    boardDir: board,
    workerId: 'operator-dispatch',
    now,
    enqueue: () => [],
    clear: async (o) => ({ executor: o.executor, ok: true, settleMs: 0 }),
    playbook: (v) => ({ taskId: v.taskId, action: 'requeue', result: 'done', reason: 'ok' }),
    operational: new Set(['clear-executor-context', 'requeue', 'land-eligible-prs']),
    ephemeral: {
      down: async () => ({ ok: true }),
      spawn: async (id) => void spawns.push(id),
      cap: () => 5,
      openPrs: () => openPrState(board, { AI_SDLC_OPEN_PR_LIMIT: String(limit) }),
    },
  };
}

const park = (pr: number) =>
  landing(pr, { parked: { at: '2026-11-25T12:00:00.000Z', reason: 'stale' } });

describe('the count and the ceiling (AC-2)', () => {
  it('excludes a parked PR from the count but keeps it in the total', () => {
    park(16);
    park(124);
    landing(200, { delivered: 'x' });
    expect(countedTaskPrs(board)).toEqual({ counted: [200], excluded: [16, 124] });
    const s = openPrState(board, { AI_SDLC_OPEN_PR_LIMIT: '3' });
    expect(s.open).toEqual([16, 124, 200]);
    expect(s.parked).toEqual([16, 124]);
    expect(s.atLimit).toBe(false);
    expect(formatOpenPrs(s)).toBe(
      'OPEN PRS 1 counted of limit 3, 3 total of ceiling 6; excluded (parked): #16, #124',
    );
  });

  it('limit 3 with 2 parked and 1 delivered PR claims a new task', async () => {
    park(16);
    park(124);
    landing(200, { delivered: 'x' });
    queue('AISDLC-1');
    const spawns: string[] = [];
    await runDispatchTick(tickDeps(spawns, 3));
    expect(spawns).toEqual(['AISDLC-1']);
  });

  it('claims nothing once parked PRs reach the ceiling', async () => {
    for (let i = 0; i < 6; i++) park(300 + i);
    queue('AISDLC-1');
    const s = openPrState(board, { AI_SDLC_OPEN_PR_LIMIT: '3' });
    expect(s.counted).toEqual([]);
    expect(s.ceiling).toBe(6);
    expect(s.atLimit).toBe(true);
    const spawns: string[] = [];
    await runDispatchTick(tickDeps(spawns, 3));
    expect(spawns).toEqual([]);
  });
});

const conflicted = (over: Partial<ReconcilePr> = {}): ReconcilePr => ({
  prNumber: 124,
  taskId: 'AISDLC-124',
  title: 'feat: x (AISDLC-124)',
  headBranch: 'ai-sdlc/aisdlc-124-x',
  headSha: 'abc123',
  draft: false,
  mergeStateStatus: 'DIRTY',
  checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'test x failed' }],
  ...over,
});

describe('reconcile skips a parked PR (AC-3)', () => {
  it('takes no action, routes nothing, and resumes after unpark', () => {
    landing(124, {
      stalledRoutes: 24,
      action: 'route-to-planner',
      lastActionAt: '2026-11-01T00:00:00.000Z',
    });
    setParked(board, 124, { reason: 'dead draft' }, now());
    const before = readFileSync(path.join(board, 'landing', '124.json'), 'utf-8');
    const execute = vi.fn(() => ({ ran: true }));
    const notifyPlanner = vi.fn();
    const r = reconcile([conflicted()], { boardDir: board, execute, now, notifyPlanner });
    expect(execute).not.toHaveBeenCalled();
    expect(notifyPlanner).not.toHaveBeenCalled();
    expect(r.acted).toEqual([]);
    expect(r.stalls).toEqual([]);
    expect(readFileSync(path.join(board, 'landing', '124.json'), 'utf-8')).toBe(before);

    setParked(board, 124, null, now());
    const after = reconcile([conflicted()], { boardDir: board, execute, now, notifyPlanner });
    expect(after.acted.length).toBeGreaterThan(0);
    expect(readLanding(board, 124)?.state).toBe('behind-or-dirty');
    expect(readLanding(board, 124)?.parked).toBeUndefined();
  });

  it('still records a merge seen while parked', () => {
    park(124);
    const execute = vi.fn(() => ({ ran: true }));
    reconcile([conflicted({ merged: true, mergeSha: 'f'.repeat(40) })], {
      boardDir: board,
      execute,
      now,
    });
    const rec = readLanding(board, 124);
    expect(rec?.landed).toBeDefined();
    expect(rec?.parked).toBeUndefined();
  });

  it('land-eligible and the stuck-PR sweep skip a parked PR', async () => {
    park(124);
    const calls: string[][] = [];
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'pr' && args[1] === 'list') {
        return {
          status: 0,
          stdout: JSON.stringify([
            {
              number: 124,
              headRefName: 'ai-sdlc/aisdlc-124-x',
              headRefOid: 'a'.repeat(40),
              isDraft: false,
              author: { login: 'me' },
            },
          ]),
          stderr: '',
        };
      }
      return { status: 0, stdout: 'true\n', stderr: '' };
    };
    const land = vi.fn(async () => ({ ok: true }) as never);
    const rep = await landEligiblePrs({
      boardDir: board,
      repoRoot: board,
      run,
      mergeAuthors: ['me'],
      land,
      now,
    });
    expect(land).not.toHaveBeenCalled();
    expect(rep.landed).toEqual([]);

    writeVerdict(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-124',
      outcome: 'failed',
      completedAt: '2026-11-28T00:00:00.000Z',
      workerId: 'executor-1',
      prNumber: 124,
      signedAt: '2026-11-28T00:00:00.000Z',
    } as unknown as DispatchVerdict);
    expect(findStuckCandidates(board, now)).toEqual([]);
  });
});

describe('status (AC-4)', () => {
  it('shows the park age and reason on the open-PR row', () => {
    park(16);
    const lines = formatPrTable(board, clock);
    expect(lines[0]).toBe('open PRs:');
    expect(lines[1]).toContain('#16 lane task');
    expect(lines[1]).toContain(', parked 4d: stale');
  });

  it('keeps re-entering and parked exclusions apart on the OPEN PRS line', () => {
    const s = openPrState(board, {});
    expect(
      formatOpenPrs({ ...s, open: [1, 2], excluded: [1, 2], parked: [2], counted: [] }),
    ).toContain('; excluded (re-entering): #1; excluded (parked): #2');
  });
});
