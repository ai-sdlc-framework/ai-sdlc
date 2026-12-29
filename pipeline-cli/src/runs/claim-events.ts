/**
 * What the dispatch board records about a run (RFC-0072, AISDLC-1901): the claim opens it, each
 * path that ends the claim closes it. Nothing here throws into the board.
 *
 * @module runs/claim-events
 */

import { isTraceId, repoIdFor } from '@ai-sdlc/reference/log';

import type { DispatchManifest, DispatchVerdict, WorkerKind } from '../dispatch/types.js';
import { DEFAULT_HARNESS } from '../harness-defaults.js';
import { appendRunEvent, closeRun, findTranscript, lastRunId } from './record.js';

/** Causes are codes; anything else could be free text and stays out of the record. */
const CODE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$/;

/** Write `opened`, and `session` when the claiming shell names its session. */
export function recordClaim(
  manifest: DispatchManifest,
  workerKind: WorkerKind,
  repoRoot: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const runId = manifest.traceId;
  if (!isTraceId(runId)) return;
  try {
    const project = repoRoot ? repoIdFor(repoRoot) : undefined;
    const previousRunId = manifest.previousTraceId ?? lastRunId(manifest.taskId, project);
    appendRunEvent({
      event: 'opened',
      runId,
      ...(project ? { project } : {}),
      taskId: manifest.taskId,
      ...(previousRunId ? { previousRunId } : {}),
      ...(manifest.workerId ? { worker: manifest.workerId } : {}),
      ...(manifest.branch ? { branch: manifest.branch } : {}),
    });
    // A supervisor claims for a `claude -p` child: its own shell's session is not the worker's.
    const sessionId = env.CLAUDE_CODE_SESSION_ID;
    if (sessionId && workerKind !== 'claude-p-shell') {
      const transcript = findTranscript(sessionId, env);
      appendRunEvent({
        event: 'session',
        runId,
        sessionId,
        harness: DEFAULT_HARNESS,
        ...(transcript ? { transcript } : {}),
        reason: 'claim',
      });
    }
  } catch {
    // the record never fails a claim
  }
}

/** The pull request a verdict names, by number or URL. */
function prNumberOf(verdict: DispatchVerdict): number | undefined {
  if (typeof verdict.prNumber === 'number') return verdict.prNumber;
  const fromUrl = /\/pull\/(\d+)/.exec(verdict.prUrl ?? '')?.[1];
  return fromUrl ? Number(fromUrl) : undefined;
}

/** Close the run with a verdict or diagnostic. */
export function recordVerdict(
  manifest: DispatchManifest | undefined,
  verdict: DispatchVerdict,
  reason: 'verdict' | 'diagnostic',
): void {
  const prNumber = prNumberOf(verdict);
  closeRun(manifest?.traceId, {
    outcome: verdict.outcome,
    reason: verdict.cause && CODE.test(verdict.cause) ? verdict.cause : reason,
    ...(prNumber !== undefined ? { prNumber } : {}),
  });
}

/** Close the run of a claim given up without a new verdict. */
export function recordRelease(
  manifest: DispatchManifest | undefined,
  reason: 'released' | 'requeued' | 'parked' | 'finished' | 'reentered',
): void {
  // An `iterate-needed` verdict kept the claim; the release that ends it keeps that outcome.
  const iterate = manifest?.traceId !== undefined && manifest.iterateRunId === manifest.traceId;
  closeRun(manifest?.traceId, { outcome: iterate ? 'iterate-needed' : reason, reason });
}
