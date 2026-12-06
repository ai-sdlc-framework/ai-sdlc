/**
 * The reconcile lock (AISDLC-1189).
 *
 * The lock keeps the in-tick reconcile pass and the `reconcile --watch` process from running a
 * pass at the same time. A session's `cli-dispatch reenter <pr> --executor-round` takes it too
 * (AISDLC-1481), so a planner's re-entry never runs inside a pass.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { now as clockNow } from '../clock.js';

/** A lock older than this is taken over (its holder crashed). */
export const RECONCILE_LOCK_STALE_MS = 10 * 60 * 1000;

function lockFile(boardDir: string): string {
  return path.join(boardDir, 'reconcile.lock');
}

/** Take the reconcile lock; false when a live holder has it. */
export function acquireReconcileLock(boardDir: string, now: Date): boolean {
  const file = lockFile(boardDir);
  mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, JSON.stringify({ pid: process.pid, at: now.toISOString() }), {
        flag: 'wx',
      });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    let at = Number.NaN;
    try {
      at = Date.parse((JSON.parse(readFileSync(file, 'utf-8')) as { at?: string }).at ?? '');
    } catch {
      /* unreadable lock: stale */
    }
    if (!Number.isNaN(at) && now.getTime() - at < RECONCILE_LOCK_STALE_MS) return false;
    rmSync(file, { force: true });
  }
  return false;
}

/** Name the holder of the reconcile lock (`pid <n> since <iso>`), or `unknown holder`. */
export function describeReconcileLockHolder(boardDir: string): string {
  try {
    const held = JSON.parse(readFileSync(lockFile(boardDir), 'utf-8')) as {
      pid?: unknown;
      at?: unknown;
    };
    const pid = typeof held.pid === 'number' ? `pid ${held.pid}` : 'unknown pid';
    return typeof held.at === 'string' ? `${pid} since ${held.at}` : pid;
  } catch {
    return 'unknown holder';
  }
}

/** AISDLC-1518: how long a reenter waits for a reconcile pass to end (one pass length). */
export const RECONCILE_LOCK_WAIT_MS = 120_000;
const RECONCILE_LOCK_POLL_MS = 500;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Take the reconcile lock, polling until `waitMs` has passed (AISDLC-1518). False when a live
 * holder still has it at the end. `sleep` and `now` are injectable for tests.
 */
export function acquireReconcileLockWithin(
  boardDir: string,
  waitMs: number,
  opts: { now?: () => Date; sleep?: (ms: number) => void; pollMs?: number } = {},
): boolean {
  const now = opts.now ?? clockNow;
  const sleep = opts.sleep ?? sleepSync;
  const pollMs = opts.pollMs ?? RECONCILE_LOCK_POLL_MS;
  const deadline = now().getTime() + waitMs;
  for (;;) {
    if (acquireReconcileLock(boardDir, now())) return true;
    if (now().getTime() >= deadline) return false;
    sleep(pollMs);
  }
}

export function releaseReconcileLock(boardDir: string): void {
  rmSync(lockFile(boardDir), { force: true });
}

/** Run `fn` under the reconcile lock; `{ ran: false }` when another pass holds it. */
export async function withReconcileLock<T>(
  boardDir: string,
  now: Date,
  fn: () => T | Promise<T>,
): Promise<{ ran: true; value: T } | { ran: false }> {
  if (!acquireReconcileLock(boardDir, now)) return { ran: false };
  try {
    return { ran: true, value: await fn() };
  } finally {
    releaseReconcileLock(boardDir);
  }
}
