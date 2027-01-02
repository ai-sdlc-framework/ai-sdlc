/**
 * Executor completion: turn the result of one `/ai-sdlc execute` run into a
 * verdict on the board.
 *
 * The verdict carries the pipeline outcome, the pull request number, the
 * follow-up task ids the executor filed and the decision ids it raised. The
 * verdict lands in `done/` (success, iterate-needed) or `failed/` (every other
 * outcome), through the same writer the other board commands use. The task
 * leaves `inflight/` for every outcome except iterate-needed, where the
 * manifest stays so the worker keeps the slot across the iteration.
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import {
  collectVerdicts,
  loadEligibilityContext,
  unmetPrerequisites,
  patchDoneVerdict,
  readInflightManifest,
  releaseInflight,
  TASK_ID_RE,
  updateQueuedManifest,
  writeVerdict,
} from './board.js';
import { writeEscalationFile } from '../hierarchy/escalation-file.js';
import { assertClaimOwner } from '../hierarchy/caller-identity.js';
import { snapshotFailedManifest } from './requeue.js';
import { snapshotDoneManifest } from './resume.js';
import {
  parkWaitingForMain,
  readRedMain,
  redMainNotes,
  removeRedMain,
  WAITING_FOR_MAIN_CAUSE,
} from './red-main.js';
import type { DispatchVerdict, VerdictOutcome } from './types.js';
import { isValidCause, isValidDecisionId, MAX_DECISION_IDS, oneLine } from './verdict-fields.js';
import { now as clockNow } from '../clock.js';

const OUTCOMES: readonly VerdictOutcome[] = [
  'success',
  'iterate-needed',
  'iteration-exhausted',
  'failed',
  'quota-exhausted',
  'blocked',
];

/** What an executor reports when it finishes a task. */
export interface CompleteOptions {
  taskId: string;
  outcome: string;
  /** Pull request number, when the pipeline opened one. */
  prNumber?: number;
  prUrl?: string;
  /** Follow-up task ids filed while working the task. */
  followUpIds?: readonly string[];
  /** Decision ids raised while working the task. */
  decisionIds?: readonly string[];
  notes?: string;
  cause?: string;
  /**
   * ISO-8601 reset time of a usage-limit stop (AISDLC-1515). With outcome `quota-exhausted` the
   * task is not failed: its partial work is committed to the task branch and the manifest returns
   * to `queue/` with `noClaimBefore` set to this time, so the next claim after the reset resumes it.
   */
  resumeAfter?: string;
  /** Commits uncommitted work in a worktree; returns a one-line result. Test seam (default: git). */
  commitWip?: (worktree: string, message: string) => string;
  /** Executor name; must equal the name recorded at claim time. */
  workerId: string;
  now?: () => Date;
}

/**
 * Cause of a stop whose dependency preflight refused (AISDLC-1450). The task is not at fault:
 * `complete` returns it to `queue/` and writes one escalation file instead of a failure verdict.
 */
export const DEPENDENCY_BLOCKED_CAUSE = 'dependency-blocked';

/**
 * Blocker ids named by a dependency preflight refusal (`N dependency(ies) not yet Done: A, B`).
 * Only well-formed task ids are kept; an empty list means the refusal named none.
 */
export function refusalBlockerIds(notes: string | undefined): string[] {
  const m = /not yet Done: ([^;\n"]+)/.exec(notes ?? '');
  if (!m) return [];
  return m[1]
    .split(',')
    .map((id) => id.trim().toUpperCase())
    .filter((id) => TASK_ID_RE.test(id));
}

/** Cause recorded on a `quota-exhausted` verdict that names no reset time (AISDLC-1515). */
export const QUOTA_EXHAUSTED_CAUSE = 'quota-exhausted';

/**
 * Commit everything uncommitted in `worktree` to its branch as a WIP commit (never pushed).
 * Best effort: a missing worktree or nothing to commit is reported, not thrown.
 */
export function commitWipInWorktree(worktree: string, message: string): string {
  if (!existsSync(worktree)) return `worktree ${worktree} not found; nothing committed`;
  try {
    const run = (args: string[]) =>
      execFileSync('git', args, { cwd: worktree, encoding: 'utf-8', stdio: 'pipe' });
    if (run(['status', '--porcelain']).trim() === '') return 'no uncommitted work to commit';
    run(['add', '-A']);
    // A WIP commit on a task branch that is never pushed as it is; hooks guard pushes.
    run(['commit', '--no-verify', '-m', message]);
    return `committed WIP at ${run(['rev-parse', '--short', 'HEAD']).trim()}`;
  } catch (err) {
    return `WIP commit failed: ${oneLine(err instanceof Error ? err.message : String(err), 200)}`;
  }
}

/** Result of a completion: where the verdict landed. */
export interface CompleteResult {
  /** The verdict file, or the escalation file when the task went back to `queue/`. */
  verdictPath: string;
  state: 'done' | 'failed' | 'queue';
  verdict: DispatchVerdict;
}

/** Split a comma- or space-separated list flag into trimmed, non-empty items. */
export function splitIdList(raw: string | undefined): string[] {
  if (raw === undefined) return [];
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Split a comma-separated list, keeping spaces, ampersands and parentheses
 * inside each item (check names such as `Build & Test (Node 22)`; AISDLC-868).
 */
export function splitCommaList(raw: string | undefined): string[] {
  if (raw === undefined) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Check that `worker` is the name the claim of `taskId` recorded, and return it.
 *
 * Shared by `complete` and `write-verdict` so both refuse the same way. This
 * guards against writing a verdict for the wrong task by mistake; it is not
 * authentication, because the recorded name is readable from the inflight
 * manifest and anyone who reads it can supply it. The recorded name is never
 * overwritten.
 * @throws when the task is not inflight, the claim recorded no worker (its
 *   holder cannot be verified), or `worker` differs from the recorded name.
 */
export function assertClaimHolder(boardDir: string, taskId: string, worker: string): string {
  return assertClaimOwner(taskId, readInflightManifest(boardDir, taskId), worker);
}

/**
 * Write the verdict for a task this executor holds.
 * @throws when the task id or outcome is invalid, a follow-up id is not a
 *   sub-id of the task, a decision id or the cause is malformed, the task is not inflight (nothing to complete), or the
 *   supplied worker name differs from the one recorded at claim time.
 */
export function completeTask(boardDir: string, opts: CompleteOptions): CompleteResult {
  if (!TASK_ID_RE.test(opts.taskId)) {
    throw new Error(`'${opts.taskId}' is not a valid task id`);
  }
  if (!OUTCOMES.includes(opts.outcome as VerdictOutcome)) {
    throw new Error(`outcome must be one of ${OUTCOMES.join(', ')} (got '${opts.outcome}')`);
  }
  if (opts.prNumber !== undefined && (!Number.isSafeInteger(opts.prNumber) || opts.prNumber < 1)) {
    throw new Error('the pull request number must be a positive integer');
  }
  const followUpIds = [...(opts.followUpIds ?? [])];
  for (const id of followUpIds) {
    if (!TASK_ID_RE.test(id) || !id.startsWith(`${opts.taskId}.`)) {
      throw new Error(`follow-up '${id}' is not a sub-id of ${opts.taskId}`);
    }
  }
  // Both reach the dispatch session's model and command lines, so they are
  // checked here, before anything is read or written.
  const decisionIds = [...(opts.decisionIds ?? [])];
  if (decisionIds.length > MAX_DECISION_IDS) {
    throw new Error(`a verdict may name at most ${MAX_DECISION_IDS} decisions`);
  }
  for (const id of decisionIds) {
    if (!isValidDecisionId(id)) {
      throw new Error(
        `'${oneLine(String(id), 40)}' is not a valid decision id (expected DEC-0000)`,
      );
    }
  }
  if (opts.cause !== undefined && !isValidCause(opts.cause)) {
    throw new Error(
      `'${oneLine(String(opts.cause), 40)}' is not a valid cause (lower-case words joined by hyphens, at most 64 characters)`,
    );
  }
  let resumeAfterMs: number | undefined;
  if (opts.resumeAfter !== undefined) {
    resumeAfterMs = Date.parse(opts.resumeAfter);
    if (Number.isNaN(resumeAfterMs) || opts.outcome !== 'quota-exhausted') {
      throw new Error(
        'resumeAfter must be an ISO-8601 time and is only valid with outcome quota-exhausted',
      );
    }
  }
  const inflight = readInflightManifest(boardDir, opts.taskId);
  if (!inflight) {
    // A verdict already on the board (written by the host at phase done, AISDLC-1230) makes
    // `complete` a confirmation: the same outcome is a no-op, a different one is refused.
    const existing = collectVerdicts(boardDir)
      .filter((v) => v.taskId === opts.taskId)
      .pop();
    if (existing) {
      if (existing.outcome !== opts.outcome) {
        throw new Error(
          `${opts.taskId} already has a '${existing.outcome}' verdict; refusing to record '${opts.outcome}'`,
        );
      }
      const state =
        existing.outcome === 'success' || existing.outcome === 'iterate-needed' ? 'done' : 'failed';
      const file = path.join(
        boardDir,
        state,
        `${opts.taskId}.${existing.cause === 'idle-with-claim' ? 'diagnostic' : 'verdict'}.json`,
      );
      return { verdictPath: file, state, verdict: existing };
    }
    throw new Error(`${opts.taskId} is not inflight; there is nothing to complete`);
  }
  // Claim ownership is the shared check (caller-identity.ts); the recorded name is never overwritten.
  const workerId = assertClaimOwner(opts.taskId, inflight, opts.workerId);
  const now = opts.now ?? (() => new Date());
  const verdict: DispatchVerdict = {
    schemaVersion: 'v1',
    taskId: opts.taskId,
    outcome: opts.outcome as VerdictOutcome,
    completedAt: now().toISOString(),
    workerId,
    workerKind: 'in-session-agent',
  };
  if (opts.prNumber !== undefined) verdict.prNumber = opts.prNumber;
  if (opts.prUrl) verdict.prUrl = opts.prUrl;
  if (followUpIds.length > 0) verdict.followUpIds = followUpIds;
  if (decisionIds.length > 0) verdict.decisionIds = decisionIds;
  if (opts.notes) verdict.notes = opts.notes;
  if (opts.cause) verdict.cause = opts.cause;
  // AISDLC-1515: a quota stop with no reset time is requeueable by the playbook, which keys on cause.
  else if (opts.outcome === 'quota-exhausted') verdict.cause = QUOTA_EXHAUSTED_CAUSE;
  if (resumeAfterMs !== undefined) {
    // A limit stop that names its reset is a timed wait, not a failure: keep the work on the
    // branch, hold the manifest in the queue until the reset, and tell the planner once.
    const resumeAfter = new Date(resumeAfterMs).toISOString();
    const commit = (opts.commitWip ?? commitWipInWorktree)(
      inflight.worktree,
      `wip: usage limit reached, resumes after ${resumeAfter} (${opts.taskId})`,
    );
    const { file } = writeEscalationFile({
      boardDir,
      taskId: opts.taskId,
      message: `${opts.taskId}: usage limit reached; waiting until ${resumeAfter}, then resumes from branch ${inflight.branch}. ${commit}`,
      now: now(),
      run: () => ({ status: 0, stdout: '', stderr: '' }),
    });
    releaseInflight(boardDir, opts.taskId);
    updateQueuedManifest(boardDir, opts.taskId, { noClaimBefore: resumeAfter });
    return { verdictPath: file, state: 'queue', verdict };
  }
  // AISDLC-1751: the verify gate found the failure on main. Park the task; no escalation.
  const red = readRedMain(boardDir, opts.taskId);
  if (red && opts.outcome !== 'success' && opts.outcome !== 'iterate-needed') {
    verdict.outcome = 'blocked';
    verdict.cause = WAITING_FOR_MAIN_CAUSE;
    verdict.notes = redMainNotes(red);
    delete verdict.decisionIds;
    const file = writeVerdict(boardDir, verdict);
    parkWaitingForMain(boardDir, inflight, workerId, now());
    return { verdictPath: file, state: 'failed', verdict };
  }
  if (opts.cause === WAITING_FOR_MAIN_CAUSE) {
    throw new Error(`${opts.taskId}: no red-main record; the cause '${opts.cause}' is not yours`);
  }
  if (red) removeRedMain(boardDir, opts.taskId);
  const state = opts.outcome === 'success' || opts.outcome === 'iterate-needed' ? 'done' : 'failed';
  const blockerIds =
    state === 'failed' && opts.cause === DEPENDENCY_BLOCKED_CAUSE
      ? refusalBlockerIds(opts.notes)
      : [];
  if (blockerIds.length > 0) {
    // AISDLC-1450: a dependency still open after the origin/main read is a real block. The planner
    // hears of it once (the AISDLC-1382 writer and window); the task waits in the queue for it.
    // The blockers join the manifest's `after`, so the board holds the claim until they land
    // instead of handing the task straight back. A refusal naming no blocker (only a dangling
    // reference) falls through to the failure verdict below: nothing on the board can clear it.
    const reason = oneLine(opts.notes ?? 'dependency preflight refused', 2000);
    const { file } = writeEscalationFile({
      boardDir,
      taskId: opts.taskId,
      message: `${opts.taskId}: dependency preflight refused; returned to the queue. ${reason}`,
      now: now(),
      run: () => ({ status: 0, stdout: '', stderr: '' }),
    });
    releaseInflight(boardDir, opts.taskId);
    // Only those the board does not already hold it on are stored (a checkout behind
    // origin/main): a stored id stays after the dependency is removed from the file.
    const held = unmetPrerequisites(inflight, loadEligibilityContext(boardDir)).ids;
    const unseen = blockerIds.filter((id) => !held.includes(id));
    const after = [...new Set([...(inflight.after ?? []), ...unseen])];
    updateQueuedManifest(boardDir, opts.taskId, { after });
    return { verdictPath: file, state: 'queue', verdict };
  }
  // The verdict removes the inflight manifest on a failure; keep a copy so the
  // task can be queued again by id.
  if (state === 'failed') snapshotFailedManifest(boardDir, inflight);
  const verdictPath = writeVerdict(boardDir, verdict);
  // A finished task may be sent back for another round, which needs its manifest;
  // written after the verdict, so a snapshot never exists for a task with no verdict.
  if (state !== 'failed' && opts.outcome === 'success') snapshotDoneManifest(boardDir, inflight);
  return { verdictPath, state, verdict };
}

/**
 * A merged PR completes its task (AISDLC-1030). When the task is inflight and its
 * last verdict is `iterate-needed`, nothing is left to iterate: complete it as
 * `success` with the inflight worker and the PR, and stamp `landed`. A task with any
 * other state is left alone. Returns true when it completed the task.
 */
export function completeLandedIterateNeeded(
  boardDir: string,
  taskId: string,
  prNumber: number,
  now: () => Date = clockNow,
): boolean {
  if (!TASK_ID_RE.test(taskId)) return false;
  const inflight = readInflightManifest(boardDir, taskId);
  if (!inflight?.workerId) return false;
  const last = collectVerdicts(boardDir, { includeFailed: false }).find((v) => v.taskId === taskId);
  if (last?.outcome !== 'iterate-needed') return false;
  // Only the PR the verdict names completes the task; a different PR whose title
  // merely mentions the id must not.
  if (last.prNumber !== prNumber) return false;
  completeTask(boardDir, {
    taskId,
    outcome: 'success',
    prNumber,
    workerId: inflight.workerId,
    notes: `auto-completed: PR #${prNumber} merged while the last verdict was iterate-needed`,
    now,
  });
  patchDoneVerdict(boardDir, taskId, { landed: now().toISOString() });
  return true;
}
