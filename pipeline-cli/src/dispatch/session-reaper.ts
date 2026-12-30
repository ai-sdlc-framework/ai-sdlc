/**
 * Board recovery helpers: the cancel acknowledgment (AISDLC-481) and the requeue
 * of stale inflight manifests.
 *
 * Hermetic: all I/O goes through injected `boardDir` and `now` — no real
 * time or filesystem globals.
 */

import { readdirSync } from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_HEARTBEAT_STALE_MS,
  ensureBoardDirs,
  readHeartbeat,
  readInflightManifest,
  inflightClaimedAtMs,
  requeueInflight,
  writeDiagnostic,
} from './board.js';
import { readCancelSignal, removeCancelSignal } from './sessions.js';
import type { DispatchVerdict } from './types.js';

// ---------------------------------------------------------------------------
// Cancel-acknowledgment helper
// ---------------------------------------------------------------------------

/**
 * Check whether a cancel signal exists for a task and, if so, write a board
 * diagnostic. Returns `true` when
 * the session was cancelled (caller should stop the pipeline); `false`
 * otherwise.
 *
 * This is the Worker-side handler. It reads
 * `.ai-sdlc/dispatch/sessions/<task>.cancel.json`, consumes it (removes the
 * file), and writes a board diagnostic so the Conductor's verdict poll sees the
 * cancellation.
 *
 * The cancel signal file is removed BEFORE the diagnostic so that a crash
 * between the two steps never leaves the signal in place for a re-run to
 * honor spuriously.
 *
 * V1 SCOPE: cancel-only. Full pause/resume is a deliberate follow-up (AC-4).
 */
export function honorCancelIfRequested(
  boardDir: string,
  taskId: string,
  opts: { now?: () => Date; decisionId?: string } = {},
): boolean {
  const signal = readCancelSignal(boardDir, taskId);
  if (!signal) return false;

  const now = opts.now ? opts.now() : new Date();

  // Remove the signal first — no spurious re-honor on restart.
  removeCancelSignal(boardDir, taskId);

  // Write a board diagnostic so the Conductor's verdict poll sees cancellation.
  const diagnostic: DispatchVerdict = {
    schemaVersion: 'v1',
    taskId,
    outcome: 'failed',
    completedAt: now.toISOString(),
    workerId: 'session-cancel-handler',
    cause: 'operator-cancel',
    notes: [
      `session cancelled at step boundary`,
      signal.reason ? `reason: ${signal.reason}` : undefined,
      opts.decisionId ? `decision-id: ${opts.decisionId}` : undefined,
    ]
      .filter(Boolean)
      .join('; '),
  };
  try {
    writeDiagnostic(boardDir, diagnostic);
  } catch {
    /* non-fatal */
  }

  return true;
}

// ---------------------------------------------------------------------------
// Requeue reaper
// ---------------------------------------------------------------------------

/** Default number of times a stale manifest is returned to `queue/` before it fails. */
export const DEFAULT_REQUEUE_RETRY_LIMIT = 2;

/** Options for {@link requeueStaleInflight}. */
export interface RequeueOptions {
  /** Heartbeat age limit in milliseconds (default 30 minutes). */
  staleMs?: number;
  /** Requeues allowed per manifest; the next stale event fails it (default 2). */
  retryLimit?: number;
  /**
   * Live session names from the hierarchy roster. When given, an inflight
   * manifest whose claiming session (the heartbeat's worker id) is not in
   * this set is requeued regardless of heartbeat age. Applies only when a
   * heartbeat with a worker id exists; a manifest without one is judged by
   * age alone. Omit when no roster exists.
   */
  roster?: ReadonlySet<string>;
  now?: () => Date;
}

/** What the requeue reaper did with each stale inflight manifest. */
export interface RequeueResult {
  /** Returned to `queue/` with an incremented retry count. */
  requeued: { taskId: string; retryCount: number; reason: string }[];
  /** Past the retry limit; moved to `failed/` with a diagnostic. */
  failed: { taskId: string; retryCount: number; reason: string }[];
}

/**
 * Return stale inflight manifests to `queue/` for another executor.
 *
 * A manifest is stale when its heartbeat (or, with no heartbeat yet, its
 * claim time) is older than `staleMs`, or when a roster is supplied and
 * the claiming session is not on it. Each stale manifest has its retry count
 * incremented and goes back to `queue/`; once the incremented count exceeds
 * `retryLimit` it goes to `failed/` instead.
 */
export function requeueStaleInflight(boardDir: string, opts: RequeueOptions = {}): RequeueResult {
  ensureBoardDirs(boardDir);
  const staleMs = opts.staleMs ?? DEFAULT_HEARTBEAT_STALE_MS;
  const retryLimit = opts.retryLimit ?? DEFAULT_REQUEUE_RETRY_LIMIT;
  const wallNow = (opts.now ?? (() => new Date()))();
  const cutoff = wallNow.getTime() - staleMs;
  const result: RequeueResult = { requeued: [], failed: [] };

  const inflightDir = path.join(boardDir, 'inflight');
  for (const entry of readdirSync(inflightDir)) {
    if (!entry.endsWith('.dispatch.json')) continue;
    const taskId = entry.slice(0, -'.dispatch.json'.length);
    const manifest = readInflightManifest(boardDir, taskId);
    if (!manifest) continue;
    const heartbeat = readHeartbeat(boardDir, taskId);

    let reason: string | undefined;
    if (opts.roster && heartbeat?.workerId && !opts.roster.has(heartbeat.workerId)) {
      reason = `claiming session ${heartbeat.workerId} is no longer on the roster`;
    } else {
      const lastTickMs = heartbeat
        ? Date.parse(heartbeat.lastHeartbeat)
        : (inflightClaimedAtMs(boardDir, taskId) ?? Date.parse(manifest.dispatchedAt));
      if (!Number.isNaN(lastTickMs) && lastTickMs <= cutoff) {
        reason = `no heartbeat for more than ${Math.round(staleMs / 60000)} minutes`;
      }
    }
    if (!reason) continue;

    const priorRetries =
      Number.isInteger(manifest.retryCount) && (manifest.retryCount as number) > 0
        ? (manifest.retryCount as number)
        : 0;
    const retryCount = priorRetries + 1;
    if (retryCount > retryLimit) {
      writeDiagnostic(boardDir, {
        schemaVersion: 'v1',
        taskId,
        outcome: 'failed',
        completedAt: wallNow.toISOString(),
        workerId: 'session-reaper',
        cause: 'retry-limit-exceeded',
        notes: `${reason}; requeued ${priorRetries} time(s), limit ${retryLimit}`,
      });
      result.failed.push({ taskId, retryCount, reason });
    } else if (requeueInflight(boardDir, taskId, retryCount)) {
      result.requeued.push({ taskId, retryCount, reason });
    }
  }
  return result;
}
