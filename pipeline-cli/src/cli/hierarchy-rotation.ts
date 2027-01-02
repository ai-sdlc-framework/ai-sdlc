/**
 * Rotation and handoff helpers of `cli-hierarchy tick`, loaded only by that subcommand (AISDLC-1658).
 *
 * @module cli/hierarchy-rotation
 */

import {
  writeHandoff,
  desktopNotice,
  readRosterChecked,
  checkSendTarget,
  writeRotateRequest,
  paneHasLiveNextStep,
  paneInfo,
  type HierarchyDeps,
  appendRotationLog,
  checkHandoffProof,
  escalateUnclearedRotation,
  escalateUnprovenRotation,
  markRotation,
  readRotateRequest,
} from '../hierarchy/index.js';
import type { SessionHealth } from '../hierarchy/dispatch-loop.js';
import { executorLooksBusy } from '../hierarchy/idle-executor.js';
import { listInflight } from '../hierarchy/inflight.js';
import { resolveThresholds, ROTATE_CEILING_FACTOR } from '../hierarchy/thresholds.js';
import type { HierarchyRole } from '../hierarchy/types.js';

/**
 * AISDLC-1592: an executor the host calls idle may still run a long `next-step` (a live process under
 * its pane) or hold a claim with a fresh heartbeat; dispatch must not send it `enqueue` then.
 */
export function busyBeyondPane(
  deps: HierarchyDeps,
  entry: { name: string; tmuxSession: string; tmuxWindow: string },
): boolean {
  return executorLooksBusy(entry.name, listInflight(deps.boardDir), {
    hasLiveNextStep: () =>
      paneHasLiveNextStep(
        deps.run,
        paneInfo(deps.run, entry.tmuxSession, entry.tmuxWindow).panePid,
      ),
    now: deps.now,
  });
}

/**
 * AISDLC-2002: what the tick needs to tell an over-context executor that waits on its reviewers from
 * one that is stuck: the phase and last heartbeat of its claim, and whether its context reached the
 * upper limit. Empty for a session under its threshold.
 */
export function rotationProgress(
  boardDir: string,
  row: {
    entry: { role: HierarchyRole };
    inflightTask?: string;
    phase?: string;
    contextTokens?: number;
    overThreshold?: boolean;
  },
): Pick<SessionHealth, 'phase' | 'lastHeartbeat' | 'overCeiling'> {
  if (!row.overThreshold) return {};
  const limit = resolveThresholds(boardDir)[row.entry.role] * ROTATE_CEILING_FACTOR;
  const lastHeartbeat = listInflight(boardDir).find(
    (i) => i.taskId === row.inflightTask,
  )?.lastHeartbeat;
  return {
    ...(row.phase ? { phase: row.phase } : {}),
    ...(lastHeartbeat ? { lastHeartbeat } : {}),
    ...((row.contextTokens ?? 0) >= limit ? { overCeiling: true } : {}),
  };
}

/** Largest handoff text `tick` hands back, in characters. */
const HANDOFF_MAX_CHARS = 8000;

/**
 * Ask a session's hooks module to rotate (AISDLC-1150): record the request so `status` can show its age.
 * AISDLC-1464: nothing is typed into a pane or written to a socket here. The dispatch module reads the
 * request from the tick result and delivers `rotate` with `$.session.send`, which the target's module
 * consumes; the module's own threshold check rotates it when no dispatch module runs.
 * @throws the roster refusal when the name is not addressable.
 */
export function requestRotate(deps: HierarchyDeps, name: string): void {
  const { roster } = readRosterChecked(deps.boardDir);
  const check = checkSendTarget(roster.sessions, name);
  if (!check.ok) throw new Error(check.reason);
  // AISDLC-1448: the request carries the RESUME baseline the handoff proof compares against.
  const entry = roster.sessions.find((e) => e.name === name);
  if (entry && entry.role !== 'operator-dispatch') {
    markRotation(entry.role, name, { boardDir: deps.boardDir, now: deps.now });
  } else writeRotateRequest(deps.boardDir, name, deps.now());
}

/**
 * The end of a rotation grace (AISDLC-1448). An unproven handoff is escalated. A proven one only
 * gets a log line (AISDLC-1793); when the session is still over its threshold one grace later
 * (`handoffWasProven`), the escalation says it was not cleared. Returns the decision id, or
 * undefined when none was filed.
 */
export function escalateRotation(
  deps: HierarchyDeps,
  repoRoot: string,
  name: string,
  handoffWasProven = false,
): string | undefined {
  let id: string;
  let line: string;
  if (handoffWasProven) {
    id = escalateUnclearedRotation(repoRoot, name, deps.now());
    line = `handoff written but ${name} was not cleared; escalated ${id}`;
  } else {
    const request = readRotateRequest(deps.boardDir, name);
    const entry = readRosterChecked(deps.boardDir).roster.sessions.find((e) => e.name === name);
    const proof =
      request && entry && entry.role !== 'operator-dispatch'
        ? checkHandoffProof(entry.role, name, request.at, {
            boardDir: deps.boardDir,
            now: deps.now,
          })
        : { proven: false, reason: 'no rotation request is recorded' };
    if (proof.proven) {
      appendRotationLog(
        deps.boardDir,
        deps.now(),
        `handoff written; not restarting ${name} (${proof.reason}); not escalated`,
      );
      return undefined;
    }
    id = escalateUnprovenRotation(repoRoot, name, proof.reason, deps.now());
    line = `handoff unproven; not restarting ${name} (${proof.reason}); escalated ${id}`;
  }
  appendRotationLog(deps.boardDir, deps.now(), line);
  try {
    desktopNotice(deps.run, `${name}: ${line}`);
  } catch {
    /* the notification is best effort; the escalation and the planner report carry it */
  }
  return id;
}

/**
 * The dispatch handoff, regenerated from board and catalog state after this tick's changes
 * (so it is never stale), or undefined when it cannot be written.
 */
export function dispatchHandoff(deps: HierarchyDeps, name: string): string | undefined {
  try {
    const { content } = writeHandoff({
      role: 'operator-dispatch',
      name,
      boardDir: deps.boardDir,
      now: deps.now,
    });
    return content.length > HANDOFF_MAX_CHARS
      ? `${content.slice(0, HANDOFF_MAX_CHARS)}\n[truncated]`
      : content;
  } catch {
    return undefined;
  }
}
