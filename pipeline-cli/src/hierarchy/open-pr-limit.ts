/**
 * The open-PR limit and the reconcile lock (AISDLC-1189, DEC-0373).
 *
 * Dispatch lands and repairs open PRs before it claims new tasks. A new-task entry is not
 * claimed while the open task PRs are at the limit; a repair entry always is. The limit
 * resolves `AI_SDLC_OPEN_PR_LIMIT`, then `<board>/config.json` `{ "executors": { "openPrLimit": N } }`,
 * then `executors.max`. An invalid value falls through to the next source.
 *
 * The lock keeps the in-tick reconcile pass and the `reconcile --watch` process from running a
 * pass at the same time. A session's `cli-dispatch reenter <pr> --executor-round` takes it too
 * (AISDLC-1481), so a planner's re-entry never runs inside a pass.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { isReEntering } from '../dispatch/board.js';
import { resolveExecutorsMax } from './executor-cap.js';
import { listLanding, type LandingRecord } from './reconcile.js';
import { configPath } from './thresholds.js';

/** The configured limit: env, then config file, then `executors.max`. */
export function resolveOpenPrLimit(
  boardDir: string,
  env: Record<string, string | undefined> = {},
): number {
  const raw = env.AI_SDLC_OPEN_PR_LIMIT;
  if (raw !== undefined && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isInteger(n) && n > 0) return n;
  }
  try {
    if (existsSync(configPath(boardDir))) {
      const doc = JSON.parse(readFileSync(configPath(boardDir), 'utf-8')) as {
        executors?: { openPrLimit?: unknown };
      };
      const m = doc.executors?.openPrLimit;
      if (typeof m === 'number' && Number.isInteger(m) && m > 0) return m;
    }
  } catch {
    /* malformed config: next source */
  }
  return resolveExecutorsMax(boardDir, env);
}

/** PR numbers of open task PRs: landed and closed-unlanded records, and non-task kinds, do not count. */
export function openTaskPrs(boardDir: string): number[] {
  return openTaskRecords(boardDir).map((r) => r.pr);
}

/** AISDLC-1480: open task PRs the operator parked, with when and why. */
export function parkedTaskPrs(boardDir: string): { pr: number; at: string; reason: string }[] {
  return openTaskRecords(boardDir).flatMap((r) =>
    r.parked ? [{ pr: r.pr, at: r.parked.at, reason: r.parked.reason }] : [],
  );
}

function openTaskRecords(boardDir: string): LandingRecord[] {
  try {
    return listLanding(boardDir).filter((r) => r.kind === 'task' && !r.landed && !r.closedUnlanded);
  } catch {
    return [];
  }
}

/**
 * Open task PRs split for the cap (AISDLC-1234, DEC-0396): a PR whose task has an inflight claim
 * or a queued repair manifest is re-entering the pipeline and is excluded from `counted`.
 * AISDLC-1480: a PR the operator parked is excluded too; the ceiling still counts it.
 */
export function countedTaskPrs(boardDir: string): { counted: number[]; excluded: number[] } {
  const counted: number[] = [];
  const excluded: number[] = [];
  for (const r of openTaskRecords(boardDir)) {
    if (r.parked !== undefined) {
      excluded.push(r.pr);
      continue;
    }
    let reEntering = false;
    try {
      reEntering = r.taskId !== undefined && isReEntering(boardDir, r.taskId);
    } catch {
      /* unreadable manifest: count the PR */
    }
    (reEntering ? excluded : counted).push(r.pr);
  }
  return { counted, excluded };
}

export interface OpenPrState {
  limit: number;
  /** `limit + executors.max`: total open task PRs of any state may not reach it. */
  ceiling: number;
  /** All open task PRs. */
  open: number[];
  /** Open task PRs that count toward `limit`. */
  counted: number[];
  /** Open task PRs excluded from the count: re-entering or parked. */
  excluded: number[];
  /** AISDLC-1480: the parked subset of `excluded`. */
  parked?: number[];
  atLimit: boolean;
}

export function openPrState(
  boardDir: string,
  env: Record<string, string | undefined> = {},
): OpenPrState {
  const limit = resolveOpenPrLimit(boardDir, env);
  const ceiling = limit + resolveExecutorsMax(boardDir, env);
  const open = openTaskPrs(boardDir);
  const { counted, excluded } = countedTaskPrs(boardDir);
  const parked = parkedTaskPrs(boardDir).map((p) => p.pr);
  return {
    limit,
    ceiling,
    open,
    counted,
    excluded,
    ...(parked.length > 0 ? { parked } : {}),
    atLimit: counted.length >= limit || open.length >= ceiling,
  };
}

/** The `OPEN PRS` line of `status`. */
export function formatOpenPrs(s: OpenPrState): string {
  const parked = new Set(s.parked ?? []);
  const list = (ns: readonly number[]) => ns.map((n) => `#${n}`).join(', ');
  const reEntering = s.excluded.filter((n) => !parked.has(n));
  const ex = reEntering.length > 0 ? `; excluded (re-entering): ${list(reEntering)}` : '';
  const pk = parked.size > 0 ? `; excluded (parked): ${list([...parked])}` : '';
  return `OPEN PRS ${s.counted.length} counted of limit ${s.limit}, ${s.open.length} total of ceiling ${s.ceiling}${ex}${pk}${s.atLimit ? ' (new tasks held; repairs still claimed)' : ''}`;
}

/** The reason line logged when new-task entries are held at the limit. */
export function openPrHoldReason(s: OpenPrState, held: readonly string[]): string {
  const prs = s.open.map((n) => `#${n}`).join(', ');
  return `not claiming new tasks (${held.join(', ')}): ${s.counted.length} counted of limit ${s.limit}, ${s.open.length} open of ceiling ${s.ceiling} (${prs}); land or repair them first`;
}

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
