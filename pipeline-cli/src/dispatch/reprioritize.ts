/**
 * `cli-dispatch reprioritize` (AISDLC-904): change the priority of a queued task and
 * optionally attach a note, without hand-editing board files.
 *
 * AISDLC-1015/1047: a note is audit metadata and never changes how the task executes. It always
 * lands in `reorderNote`; `resume` (owned by the reconciler and the reenter path) is never written,
 * so an audit note cannot overwrite an execution instruction.
 */

import { listBoard, peekQueueOrder, updateQueuedManifest } from './board.js';
import { normaliseNote } from './resume.js';

export interface ReprioritizeOptions {
  priority: number;
  /** Audit note stored in `reorderNote` only (validated like a resume note); never touches `resume`. */
  note?: string;
  /** Who made the change (audit only). */
  by?: string;
}

/** Where a queued task stands in the claim order. */
export interface ClaimPlace {
  /** 1-based place among the eligible queue entries; null when the task is held. */
  claimPosition: number | null;
  /** Number of eligible queue entries. */
  eligibleCount: number;
  /** Why the task has no place; set only when `claimPosition` is null. */
  held?: string;
}

/** The place `taskId` has in the order `claim` tries the queue. */
export function claimPlaceOf(boardDir: string, taskId: string): ClaimPlace {
  const order = peekQueueOrder(boardDir);
  const index = order.findIndex((e) => e.taskId === taskId);
  if (index >= 0) return { claimPosition: index + 1, eligibleCount: order.length };
  const entry = listBoard(boardDir).find((e) => e.taskId === taskId && e.state === 'queue');
  return {
    claimPosition: null,
    eligibleCount: order.length,
    held: entry?.reason ?? 'not claimable now (budget-pressure floor)',
  };
}

/** Rewrite `priority` (and `reorderNote` when given) on `queue/<taskId>.dispatch.json`. */
export function reprioritizeQueued(
  boardDir: string,
  taskId: string,
  opts: ReprioritizeOptions,
): string {
  if (!Number.isFinite(opts.priority)) {
    throw new Error('reprioritize: --priority must be a finite number');
  }
  const reorderNote = opts.note !== undefined ? normaliseNote(opts.note) : undefined;
  return updateQueuedManifest(boardDir, taskId, {
    priority: opts.priority,
    ...(reorderNote !== undefined ? { reorderNote } : {}),
  });
}
