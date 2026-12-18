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
  escalateUnprovenRotation,
  markRotation,
  readRotateRequest,
} from '../hierarchy/index.js';
import { executorLooksBusy } from '../hierarchy/idle-executor.js';
import { listInflight } from '../hierarchy/inflight.js';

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

/** File the one escalation for an unproven rotation, log it and raise a desktop notification (AISDLC-1448). */
export function escalateRotation(deps: HierarchyDeps, repoRoot: string, name: string): string {
  const request = readRotateRequest(deps.boardDir, name);
  const entry = readRosterChecked(deps.boardDir).roster.sessions.find((e) => e.name === name);
  const reason =
    request && entry && entry.role !== 'operator-dispatch'
      ? checkHandoffProof(entry.role, name, request.at, { boardDir: deps.boardDir, now: deps.now })
          .reason
      : 'no rotation request is recorded';
  const id = escalateUnprovenRotation(repoRoot, name, reason, deps.now());
  const line = `handoff unproven; not restarting ${name} (${reason}); escalated ${id}`;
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
