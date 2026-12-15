/**
 * Step 9 — Iteration loop (max N developer iterations on review failure).
 *
 * Mirrors `execute-orchestrator.md` Step 9. Wraps Steps 5/5b/6/7/7b/8 and
 * loops until reviewers approve OR the iteration cap is hit. The LLM
 * dispatch (Steps 5b, 7b) goes through the `SubagentSpawner` interface,
 * which lets Tier 2 inject `ShellClaudePSpawner` (subscription) /
 * `ClaudeCodeSDKSpawner` (API key) / `MockSpawner` (tests).
 *
 * If the cap is hit and there are still critical/major findings, returns
 * with `needsHumanAttention: true` — Step 10 will then skip finalisation
 * and Step 11 will open the PR with the `[needs-human-attention]` flag.
 *
 * @module steps/09-iterate
 */

import { buildDeveloperPrompt } from './05-build-dev-prompt.js';
import { parseDeveloperReturnWithRetry } from './06-parse-dev-return.js';
import { buildReviewPrompts } from './07-build-review-prompts.js';
import { aggregateVerdicts, formatFeedback } from './08-aggregate-verdicts.js';
import { mergeAcceptanceCriteriaMet } from './10-finalize.js';
import {
  recordDeveloperResponse,
  loadReviewState,
  recordRoundFromVerdicts,
} from '../incremental-review/review-rounds.js';
import type {
  IterateReviewLoopOptions,
  IterateReviewLoopResult,
  PipelineLogger,
  ReviewerType,
  ReviewerVerdict,
  SpawnOpts,
  SubagentResult,
  SubagentSpawner,
} from '../types.js';
import { DEFAULT_HARNESS } from '../harness-defaults.js';

/** The review-iteration cap; the single definition (AISDLC-982). */
export const DEFAULT_MAX_ITERATIONS = 2;

/**
 * Run the review-iteration loop. The first iteration's developer return
 * + aggregated verdict are passed in by the caller (they've already been
 * computed by Steps 5b → 6 → 7b → 8 to seed the loop).
 *
 * For iteration N>1 the loop:
 *   - Builds a feedback-augmented developer prompt (Step 5)
 *   - Spawns the developer subagent via the spawner (Step 5b — LLM)
 *   - Parses the new developer return (Step 6)
 *   - Builds 3 fresh review prompts (Step 7)
 *   - Spawns 3 reviewer subagents in parallel (Step 7b — LLM)
 *   - Aggregates the new verdict (Step 8)
 *
 * Pure-ish: the only side-effect is the LLM spawn calls, which go through
 * the injected spawner. Without a spawner the loop returns immediately.
 */
export async function iterateReviewLoop(
  opts: IterateReviewLoopOptions,
): Promise<IterateReviewLoopResult> {
  const maxIter = opts.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  let iteration = 1;
  let currentDev = opts.initialDeveloperReturn;
  let currentVerdict = opts.initialVerdict;

  if (opts.onIteration) {
    await opts.onIteration(iteration, currentVerdict);
  }

  while (iteration < maxIter && currentVerdict.decision === 'CHANGES_REQUESTED') {
    if (!opts.spawner) {
      // No spawner — caller is in Tier 1 prose mode; just return the current
      // state and let the slash command body drive the next iteration.
      break;
    }
    iteration++;

    const feedback = formatFeedback(currentVerdict.verdicts);
    const { prompt: devPrompt, model: devModel } = await buildDeveloperPrompt({
      taskId: opts.taskId,
      task: opts.task,
      branch: opts.branch,
      worktreePath: opts.worktreePath,
      reviewerFeedback: feedback,
      iteration,
      sourceKind: opts.sourceKind,
    });

    const devResult = await opts.spawner.spawn({
      type: 'developer',
      prompt: devPrompt,
      cwd: opts.worktreePath,
      ...(devModel ? { model: devModel } : {}),
    });
    // AISDLC-176 — retry once on JSON envelope contract violation. The
    // iteration loop honors the same retry contract as the initial Step
    // 5b/6 dispatch in execute-pipeline; without it a prose-only return
    // on iteration N>1 silently bails out of the loop with the previous
    // verdict (the bug the witnessed AISDLC-70 case exposed at the
    // initial dispatch is just as silent in the iterate path).
    // AISDLC-184 — forward onRetrySuccess to the optional caller-supplied
    // `onDeveloperContractRetry` so iteration-path recoveries land on the
    // same observability bus as the initial-dispatch ones (without it the
    // event undercounts drift on iteration N>1).
    const onRetrySuccess = opts.onDeveloperContractRetry;
    const parsedDev = await parseDeveloperReturnWithRetry({
      initialResult: devResult,
      cwd: opts.worktreePath,
      spawner: opts.spawner,
      ...(onRetrySuccess
        ? {
            onRetrySuccess: ({ initialOutputPreview, retryOutputPreview, durationMs }): void => {
              onRetrySuccess({
                taskId: opts.taskId,
                initialOutputPreview,
                retryOutputPreview,
                durationMs,
                // AISDLC-196 — iteration-loop path. `iteration` is the
                // current loop counter (always >=2 by construction:
                // iteration 1 is the initial dispatch handled in
                // execute-pipeline, which emits `phase: 'initial'`).
                phase: 'iteration',
                iteration,
              });
            },
          }
        : {}),
    });
    if (!parsedDev.ok || !parsedDev.developer) {
      // Treat as developer failure; bail out of the loop with current verdict.
      break;
    }
    currentDev = {
      ...parsedDev.developer,
      acceptanceCriteriaMet: mergeAcceptanceCriteriaMet(
        opts.task,
        currentDev.acceptanceCriteriaMet,
        parsedDev.developer.acceptanceCriteriaMet,
      ),
    };
    // AISDLC-725: the next round's reviewers see the developer's reply to their findings.
    try {
      recordDeveloperResponse(
        opts.worktreePath,
        opts.taskId,
        lastRecordedRound(opts.worktreePath, opts.taskId),
        [currentDev.summary, currentDev.notes].filter(Boolean).join('\n\n'),
      );
    } catch {
      // A missing worktree only costs the reply; the delta round still runs.
    }

    const { prompts, diffUnavailable, roundPlan, screenshotNote } = await buildReviewPrompts({
      taskId: opts.taskId,
      task: opts.task,
      branch: opts.branch,
      worktreePath: opts.worktreePath,
      workDir: opts.workDir,
      iteration,
      ...(opts.runner ? { runner: opts.runner } : {}),
      // The review path gets the untrusted value (undefined when not trusted backlog work).
      sourceKind: 'reviewSourceKind' in opts ? opts.reviewSourceKind : opts.sourceKind,
    });
    // Never spawn reviewers on an empty or partial diff; stop and keep the current verdict.
    if (diffUnavailable) break;

    const newVerdicts: ReviewerVerdict[] = await Promise.all(
      prompts.map((p) =>
        spawnReviewerWithRetry(
          opts.spawner!,
          {
            type: p.reviewer,
            prompt: p.prompt,
            cwd: opts.worktreePath,
            ...(p.model ? { model: p.model } : {}),
          },
          p.reviewer,
        ),
      ),
    );
    currentVerdict = await aggregateVerdicts({
      verdicts: newVerdicts,
      harnessNote: [opts.initialVerdict.harnessNote, screenshotNote]
        .filter((n, i) => i === 0 || (n && !opts.initialVerdict.harnessNote.includes(n)))
        .join('; '),
    });
    // AISDLC-725: record the round whatever the verdict, so the next round can be a delta.
    if (roundPlan) recordRoundFromVerdicts(opts.worktreePath, opts.taskId, roundPlan, newVerdicts);

    if (opts.onIteration) {
      await opts.onIteration(iteration, currentVerdict);
    }
  }

  const needsHumanAttention =
    currentVerdict.decision === 'CHANGES_REQUESTED' && iteration >= maxIter;

  return {
    finalDeveloperReturn: currentDev,
    finalVerdict: currentVerdict,
    iterations: iteration,
    needsHumanAttention,
  };
}

/**
 * Convert a SubagentResult from the spawner into a structured ReviewerVerdict.
 * Handles both the `parsed: { approved, findings, summary }` shape and
 * the JSON-string-in-output fallback.
 *
 * Exported for unit tests.
 */
export function coerceReviewerVerdict(agentId: ReviewerType, r: SubagentResult): ReviewerVerdict {
  let parsed: unknown = r.parsed;
  if (parsed === undefined && typeof r.output === 'string') {
    try {
      parsed = JSON.parse(r.output);
    } catch {
      parsed = null;
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return {
      agentId,
      harness: DEFAULT_HARNESS,
      approved: false,
      findings: [
        {
          severity: 'critical',
          message: `${agentId} returned no parseable verdict (status=${r.status}${
            r.error ? ', error=' + r.error : ''
          })`,
        },
      ],
    };
  }
  const obj = parsed as {
    approved?: unknown;
    findings?: unknown;
    summary?: unknown;
    harness?: unknown;
  };
  return {
    agentId,
    harness: typeof obj.harness === 'string' ? obj.harness : DEFAULT_HARNESS,
    approved: !!obj.approved,
    findings: Array.isArray(obj.findings) ? (obj.findings as ReviewerVerdict['findings']) : [],
    summary: typeof obj.summary === 'string' ? obj.summary : undefined,
  };
}

/**
 * Return true when a verdict looks degenerate: it was produced by the
 * synthetic-critical fallback in `coerceReviewerVerdict` (approved=false,
 * no findings array entries with real content, empty summary).
 *
 * Used by `spawnReviewerWithRetry` to decide whether to retry.
 *
 * Exported for unit tests.
 */
export function isDegenerateVerdict(v: ReviewerVerdict): boolean {
  // Synthetic-critical placeholder produced by coerceReviewerVerdict:
  // approved=false, findings contains the "returned no parseable verdict" sentinel.
  if (
    !v.approved &&
    Array.isArray(v.findings) &&
    v.findings.some((f) => /returned no parseable verdict/i.test(f.message))
  ) {
    return true;
  }
  // Fully empty degenerate: no approval, no findings, no summary.
  if (!v.approved && v.findings.length === 0 && (!v.summary || v.summary === '')) {
    return true;
  }
  return false;
}

/**
 * Spawn a single reviewer subagent and coerce its result into a ReviewerVerdict.
 * When the result is degenerate (unparseable / empty), retries ONCE with the
 * same opts before falling through to the synthetic-critical placeholder.
 *
 * - If the first call's status is `timeout`, skips the retry (a timeout is a
 *   real infrastructure failure, not a parser-recovery opportunity) and
 *   synthesizes a `reviewer-timeout` finding instead of `reviewer-degenerate`.
 * - Emits `[ai-sdlc-progress] reviewer-retry: <agentId> attempt=2` on retry.
 * - Max 1 retry per call (prevents infinite loops).
 *
 * Exported so `runResumeFromDraft` can reuse the same retry logic.
 */
export async function spawnReviewerWithRetry(
  spawner: SubagentSpawner,
  opts: SpawnOpts,
  agentId: ReviewerType,
  logger?: PipelineLogger,
): Promise<ReviewerVerdict> {
  const firstResult = await spawner.spawn(opts);

  // Timeout is a real infrastructure failure — no point retrying.
  if (firstResult.status === 'timeout') {
    return {
      agentId,
      harness: DEFAULT_HARNESS,
      approved: false,
      findings: [
        {
          severity: 'critical',
          message: `${agentId} timed out (status=timeout${
            firstResult.error ? ', error=' + firstResult.error : ''
          })`,
        },
      ],
      summary: 'reviewer-timeout',
    };
  }

  const firstVerdict = coerceReviewerVerdict(agentId, firstResult);
  if (!isDegenerateVerdict(firstVerdict)) {
    return firstVerdict;
  }

  // First attempt was degenerate — retry once.
  if (logger) {
    logger.progress('reviewer-retry', `${agentId} attempt=2`);
  } else {
    console.log(`[ai-sdlc-progress] reviewer-retry: ${agentId} attempt=2`);
  }

  const retryResult = await spawner.spawn(opts);

  // AISDLC-355 MAJOR: propagate timeout on the retry attempt with the same
  // reviewer-timeout summary used for first-attempt timeouts, rather than
  // falling through to coerceReviewerVerdict which would generate a
  // "returned no parseable verdict (status=timeout)" message — inconsistent
  // with the first-attempt path.
  if (retryResult.status === 'timeout') {
    return {
      agentId,
      harness: DEFAULT_HARNESS,
      approved: false,
      findings: [
        {
          severity: 'critical',
          message: `${agentId} timed out on retry (status=timeout${
            retryResult.error ? ', error=' + retryResult.error : ''
          })`,
        },
      ],
      summary: 'reviewer-timeout',
    };
  }

  return coerceReviewerVerdict(agentId, retryResult);
}

/** The newest recorded review round number (the round whose findings the developer just answered). */
function lastRecordedRound(worktreePath: string, taskId: string): number {
  try {
    return loadReviewState(taskId, worktreePath).rounds.at(-1)?.round ?? 1;
  } catch {
    return 1;
  }
}

/** Workflow registry metadata (RFC-0056). */
export const ITERATE_STEP: import('./step-meta.js').StepMeta = {
  id: 'iterate-review',
  inputs: 'local:verdict',
  outputs: 'local:developer-prompt',
};
