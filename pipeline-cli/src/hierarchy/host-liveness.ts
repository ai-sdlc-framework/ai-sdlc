/**
 * Dispatch-host liveness (AISDLC-1096). The tick lives in the dispatch host's module;
 * when the host is absent nothing ticks and nothing says so. `runDispatchTick` records
 * `lastTickAt`; the watch scheduler runs the same deterministic tick (never a model
 * turn) when the host has missed three intervals and work is queued, and `status`
 * shows the age and who ticked.
 */

import process from 'node:process';

import { readLoopState } from './dispatch-loop.js';
import { peekQueue } from '../dispatch/board.js';
import { schedulerHookConfigured } from './scheduler-hook.js';
import { readBriefToQueue, readClaimToVerdict, readVerdictToDispatch } from './handoff-readers.js';
import { parsePrLifecycleConfig } from './pr-lifecycle-config.js';
import { recordRepairAttempt, repairExhausted } from './watchdog-repairs.js';
import {
  checkRunningTick,
  clearTickRecord,
  tickStallMs,
  writeTickRecord,
  type WatchdogDeps,
} from './tick-watchdog.js';

/** The host's tick interval (mirrors `DEFAULT_TICK_MS` in the dispatch hook). */
export const HOST_TICK_INTERVAL_MS = 30_000;
/** Missed intervals before the scheduler steps in. */
export const MISSED_TICKS = 3;

/** True when the host has not ticked for {@link MISSED_TICKS} intervals (or never). */
export function hostTickStale(boardDir: string, now: Date): boolean {
  const last = readLoopState(boardDir).lastTickAt;
  const at = last ? Date.parse(last) : Number.NaN;
  return !Number.isFinite(at) || now.getTime() - at >= MISSED_TICKS * HOST_TICK_INTERVAL_MS;
}

/** The last tick for `status`; undefined when no tick was recorded. */
export function lastTickInfo(
  boardDir: string,
  now: Date,
): { ageSec: number; by: 'host' | 'scheduler' } | undefined {
  const s = readLoopState(boardDir);
  const at = s.lastTickAt ? Date.parse(s.lastTickAt) : Number.NaN;
  if (!Number.isFinite(at)) return undefined;
  return {
    ageSec: Math.max(0, Math.round((now.getTime() - at) / 1000)),
    by: s.lastTickBy === 'scheduler' ? 'scheduler' : 'host',
  };
}

/** The status line, `last tick: 45s ago by host`. */
export function formatLastTick(
  t: { ageSec: number; by: 'host' | 'scheduler' } | undefined,
): string {
  return t ? `last tick: ${t.ageSec}s ago by ${t.by}` : 'last tick: never';
}

export interface HostWatchDeps {
  boardDir: string;
  now: () => Date;
  /**
   * Starts one tick as the scheduler (the scheduler never calls it while the host is alive). A tick
   * started without waiting returns its pid and calls `onExit` when it ends, so the watchdog can
   * track it (AISDLC-1255).
   */
  runTick: (onExit: () => void) => number | void;
  intervalMs?: number;
  /** Process table for the watchdog (tests). */
  watchdog?: Pick<WatchdogDeps, 'isAlive' | 'kill' | 'later'>;
  /** Stall limit override (tests); default {@link tickStallMs}. */
  stallMs?: number;
}

/** The one stall limit the watchdog and `status` share (AISDLC-1255). */
export function hostStallMs(intervalMs?: number, env: NodeJS.ProcessEnv = process.env): number {
  return tickStallMs(intervalMs ?? HOST_TICK_INTERVAL_MS, env);
}

/**
 * AISDLC-1357: how late the last tick may be before `status` calls the scheduler STALLED. The scheduler
 * steps in after {@link MISSED_TICKS} intervals and checks once per interval, so it is only late past
 * (MISSED_TICKS + 1) intervals. `AI_SDLC_TICK_STALL_MINUTES` still overrides. The running-tick kill limit
 * is {@link hostStallMs}, unchanged.
 */
export function schedulerLateMs(env: NodeJS.ProcessEnv = process.env): number {
  const minutes = Number(env['AI_SDLC_TICK_STALL_MINUTES']);
  return Number.isFinite(minutes) && minutes > 0
    ? minutes * 60_000
    : (MISSED_TICKS + 1) * HOST_TICK_INTERVAL_MS;
}

const defaultWatchdog: Pick<WatchdogDeps, 'isAlive' | 'kill'> = {
  isAlive: (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  },
  kill: (pid, signal) => {
    // Only the negative pid (the tick is its own process-group leader): a reused pid is never
    // signalled as a lone process.
    process.kill(-pid, signal);
  },
};

interface PendingHandoff {
  row: string;
  item: string;
}

/**
 * AISDLC-1526: the fallback tick fires on any pending hand-off the tick owns, not only a non-empty
 * queue: a brief enters the queue only inside a tick, so a brief with an empty queue was never picked
 * up. A held board needs no check here: a held tick still ingests and reports, and skips the actions.
 */
function pendingHandoff(deps: HostWatchDeps): PendingHandoff | undefined {
  if (peekQueue(deps.boardDir).queued > 0) return { row: 'queue-to-claim', item: 'queue' };
  // AISDLC-1513: a configured scheduler hook ticks on an empty queue so claims keep being renewed.
  if (schedulerHookConfigured(deps.boardDir)) return { row: 'scheduler-hook', item: 'hook' };
  const ctx = {
    boardDir: deps.boardDir,
    now: deps.now(),
    config: parsePrLifecycleConfig(null),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    isAlive: deps.watchdog?.isAlive ?? defaultWatchdog.isAlive,
    env: process.env,
  };
  const rows: [string, (c: typeof ctx) => { id: string }[]][] = [
    ['brief-to-queue', readBriefToQueue],
    ['claim-to-verdict', readClaimToVerdict],
    ['verdict-to-dispatch', readVerdictToDispatch],
  ];
  for (const [row, read] of rows) {
    try {
      for (const item of read(ctx)) {
        if (!repairExhausted(deps.boardDir, 'fallback-tick', item.id))
          return { row, item: item.id };
      }
    } catch {
      /* an unreadable row does not stop the tick */
    }
  }
  return undefined;
}

function attempt(
  deps: HostWatchDeps,
  p: PendingHandoff,
  result: 'done' | 'failed',
  detail?: string,
): void {
  try {
    recordRepairAttempt(deps.boardDir, {
      at: deps.now().toISOString(),
      repair: 'fallback-tick',
      row: p.row,
      item: p.item,
      action: 'fallback-tick',
      result,
      ...(detail ? { detail } : {}),
    });
  } catch {
    /* the log is a record, never a reason to skip the tick */
  }
}

/** One check: tick when the host is silent and work is queued. Returns whether it ticked. */
export function hostWatchCheck(deps: HostWatchDeps): boolean {
  // A live tick within its limit keeps the scheduler single-flight; a stalled one is killed and
  // replaced (AISDLC-1255).
  const running = checkRunningTick({
    boardDir: deps.boardDir,
    now: deps.now,
    stallMs: deps.stallMs ?? hostStallMs(deps.intervalMs),
    ...defaultWatchdog,
    ...deps.watchdog,
  });
  if (running === 'running') return false;
  if (!hostTickStale(deps.boardDir, deps.now())) return false;
  // AISDLC-1513: a configured scheduler hook ticks on an empty queue so claims keep being renewed.
  const pending = pendingHandoff(deps);
  if (!pending) return false;
  try {
    const started = deps.now().getTime();
    const pid: number | void = deps.runTick(() => {
      if (typeof pid === 'number') clearTickRecord(deps.boardDir, pid);
    });
    if (typeof pid === 'number') writeTickRecord(deps.boardDir, { pid, startedAt: started });
    attempt(deps, pending, 'done');
  } catch (err) {
    attempt(deps, pending, 'failed', err instanceof Error ? err.message : String(err));
    /* retried at the next check, up to the catalogue limit */
  }
  return true;
}

/** Check on an interval until stopped. */
export function startHostWatch(deps: HostWatchDeps): { stop(): void } {
  const timer = setInterval(() => hostWatchCheck(deps), deps.intervalMs ?? HOST_TICK_INTERVAL_MS);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
