/**
 * The one extra executor slot for an open pull request repair near the budget line
 * (AISDLC-1997, DEC-0801).
 *
 * `executor-cap.ts` is loaded by `cli-hierarchy` before any subcommand runs, so this module
 * reads the board and roster files itself and imports no schema or YAML package.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { RosterEntry } from './types.js';
import { isSpawnedExecutorNameOf } from './validate.js';

export interface RepairSlot {
  /** A queued repair may start beside the one executor the pacer allows. */
  open: boolean;
  /** The task whose repair holds the slot now; the cap already counts it. */
  taskId?: string;
}

function readJson<T>(file: string): T | undefined {
  try {
    return (JSON.parse(readFileSync(file, 'utf-8')) as T | null) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * True when the task's claimed or queued manifest sends it back to its own pull request and the
 * landing record shows that pull request open. A pull request with no readable record is of
 * unknown state and does not count; nor does `fixesPr` without `resume`.
 */
export function isOpenPrRepair(boardDir: string, taskId: string): boolean {
  const manifestOf = (sub: 'inflight' | 'queue') =>
    readJson<{ resume?: { prNumber?: unknown } }>(
      path.join(boardDir, sub, `${taskId}.dispatch.json`),
    );
  const pr = (manifestOf('inflight') ?? manifestOf('queue'))?.resume?.prNumber;
  if (typeof pr !== 'number' || !Number.isSafeInteger(pr)) return false;
  const r = readJson<{ pr?: number; state?: string; landed?: string; closedUnlanded?: string }>(
    path.join(boardDir, 'landing', `${pr}.json`),
  );
  return r?.pr === pr && !r.landed && !r.closedUnlanded && r.state !== 'merged';
}

/** Task ids of the spawned executors in the roster. */
function executorTasks(boardDir: string): string[] {
  const doc = readJson<{ sessions?: unknown }>(path.join(boardDir, 'hierarchy.json'));
  if (!Array.isArray(doc?.sessions)) return [];
  return (doc.sessions as Partial<RosterEntry>[]).flatMap((e) =>
    e?.role === 'executor' &&
    typeof e.taskId === 'string' &&
    isSpawnedExecutorNameOf(e.name ?? '', e.taskId)
      ? [e.taskId]
      : [],
  );
}

/**
 * The extra slot beside a cap of one: none unless the pacer allowance is 1 and every other limit
 * leaves `room` for two. A running repair shuts it, and holds it once a second executor runs. A
 * lone repair uses the one base slot.
 */
export function repairSlotOf(
  boardDir: string,
  allowance: number,
  room: number,
): RepairSlot | undefined {
  if (allowance !== 1 || room < 2) return undefined;
  const live = executorTasks(boardDir);
  const holder = live.filter((id) => isOpenPrRepair(boardDir, id)).pop();
  if (holder === undefined) return { open: true };
  return live.length >= 2 ? { open: false, taskId: holder } : { open: false };
}
