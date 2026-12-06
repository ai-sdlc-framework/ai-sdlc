/** Land and repair before new tasks, and the reconcile lock (AISDLC-1189, AISDLC-1502). */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { enqueueTasks } from '../dispatch/enqueue.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runDispatchTick, type LoopDeps } from './dispatch-loop.js';
import {
  acquireReconcileLock,
  acquireReconcileLockWithin,
  describeReconcileLockHolder,
  RECONCILE_LOCK_STALE_MS,
  releaseReconcileLock,
  withReconcileLock,
} from './reconcile-lock.js';

let tmp: string;
let board: string;
let clock: number;
let spawns: string[];
let order: string[];

function queue(taskId: string, wave = 1): void {
  enqueueTasks(board, [{ taskId, wave }], {
    baseSha: 'abc1234',
    dispatchedBy: 'operator-dispatch',
    resolveTaskFile: (id) => `backlog/tasks/${id.toLowerCase()}.md`,
  });
}

/** Turn a queued manifest into a repair: a resume block and no wave, as resumeDone leaves it. */
function makeRepair(taskId: string): void {
  const f = path.join(board, 'queue', `${taskId}.dispatch.json`);
  const m = JSON.parse(readFileSync(f, 'utf-8')) as Record<string, unknown>;
  delete m.wave;
  m.resume = { resumedAt: new Date(clock).toISOString(), resumedBy: 'test', note: 'fix' };
  writeFileSync(f, JSON.stringify(m));
}

function landing(pr: number, over: Record<string, unknown> = {}): void {
  mkdirSync(path.join(board, 'landing'), { recursive: true });
  writeFileSync(
    path.join(board, 'landing', `${pr}.json`),
    JSON.stringify({
      pr,
      kind: 'task',
      owner: 'x',
      state: 'open',
      action: 'none',
      history: [],
      ...over,
    }),
  );
}

function deps(over: Partial<LoopDeps> = {}): LoopDeps {
  return {
    boardDir: board,
    workerId: 'operator-dispatch',
    now: () => new Date(clock),
    enqueue: () => [],
    clear: async (o) => ({ executor: o.executor, ok: true, settleMs: 0 }),
    playbook: (v) => ({ taskId: v.taskId, action: 'requeue', result: 'done', reason: 'ok' }),
    operational: new Set(['clear-executor-context', 'requeue', 'land-eligible-prs']),
    ephemeral: {
      down: async () => ({ ok: true }),
      spawn: async (id) => {
        order.push(`spawn:${id}`);
        spawns.push(id);
      },
      cap: () => 3,
    },
    ...over,
  };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'reconcile-lock-'));
  board = path.join(tmp, 'dispatch');
  mkdirSync(board, { recursive: true });
  clock = Date.parse('2026-11-05T12:00:00.000Z');
  spawns = [];
  order = [];
});
afterEach(() => removeFixtureDir(tmp));

describe('tick order', () => {
  it('lands, then reconciles, before any spawn (AC-1)', async () => {
    queue('AISDLC-1');
    await runDispatchTick(
      deps({
        landEligible: async () => {
          order.push('land');
          return { landed: [], refused: [] };
        },
        reconcileNow: () => {
          order.push('reconcile');
        },
      }),
    );
    expect(order).toEqual(['land', 'reconcile', 'spawn:AISDLC-1']);
  });

  it('spawns a repair queued by the in-tick reconcile ahead of a brief task (AC-2)', async () => {
    queue('AISDLC-1');
    await runDispatchTick(
      deps({
        reconcileNow: () => {
          queue('AISDLC-2');
          makeRepair('AISDLC-2');
        },
      }),
    );
    expect(spawns).toEqual(['AISDLC-2', 'AISDLC-1']);
  });

  it('a failing landing or reconcile pass does not stop the spawn', async () => {
    queue('AISDLC-1');
    await runDispatchTick(
      deps({
        landEligible: async () => {
          throw new Error('boom');
        },
        reconcileNow: () => {
          throw new Error('boom');
        },
      }),
    );
    expect(spawns).toEqual(['AISDLC-1']);
  });
});

describe('no open-PR limit (DEC-0467)', () => {
  it('claims a queued task with 10 open delivered task PRs, after landing and repair', async () => {
    for (let i = 0; i < 10; i++) landing(200 + i, { delivered: 'x' });
    queue('AISDLC-1');
    await runDispatchTick(
      deps({
        landEligible: async () => {
          order.push('land');
          return { landed: [], refused: [] };
        },
        reconcileNow: () => {
          order.push('reconcile');
        },
      }),
    );
    expect(order).toEqual(['land', 'reconcile', 'spawn:AISDLC-1']);
    expect(spawns).toEqual(['AISDLC-1']);
  });
});

describe('reconcile lock (AC-6)', () => {
  it('refuses a second holder, takes over a stale lock, and releases', async () => {
    const now = new Date(clock);
    expect(acquireReconcileLock(board, now)).toBe(true);
    expect(acquireReconcileLock(board, now)).toBe(false);
    const inner = await withReconcileLock(board, now, () => 1);
    expect(inner).toEqual({ ran: false });
    const later = new Date(clock + RECONCILE_LOCK_STALE_MS + 1);
    expect(acquireReconcileLock(board, later)).toBe(true);
    releaseReconcileLock(board);
    const ok = await withReconcileLock(board, now, () => 7);
    expect(ok).toEqual({ ran: true, value: 7 });
    expect(acquireReconcileLock(board, now)).toBe(true);
  });

  it('the tick skips its pass while the watch holds the lock', async () => {
    acquireReconcileLock(board, new Date(clock));
    let ran = false;
    queue('AISDLC-1');
    await runDispatchTick(deps({ reconcileNow: () => void (ran = true) }));
    expect(ran).toBe(false);
    expect(spawns).toEqual(['AISDLC-1']);
  });

  it('treats an unreadable lock as stale', () => {
    writeFileSync(path.join(board, 'reconcile.lock'), 'junk');
    expect(acquireReconcileLock(board, new Date(clock))).toBe(true);
  });

  it('names the lock holder, or says it is unknown (AISDLC-1481)', () => {
    const file = path.join(board, 'reconcile.lock');
    writeFileSync(file, JSON.stringify({ pid: 12, at: '2026-11-30T00:00:00.000Z' }));
    expect(describeReconcileLockHolder(board)).toBe('pid 12 since 2026-11-30T00:00:00.000Z');
    writeFileSync(file, JSON.stringify({}));
    expect(describeReconcileLockHolder(board)).toBe('unknown pid');
    writeFileSync(file, 'junk');
    expect(describeReconcileLockHolder(board)).toBe('unknown holder');
  });
});

describe('acquireReconcileLockWithin (AISDLC-1518)', () => {
  it('waits for a held lock that frees within the bound, then takes it', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rl-'));
    try {
      expect(acquireReconcileLock(dir, new Date())).toBe(true);
      let slept = 0;
      expect(
        acquireReconcileLockWithin(dir, 60_000, {
          sleep: () => {
            slept++;
            releaseReconcileLock(dir);
          },
        }),
      ).toBe(true);
      expect(slept).toBe(1);
    } finally {
      removeFixtureDir(dir);
    }
  });

  it('gives up when the holder outlasts the bound', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rl-'));
    try {
      acquireReconcileLock(dir, new Date());
      expect(acquireReconcileLockWithin(dir, 5, { sleep: () => {}, pollMs: 1 })).toBe(false);
      expect(describeReconcileLockHolder(dir)).toContain('pid');
    } finally {
      removeFixtureDir(dir);
    }
  });
});
