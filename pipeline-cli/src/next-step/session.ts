/**
 * Claim heartbeat and cancel back-channel (AISDLC-462, AISDLC-481) for
 * `/ai-sdlc execute`. Both are best-effort and never throw.
 *
 * @module next-step/session
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { NextStepContext } from './types.js';

/** Phase the pipeline reports on the claim's heartbeat (AISDLC-1226). */
export type ClaimPhase = 'awaiting-developer' | 'awaiting-reviewers' | 'done' | 'aborted';

const STEP_PHASE: Record<string, ClaimPhase> = {
  '05-dev-running': 'awaiting-developer',
  '07-reviewers-running': 'awaiting-reviewers',
  done: 'done',
  aborted: 'aborted',
};

/**
 * AISDLC-1226: the pipeline is the single writer of progress. Refresh `inflight/<task>.state.json` with the step
 * marker, a fresh `lastHeartbeat` and the phase (when the step implies one). A no-op when the task holds no claim
 * heartbeat (standalone run); never throws.
 */
export function refreshClaimHeartbeat(
  ctx: NextStepContext,
  taskIdLower: string,
  step: string,
  phase?: ClaimPhase,
): void {
  try {
    const dir = join(ctx.workDir, '.ai-sdlc', 'dispatch', 'inflight');
    const name = readdirSync(dir).find((f) => f.toLowerCase() === `${taskIdLower}.state.json`);
    if (!name) return;
    const file = join(dir, name);
    const hb = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    hb['currentStep'] = step;
    hb.lastHeartbeat = ctx.now().toISOString();
    const next = phase ?? STEP_PHASE[step];
    if (next) hb.phase = next;
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(hb, null, 2) + '\n');
    renameSync(tmp, file);
  } catch {
    // non-fatal by contract
  }
}

/** AISDLC-1592: how often a running `next-step` call refreshes `lastHeartbeat`. */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/** Refresh only the claim's `lastHeartbeat` (no step change); never throws. */
export function touchHeartbeat(ctx: NextStepContext, taskIdLower: string): void {
  try {
    const dir = join(ctx.workDir, '.ai-sdlc', 'dispatch', 'inflight');
    const name = readdirSync(dir).find((f) => f.toLowerCase() === `${taskIdLower}.state.json`);
    if (!name) return;
    const file = join(dir, name);
    const doc = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    doc.lastHeartbeat = ctx.now().toISOString();
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
    renameSync(tmp, file);
  } catch {
    // non-fatal by contract
  }
}

/**
 * Keep `lastHeartbeat` fresh while a long step runs (AISDLC-1592). The timer is unref'd and the
 * returned function stops it; a process that exits stops beating with it.
 */
export function startHeartbeat(
  ctx: NextStepContext,
  taskIdLower: () => string | undefined,
  intervalMs: number = HEARTBEAT_INTERVAL_MS,
): () => void {
  const timer = setInterval(() => {
    const id = taskIdLower();
    if (id) touchHeartbeat(ctx, id);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * Cancel back-channel (AISDLC-481 v1: cancel-only). When a cancel signal file
 * exists, remove the signal, write a board
 * diagnostic and report `true` so the caller aborts cleanly. No-op otherwise.
 */
export function checkCancelSignal(
  ctx: NextStepContext,
  taskIdLower: string,
  taskId: string,
): boolean {
  const sessions = join(ctx.workDir, '.ai-sdlc', 'dispatch', 'sessions');
  const cancelFile = join(sessions, `${taskIdLower}.cancel.json`);
  if (!existsSync(cancelFile)) return false;
  const boardDir = join(ctx.workDir, '.ai-sdlc', 'dispatch');
  let reason = 'operator-cancel';
  let decisionId: string | undefined;
  try {
    const sig = JSON.parse(readFileSync(cancelFile, 'utf8')) as {
      reason?: string;
      decisionId?: string;
    };
    reason = sig.reason || reason;
    decisionId = sig.decisionId;
  } catch {
    // keep defaults
  }
  try {
    rmSync(cancelFile);
  } catch {
    // idempotent
  }
  try {
    const failedDir = join(boardDir, 'failed');
    mkdirSync(failedDir, { recursive: true });
    const notes = [
      'session cancelled at step boundary',
      `reason: ${reason}`,
      decisionId ? `decision-id: ${decisionId}` : null,
    ]
      .filter(Boolean)
      .join('; ');
    const diagPath = join(failedDir, `${taskId}.diagnostic.json`);
    writeFileSync(
      `${diagPath}.tmp`,
      JSON.stringify(
        {
          schemaVersion: 'v1',
          taskId,
          outcome: 'failed',
          completedAt: ctx.now().toISOString(),
          workerId: 'session-cancel-handler',
          cause: 'operator-cancel',
          notes,
        },
        null,
        2,
      ),
    );
    renameSync(`${diagPath}.tmp`, diagPath);
  } catch {
    // diagnostic is best-effort
  }
  return true;
}
