/**
 * AISDLC-1821 — after the PR a `fixesPr` task ran on has landed, the task's file can be on main
 * in both backlog/tasks and backlog/completed. This finds those tasks on the board.
 *
 * @module hierarchy/leftover-task
 */

import { collectVerdicts } from '../dispatch/board.js';
import { readLanding } from './reconcile.js';

/** Ids of delivered `fixesPr` tasks whose target PR has landed. */
export function landedFixTaskIds(boardDir: string): string[] {
  return collectVerdicts(boardDir, { includeFailed: false })
    .filter(
      (v) =>
        v.outcome === 'success' &&
        v.fixesPr !== undefined &&
        readLanding(boardDir, v.fixesPr)?.landed !== undefined,
    )
    .map((v) => v.taskId);
}
