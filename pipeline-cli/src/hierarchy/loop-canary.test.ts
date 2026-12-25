import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { peekQueue } from '../dispatch/board.js';
import { computeCap, formatExecutorCap, type ExecutorCap } from './executor-cap.js';
import { writeHold } from './hold.js';
import { writeRoster } from './roster.js';
import type { RosterEntry } from './types.js';
import { spawnedExecutorName } from './validate.js';
import {
  advanceCanaryRun,
  canaryDue,
  isCanaryTask,
  listCanaryRuns,
  markCanaryDue,
  noteCanaryHold,
  noteCanaryLimited,
  runningCanary,
  startCanaryRun,
  writeClearStamp,
  type CanaryRun,
} from './loop-canary.js';
import { runLoopCanaryCommand } from './loop-canary-run.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let root: string;
let board: string;
let clock: number;
const now = (): Date => new Date(clock);
const MIN = 60_000;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'loop-canary-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
  clock = Date.parse('2026-10-28T10:00:00Z');
});
afterEach(() => removeFixtureDir(root));

function start() {
  return startCanaryRun({
    boardDir: board,
    workDir: root,
    baseSha: 'a'.repeat(40),
    dispatchedBy: 'dispatch',
    now,
  });
}

/** Play the executor and dispatch: claim, verdict, handled, optional clear stamp. */
function play(taskId: string, o: { stamp: boolean; verdict?: boolean }): void {
  const q = path.join(board, 'queue', `${taskId}.dispatch.json`);
  const inflight = path.join(board, 'inflight');
  mkdirSync(inflight, { recursive: true });
  const m = JSON.parse(readFileSync(q, 'utf-8'));
  rmSync(q);
  writeFileSync(
    path.join(inflight, `${taskId}.dispatch.json`),
    JSON.stringify({ ...m, workerId: 'exec-1' }),
  );
  if (o.verdict === false) return;
  const completedAt = now().toISOString();
  mkdirSync(path.join(board, 'done'), { recursive: true });
  writeFileSync(
    path.join(board, 'done', `${taskId}.verdict.json`),
    JSON.stringify({ taskId, workerId: 'exec-1', outcome: 'success', completedAt }),
  );
  writeFileSync(
    path.join(board, 'operator-dispatch.state.json'),
    JSON.stringify({ handled: [`done:${taskId}:${completedAt}`] }),
  );
  if (o.stamp) {
    clock += 1000;
    writeClearStamp(board, 'exec-1', now());
  }
}

describe('loop canary', () => {
  it('passes when all five stages are reached in order', () => {
    const run = start();
    expect(isCanaryTask(run.taskId)).toBe(true);
    play(run.taskId, { stamp: true });
    expect(advanceCanaryRun(board, run, now()).finished).toBeUndefined();
    play(run.followTaskId, { stamp: false, verdict: false });
    const r = advanceCanaryRun(board, run, now());
    expect(r.finished).toBe('pass');
    expect(Object.keys(r.run.stages)).toHaveLength(5);
    expect(listCanaryRuns(board)[0]?.status).toBe('pass');
  });

  it('fails naming executorCleared when the clear stamp is never written', () => {
    const run = start();
    play(run.taskId, { stamp: false });
    expect(advanceCanaryRun(board, run, now()).finished).toBeUndefined();
    clock += 11 * MIN;
    const r = advanceCanaryRun(board, run, now());
    expect(r.finished).toBe('fail');
    expect(r.run.failedStage).toBe('executorCleared');
    expect(r.message).toContain('executorCleared');
    expect(runningCanary(board)).toBeUndefined();
  });

  it('fails at claimed when nobody claims, and retires the queued probes', () => {
    const run = start();
    clock += 16 * MIN;
    const r = advanceCanaryRun(board, run, now());
    expect(r.run.failedStage).toBe('claimed');
    expect(peekQueue(board).queued).toBe(0);
  });

  it('does not count held time: claimed within the deadline counted from the lift passes', () => {
    const run = start();
    clock += MIN;
    noteCanaryHold(board, run, now(), true);
    noteCanaryHold(board, run, now(), true);
    clock += 5 * 60 * MIN;
    noteCanaryHold(board, run, now(), false);
    expect(runningCanary(board)?.heldSince).toBeUndefined();
    expect(runningCanary(board)?.heldMs).toBe(5 * 60 * MIN);
    clock += 5 * MIN;
    expect(advanceCanaryRun(board, run, now()).finished).toBeUndefined();
    play(run.taskId, { stamp: false, verdict: false });
    expect(advanceCanaryRun(board, run, now()).run.stages.claimed).toBeDefined();
  });

  it('fails with the existing reason when still unclaimed past the deadline after the lift', () => {
    const run = start();
    noteCanaryHold(board, run, now(), true);
    clock += 5 * 60 * MIN;
    noteCanaryHold(board, run, now(), false);
    clock += 16 * MIN;
    const r = advanceCanaryRun(board, run, now());
    expect(r.finished).toBe('fail');
    expect(r.run.reason).toBe('stage claimed missed its 15 min deadline');
  });

  it('noteCanaryHold ignores a finished run', () => {
    const run = start();
    run.status = 'pass';
    noteCanaryHold(board, run, now(), true);
    expect(run.heldSince).toBeUndefined();
  });

  it('fails at developed on a failed verdict', () => {
    const run = start();
    play(run.taskId, { stamp: false, verdict: false });
    mkdirSync(path.join(board, 'failed'), { recursive: true });
    writeFileSync(path.join(board, 'failed', `${run.taskId}.verdict.json`), '{}');
    expect(advanceCanaryRun(board, run, now()).run.failedStage).toBe('developed');
  });

  it('is due after up, then daily, never while running', () => {
    expect(canaryDue(board, now())).toBe(true);
    const run = start();
    expect(canaryDue(board, now())).toBe(false);
    clock += 16 * MIN;
    advanceCanaryRun(board, run, now());
    expect(canaryDue(board, now())).toBe(false);
    markCanaryDue(board);
    expect(canaryDue(board, now())).toBe(true);
  });

  it('refuses a second run in flight', () => {
    start();
    expect(() => start()).toThrow(/already in flight/);
  });

  it('excludes canary ids from the board counts', () => {
    const run = start();
    play(run.taskId, { stamp: true });
    const c = peekQueue(board);
    expect(c).toEqual({
      queued: 0,
      inflight: 0,
      done: 0,
      failed: 0,
      oldestQueued: null,
    });
  });

  it('canary run: pass record exit 0, failure exit 1 with planner message, refuses under a hold', async () => {
    const logs: string[] = [];
    const sent: string[] = [];
    const deps = (stamp: boolean) => ({
      boardDir: board,
      workDir: root,
      baseSha: 'a'.repeat(40),
      dispatchedBy: 'canary',
      now,
      log: (l: string) => logs.push(l),
      notifyPlanner: (t: string) => sent.push(t),
      sleep: async () => {
        const r = runningCanary(board);
        if (!r) return;
        if (!r.stages.claimed) play(r.taskId, { stamp });
        else if (!r.stages.reclaimed && (!stamp ? false : true)) {
          play(r.followTaskId, { stamp: false, verdict: false });
        } else clock += 11 * MIN;
      },
    });
    expect(await runLoopCanaryCommand(deps(true))).toBe(0);
    clock += MIN;
    expect(await runLoopCanaryCommand(deps(false))).toBe(1);
    expect(sent[0]).toContain('executorCleared');
    writeHold(board, { reason: 'x', since: '', by: 'p' });
    expect(await runLoopCanaryCommand(deps(true))).toBe(1);
    expect(logs.at(-1)).toContain('held');
  });
});

describe('loop canary while no executor may start (AISDLC-1743)', () => {
  /** A cap read from the real inputs; `set` changes them between calls. */
  let max: number;
  let allowance: number;
  let ceiling: number | undefined;
  let headroom: number;
  const readCap = (): ExecutorCap => {
    const cap = computeCap(max, allowance, ceiling, headroom);
    const winner =
      headroom <= 0
        ? 'load headroom'
        : allowance <= 0
          ? 'pacer allowance'
          : ceiling !== undefined && ceiling <= cap
            ? 'board ceiling'
            : 'executors.max';
    return { max, ceiling, allowance, headroom, cap, winner };
  };
  beforeEach(() => {
    max = 2;
    allowance = Number.POSITIVE_INFINITY;
    ceiling = undefined;
    headroom = Number.POSITIVE_INFINITY;
  });

  /** Fill the roster with spawned executors for `taskIds`. */
  const running = (...taskIds: string[]): void => {
    writeRoster(board, {
      schemaVersion: 'v1',
      sessions: taskIds.map((taskId) => {
        const name = spawnedExecutorName(taskId);
        return {
          role: 'executor',
          name,
          taskId,
          tmuxSession: name,
          tmuxWindow: name,
          paneId: '%1',
          pid: 1,
          model: 'sonnet',
          permissionMode: 'bypassPermissions',
          startedAt: now().toISOString(),
          status: 'running',
        } as RosterEntry;
      }),
    });
  };
  const advance = (run: CanaryRun) => advanceCanaryRun(board, run, now(), undefined, readCap);

  const limits: [string, () => void, ExecutorCap['winner']][] = [
    ['load headroom', () => (headroom = 0), 'load headroom'],
    ['the pacer', () => (allowance = 0), 'pacer allowance'],
    [
      'the board ceiling',
      () => {
        ceiling = 1;
        running('AISDLC-1');
      },
      'board ceiling',
    ],
    ['full slots', () => running('AISDLC-1', 'AISDLC-2'), 'executors.max'],
  ];
  const lift = (): void => {
    allowance = headroom = Number.POSITIVE_INFINITY;
    ceiling = undefined;
    running();
  };

  it.each(limits)('stops the claimed and reclaimed clocks for %s', (_name, apply, by) => {
    const run = start();
    apply();
    expect(advance(run).limitedBy).toBe(by);
    clock += 60 * MIN;
    expect(advance(run).finished).toBeUndefined();
    lift();
    clock += MIN;
    expect(advance(run).finished).toBeUndefined();
    expect(run.limits?.claimed).toEqual({ ms: 61 * MIN, by: [by] });

    play(run.taskId, { stamp: true });
    apply();
    advance(run);
    clock += 60 * MIN;
    expect(advance(run).finished).toBeUndefined();
    lift();
    clock += MIN;
    advance(run);
    expect(run.limits?.reclaimed).toEqual({ ms: 61 * MIN, by: [by] });
    play(run.followTaskId, { stamp: false, verdict: false });
    expect(advance(run).finished).toBe('pass');
    expect(run.limitedNow).toBeUndefined();
  });

  it('fails with the cap line when a slot is free and the probe stays unclaimed', () => {
    const run = start();
    running('AISDLC-1');
    clock += 16 * MIN;
    const r = advance(run);
    expect(r.run.reason).toBe(
      `stage claimed missed its 15 min deadline; ${formatExecutorCap(readCap())}; 1 running`,
    );
    expect(r.message).toContain('EXECUTOR CAP 2');
  });

  it('keeps the deadline running for a probe whose executor was started', () => {
    const run = start();
    running('AISDLC-1', run.taskId);
    clock += 16 * MIN;
    expect(advance(run).run.failedStage).toBe('claimed');
  });

  it('closes the stopped span when the probe is claimed while limited', () => {
    const run = start();
    headroom = 0;
    advance(run);
    clock += 5 * MIN;
    play(run.taskId, { stamp: false, verdict: false });
    advance(run);
    expect(run.limitedNow).toBeUndefined();
    expect(run.limits?.claimed?.ms).toBe(5 * MIN);
  });

  it('says once that nothing started and once that nothing finished for 24 h', () => {
    const say = (notStarted: boolean) =>
      noteCanaryLimited(board, now(), 'load headroom', notStarted);
    expect(say(true)).toContain('not started');
    expect(say(true)).toBeUndefined();
    clock += 23 * 60 * MIN;
    expect(say(false)).toBeUndefined();
    clock += 60 * MIN;
    expect(say(true)).toContain('no run has finished for 24 h');
    clock += 48 * 60 * MIN;
    expect(say(true)).toBeUndefined();
  });

  it('canary run: refuses to start when no executor may start', async () => {
    const logs: string[] = [];
    max = 1;
    running('AISDLC-1');
    const code = await runLoopCanaryCommand({
      boardDir: board,
      workDir: root,
      baseSha: 'a'.repeat(40),
      dispatchedBy: 'canary',
      now,
      sleep: async () => {},
      log: (l) => logs.push(l),
      executorCap: readCap,
    });
    expect(code).toBe(1);
    expect(logs[0]).toContain('limited by executors.max');
    expect(listCanaryRuns(board)).toEqual([]);
  });
});
