/** AISDLC-1513: the scheduler hook, its activation, failure isolation and enqueue guards. */

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOOP_STATE_FILENAME, runDispatchTick, type LoopDeps } from './dispatch-loop.js';
import { hostWatchCheck } from './host-liveness.js';
import { writeHold } from './hold.js';
import {
  formatSchedulerHook,
  readSchedulerConfig,
  runSchedulerHook,
  schedulerHookConfigured,
  type SchedulerTickContext,
} from './scheduler-hook.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { writeVerdict } from '../dispatch/board.js';

let tmp: string;
let board: string;
let work: string;
const NOW = new Date('2026-12-06T12:00:00Z');

function config(scheduler: unknown): void {
  writeFileSync(path.join(board, 'config.json'), JSON.stringify({ scheduler }));
}

function task(id: string, extra = ''): void {
  writeFileSync(
    path.join(work, 'backlog', 'tasks', `${id} - t.md`),
    `---\nid: ${id}\ntitle: t\nstatus: To Do\n${extra}---\n`,
  );
}

function loop(over: Partial<LoopDeps> = {}): LoopDeps {
  return {
    boardDir: board,
    workerId: 'operator-dispatch',
    now: () => NOW,
    enqueue: () => [],
    clear: async () => ({ ok: true }),
    playbook: () => ({ kind: 'escalate', message: 'x' }) as never,
    operational: new Set(),
    ...over,
  };
}

function hook(over: Record<string, unknown> = {}) {
  return {
    boardDir: board,
    workerId: 'w1',
    workDir: work,
    now: () => NOW,
    enqueue: vi.fn((e: unknown[]) => e.map(() => 'p')),
    ...over,
  };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'sched-hook-'));
  board = path.join(tmp, 'board');
  work = path.join(tmp, 'work');
  mkdirSync(board, { recursive: true });
  mkdirSync(path.join(work, 'backlog', 'tasks'), { recursive: true });
});
afterEach(() => removeFixtureDir(tmp));

describe('activation', () => {
  it('is off without scheduler.url and writes nothing', async () => {
    const load = vi.fn();
    expect(await runSchedulerHook(hook({ loadPlugin: load }))).toBeUndefined();
    config({ plugin: 'x' });
    expect(await runSchedulerHook(hook({ loadPlugin: load }))).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    expect(readdirSync(board).sort()).toEqual(['config.json']);
    expect(schedulerHookConfigured(board)).toBe(false);
    expect(formatSchedulerHook(board)).toBeUndefined();
  });

  it('reads defaults and ignores malformed config', () => {
    writeFileSync(path.join(board, 'config.json'), '{nope');
    expect(readSchedulerConfig(board)).toBeUndefined();
    config({ url: 'https://s', plugin: 'p', timeoutMs: 5 });
    expect(readSchedulerConfig(board)).toEqual({ url: 'https://s', plugin: 'p', timeoutMs: 5 });
    config({ url: 'https://s', timeoutMs: -1 });
    expect(readSchedulerConfig(board)?.timeoutMs).toBe(10_000);
  });
});

describe('plugin call', () => {
  it('calls the plugin once with the board view and worker id', async () => {
    config({ url: 'https://s', plugin: 'p' });
    writeFileSync(path.join(board, 'x'), '');
    mkdirSync(path.join(board, 'queue'), { recursive: true });
    writeFileSync(
      path.join(board, 'queue', 'AISDLC-1.dispatch.json'),
      JSON.stringify({ schemaVersion: 'v1', taskId: 'AISDLC-1' }),
    );
    writeVerdict(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-2',
      outcome: 'success',
      completedAt: NOW.toISOString(),
      workerId: 'e',
    });
    const tick = vi.fn();
    const state = await runSchedulerHook(hook({ loadPlugin: async () => ({ default: { tick } }) }));
    expect(state?.status).toBe('ok');
    expect(tick).toHaveBeenCalledTimes(1);
    const ctx = tick.mock.calls[0]![0] as SchedulerTickContext;
    expect(ctx.workerId).toBe('w1');
    expect(ctx.url).toBe('https://s');
    expect(ctx.board.queue.map((e) => e.taskId)).toContain('AISDLC-1');
    expect(ctx.board.verdicts).toEqual([{ taskId: 'AISDLC-2', outcome: 'success' }]);
    expect(formatSchedulerHook(board)).toContain('scheduler hook: ok');
  });

  it('runs from runDispatchTick on every tick, for both tick drivers', async () => {
    config({ url: 'https://s', plugin: 'p' });
    const tick = vi.fn();
    const loadPlugin = async () => ({ tick });
    await runDispatchTick(loop({ schedulerHook: { workDir: work, loadPlugin } }));
    await runDispatchTick(
      loop({ schedulerHook: { workDir: work, loadPlugin }, tickedBy: 'scheduler' }),
    );
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it('does not run the plugin from runDispatchTick when unset', async () => {
    const loadPlugin = vi.fn();
    const r = await runDispatchTick(loop({ schedulerHook: { workDir: work, loadPlugin } }));
    expect(loadPlugin).not.toHaveBeenCalled();
    expect(existsSync(path.join(board, 'scheduler-hook.json'))).toBe(false);
    expect(r.reports.some((x) => x.text.includes('scheduler hook'))).toBe(false);
  });
});

describe('failure isolation', () => {
  beforeEach(() => config({ url: 'https://s', plugin: 'p', timeoutMs: 20 }));

  it('records a plugin that does not resolve, and the tick completes', async () => {
    const loadPlugin = async () => {
      throw new Error('Cannot find module');
    };
    const r = await runDispatchTick(loop({ schedulerHook: { workDir: work, loadPlugin } }));
    expect(r.reports.map((x) => x.text).join('\n')).toContain('scheduler hook failed');
    expect(formatSchedulerHook(board)).toMatch(/FAILED .*did not resolve/);
    expect(readFileSync(path.join(board, 'scheduler-hook-events.jsonl'), 'utf-8')).toContain(
      'scheduler-hook-failed',
    );
  });

  it('records a throw, a timeout, a bad export and a missing plugin key', async () => {
    const thrown = await runSchedulerHook(
      hook({ loadPlugin: async () => ({ tick: () => Promise.reject(new Error('boom')) }) }),
    );
    expect(thrown?.reason).toBe('boom');
    const slow = await runSchedulerHook(
      hook({ loadPlugin: async () => ({ tick: () => new Promise(() => undefined) }) }),
    );
    expect(slow?.reason).toContain('exceeded 20 ms');
    const bad = await runSchedulerHook(hook({ loadPlugin: async () => ({}) }));
    expect(bad?.reason).toContain('does not export a tick');
    config({ url: 'https://s' });
    const none = await runSchedulerHook(hook());
    expect(none?.reason).toContain('scheduler.plugin is not');
    expect(formatSchedulerHook(board)).toContain('FAILED');
  });

  it('shows configured, not run yet', () => {
    expect(formatSchedulerHook(board)).toContain('not run yet');
  });

  it('really imports a plugin path from the install', async () => {
    writeFileSync(path.join(work, 'plug.mjs'), 'export const tick = () => {};\n');
    config({ url: 'https://s', plugin: './plug.mjs' });
    expect((await runSchedulerHook(hook()))?.status).toBe('ok');
    config({ url: 'https://s', plugin: './missing.mjs' });
    expect((await runSchedulerHook(hook()))?.status).toBe('failed');
  });
});

describe('enqueue guards', () => {
  async function attempt(entries: { taskId: string }[], h = hook()) {
    config({ url: 'https://s', plugin: 'p' });
    let err: string | undefined;
    await runSchedulerHook({
      ...h,
      loadPlugin: async () => ({
        tick: (ctx: SchedulerTickContext) => {
          try {
            ctx.enqueue(entries);
          } catch (e) {
            err = (e as Error).message;
          }
        },
      }),
    });
    return { err, enqueue: h.enqueue };
  }

  it('passes clean tasks through to enqueue, keeping only ordering fields', async () => {
    task('AISDLC-7');
    const { err, enqueue } = await attempt([
      { taskId: 'AISDLC-7', priority: 2, fixesPr: 9 } as never,
    ]);
    expect(err).toBeUndefined();
    expect(enqueue).toHaveBeenCalledWith([{ taskId: 'AISDLC-7', priority: 2 }]);
  });

  it('refuses dispatchable: false, blocked.reason and a held board', async () => {
    task('AISDLC-8', 'dispatchable: false\n');
    task('AISDLC-9', 'blocked:\n  reason: waiting on legal\n');
    task('AISDLC-10');
    const a = await attempt([{ taskId: 'AISDLC-8' }]);
    expect(a.err).toContain('dispatchable: false');
    const b = await attempt([{ taskId: 'AISDLC-9' }]);
    expect(b.err).toContain('blocked.reason');
    writeHold(board, { reason: 'paused', since: 's', by: 'b' });
    const c = await attempt([{ taskId: 'AISDLC-10' }]);
    expect(c.err).toContain('board is held');
    expect(a.enqueue).not.toHaveBeenCalled();
    expect(b.enqueue).not.toHaveBeenCalled();
    expect(c.enqueue).not.toHaveBeenCalled();
  });
});

describe('hostWatchCheck', () => {
  const stale = () =>
    writeFileSync(
      path.join(board, LOOP_STATE_FILENAME),
      JSON.stringify({
        schemaVersion: 'v1',
        ingested: {},
        rejected: {},
        handled: [],
        lastTickAt: '2026-12-06T11:00:00Z',
      }),
    );

  it('ticks an empty queue only while the hook is configured', () => {
    stale();
    const runTick = vi.fn();
    expect(hostWatchCheck({ boardDir: board, now: () => NOW, runTick })).toBe(false);
    config({ url: 'https://s', plugin: 'p' });
    expect(hostWatchCheck({ boardDir: board, now: () => NOW, runTick })).toBe(true);
    expect(runTick).toHaveBeenCalledTimes(1);
  });
});
