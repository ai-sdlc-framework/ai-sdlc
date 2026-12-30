/**
 * The cancel back-channel of the dispatch board (AISDLC-481). Signals live at:
 *   .ai-sdlc/dispatch/sessions/<task-id-lower>.cancel.json
 *
 * The per-task session record that shared this folder is gone (AISDLC-1902): the
 * agent ids of a run are in the run record (`runs/record.ts`).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Subdirectory under .ai-sdlc/dispatch/ for cancel signals. */
export const SESSIONS_SUBDIR = 'sessions';

/** Directory of the cancel signals, resolved relative to a board root. */
export function sessionsDir(boardDir: string): string {
  return path.join(boardDir, SESSIONS_SUBDIR);
}

/** Filename suffix for cancel control signal files (AISDLC-481). */
const CANCEL_SUFFIX = '.cancel.json';

/**
 * AISDLC-481 — cancel control signal written by the orchestrator for a running
 * session. A running /ai-sdlc execute session reads this at step
 * boundaries and performs a clean abort.
 */
export interface CancelSignal {
  schemaVersion: 'v1';
  taskId: string;
  /** ISO-8601 timestamp the signal was written. */
  cancelledAt: string;
  /** Human-readable reason (audit trail). */
  reason?: string;
  /** Orchestrator / operator session that wrote the cancel. */
  cancelledBy?: string;
}

// ---------------------------------------------------------------------------
// Cancel back-channel helpers (AISDLC-481)
// ---------------------------------------------------------------------------

/** Full path to the cancel signal file for a task. */
export function cancelFilePath(boardDir: string, taskId: string): string {
  return path.join(sessionsDir(boardDir), `${taskId.toLowerCase()}${CANCEL_SUFFIX}`);
}

/**
 * Orchestrator-side: write a cancel signal for a running session.
 * Atomic write (tmp + rename). Idempotent — a pre-existing signal is
 * overwritten (the Conductor is the sole writer; concurrent writes are not
 * a concern).
 */
export function writeCancelSignal(
  boardDir: string,
  signal: CancelSignal,
  opts: { reason?: string; cancelledBy?: string } = {},
): string {
  mkdirSync(sessionsDir(boardDir), { recursive: true });
  const full: CancelSignal = {
    ...signal,
    reason: opts.reason ?? signal.reason,
    cancelledBy: opts.cancelledBy ?? signal.cancelledBy,
  };
  const target = cancelFilePath(boardDir, signal.taskId);
  const tmp = target + '.tmp';
  writeFileSync(tmp, JSON.stringify(full, null, 2), 'utf-8');
  renameSync(tmp, target);
  return target;
}

/**
 * Worker-side: read the cancel signal for a task. Returns null when no
 * signal exists (the normal case — sessions only check at step boundaries).
 */
export function readCancelSignal(boardDir: string, taskId: string): CancelSignal | null {
  const target = cancelFilePath(boardDir, taskId);
  if (!existsSync(target)) return null;
  try {
    return JSON.parse(readFileSync(target, 'utf-8')) as CancelSignal;
  } catch {
    return null;
  }
}

/**
 * Worker-side: remove the cancel signal after the session has honored it.
 * Idempotent on missing files.
 */
export function removeCancelSignal(boardDir: string, taskId: string): void {
  const target = cancelFilePath(boardDir, taskId);
  if (existsSync(target)) {
    try {
      rmSync(target);
    } catch {
      /* best-effort cleanup */
    }
  }
}
