/**
 * Tick timing log (AISDLC-1577).
 *
 * Every `cli-hierarchy tick` appends one line to `<board>/tick-log.jsonl`: start, total duration, exit code
 * and the duration of each step and of each other part (AISDLC-1681). A part's duration excludes the parts
 * timed inside it, so the sum never exceeds the total. A `tick-running.json` marker names the part in flight; a tick that never
 * finished (the host aborted it) is recorded as `aborted` by the next tick, naming the step that was running.
 * Upkeep lines (the worktree sweep) go to this log, never to the tick's stdout.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import type { ExecutorCap } from './executor-cap.js';

export const TICK_LOG_FILE = 'tick-log.jsonl';
const RUNNING_FILE = 'tick-running.json';

export interface TickLogLine {
  event: 'tick' | 'aborted' | 'upkeep';
  startedAt?: string;
  durationMs?: number;
  exitCode?: number;
  /** Milliseconds per step, in the order the steps ran. */
  steps?: Record<string, number>;
  /** The step that was running when the tick failed or was aborted. */
  failedStep?: string;
  msg?: string;
  /** The executor cap of the tick (AISDLC-1779); absent on older lines and without ephemeral executors. */
  cap?: number;
  /** The limit that set `cap`. */
  limitedBy?: ExecutorCap['winner'];
}

export const tickLogPath = (boardDir: string): string => path.join(boardDir, TICK_LOG_FILE);

function append(boardDir: string, line: TickLogLine): void {
  try {
    mkdirSync(boardDir, { recursive: true });
    appendFileSync(tickLogPath(boardDir), JSON.stringify(line) + '\n', 'utf-8');
  } catch {
    // a read-only board never fails the tick
  }
}

/** One upkeep line from code that holds no tick timer. */
export function appendUpkeepNote(boardDir: string, msg: string, startedAt: Date): void {
  append(boardDir, { event: 'upkeep', startedAt: startedAt.toISOString(), msg });
}

/** The last `tick` or `aborted` line of the log, or undefined. */
export function lastTickLine(boardDir: string): TickLogLine | undefined {
  let text: string;
  try {
    text = readFileSync(tickLogPath(boardDir), 'utf-8');
  } catch {
    return undefined;
  }
  const lines = text.split('\n').filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const l = JSON.parse(lines[i] as string) as TickLogLine;
      if (l.event === 'tick' || l.event === 'aborted') return l;
    } catch {
      // skip a torn line
    }
  }
  return undefined;
}

/** The step the in-flight (or aborted) tick was running, from its marker. */
export function runningTickStep(boardDir: string): string | undefined {
  try {
    const m = JSON.parse(readFileSync(path.join(boardDir, RUNNING_FILE), 'utf-8')) as {
      step?: string;
    };
    return m.step || undefined;
  } catch {
    return undefined;
  }
}

export interface TickTimer {
  /** Wrap a step; its duration is recorded whether it returns, rejects or throws. */
  timed: <A extends unknown[], R>(name: string, fn: (...a: A) => R) => (...a: A) => R;
  /** Run `fn` now as the part `name`; `timed` is the same for a function called later. */
  part: <R>(name: string, fn: () => R) => R;
  /** An upkeep line, written to the log instead of stdout. */
  note: (msg: string) => void;
  /**
   * Keep the executor cap for the tick's line. The first call wins: it is the cap the spawn step
   * saw, before a new executor changed the load headroom.
   */
  cap: (c: ExecutorCap) => void;
  /** Close the tick: append its line and clear the running marker. */
  finish: (exitCode: number) => void;
}

export function createTickTimer(boardDir: string, nowMs: () => number = Date.now): TickTimer {
  const marker = path.join(boardDir, RUNNING_FILE);
  if (existsSync(marker)) {
    try {
      const prev = JSON.parse(readFileSync(marker, 'utf-8')) as {
        startedAt?: string;
        step?: string;
      };
      append(boardDir, {
        event: 'aborted',
        ...(prev.startedAt ? { startedAt: prev.startedAt } : {}),
        ...(prev.step ? { failedStep: prev.step } : {}),
        exitCode: 1,
      });
    } catch {
      // an unreadable marker is dropped
    }
  }
  const started = nowMs();
  const startedAt = new Date(started).toISOString();
  const steps: Record<string, number> = {};
  let current = '';
  let limit: Pick<TickLogLine, 'cap' | 'limitedBy'> | undefined;
  const mark = (): void => {
    try {
      mkdirSync(boardDir, { recursive: true });
      writeFileSync(marker, JSON.stringify({ startedAt, step: current }) + '\n', 'utf-8');
    } catch {
      // see append
    }
  };
  mark();
  // Open parts, innermost last: the milliseconds spent in the parts nested inside each.
  const open: { name: string; nested: number }[] = [];
  const part = <R>(name: string, fn: () => R): R => {
    const t0 = nowMs();
    const frame = { name, nested: 0 };
    open.push(frame);
    current = name;
    mark();
    const done = (): void => {
      const total = nowMs() - t0;
      steps[name] = (steps[name] ?? 0) + (total - frame.nested);
      open.splice(open.lastIndexOf(frame), 1);
      const parent = open[open.length - 1];
      // With no parent the name stays, so a failure after the part still names the last one.
      if (!parent) return;
      parent.nested += total;
      current = parent.name;
      mark();
    };
    let r: R;
    try {
      r = fn();
    } catch (err) {
      done();
      throw err;
    }
    if (r && typeof (r as { then?: unknown }).then === 'function') {
      return (r as unknown as Promise<unknown>).then(
        (v) => (done(), v),
        (e: unknown) => {
          done();
          throw e;
        },
      ) as R;
    }
    done();
    return r;
  };
  return {
    part,
    timed:
      <A extends unknown[], R>(name: string, fn: (...a: A) => R) =>
      (...a: A): R =>
        part(name, () => fn(...a)),
    note: (msg) => append(boardDir, { event: 'upkeep', startedAt, msg }),
    cap: (c) => {
      limit ??= { cap: c.cap, limitedBy: c.winner };
    },
    finish: (exitCode) => {
      append(boardDir, {
        event: 'tick',
        startedAt,
        durationMs: nowMs() - started,
        exitCode,
        steps,
        ...limit,
        ...(exitCode !== 0 && current ? { failedStep: current } : {}),
      });
      try {
        rmSync(marker, { force: true });
      } catch {
        // see append
      }
    },
  };
}
