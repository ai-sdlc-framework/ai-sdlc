/**
 * Tier 2 composite entry point — `executePipeline()`.
 *
 * RFC-0012 §7.1. Drives Steps 0-13 in order using the injected
 * `SubagentSpawner` for the LLM dispatch boundaries (Step 5b, Step 7b).
 *
 * Tier 1 (slash command body) does NOT call this function — it interleaves
 * CLI subcommands with main-session Agent tool calls. This composite is for
 * unattended programmatic use: CLI invocation, GitHub Actions, webhooks,
 * cron, and the existing `pnpm watch` flow once Phase 5 (AISDLC-100.5)
 * migrates `dogfood/src/watch.ts` to call it.
 *
 * @module execute-pipeline
 */

import { recordRoundFromVerdicts } from './incremental-review/review-rounds.js';
import {
  aggregateVerdicts,
  beginTask,
  buildDeveloperPrompt,
  buildReviewPrompts,
  cleanupTask,
  computeBranchName,
  coerceReviewerVerdict,
  finalizeTask,
  mergeAcceptanceCriteriaMet,
  claimedGreenButRed,
  formatVerifyFeedback,
  iterateReviewLoop,
  recordDeveloperHonestyEvent,
  applyVerifyRun,
  runVerifyCommands,
  writeVerifyRunState,
  parseDeveloperReturnWithRetry,
  pushAndPr,
  setupWorktree,
  siblingPrs,
  sweepMergedWorktrees,
  validateTask,
} from './steps/index.js';
import { existsSync, unlinkSync } from 'node:fs';
import { defaultRunner } from './runtime/exec.js';
import { armViaGate } from './governance/arm-via-gate.js';
import { readInflightManifest, TASK_ID_RE } from './dispatch/board.js';
import { authoriseResume, formatResumeFeedback } from './dispatch/resume.js';
import { join } from 'node:path';
import {
  clearUntrustedMarker,
  withUntrustedEnv,
  writeUntrustedMarker,
} from './runtime/untrusted-env.js';
import {
  assertNoDependencyChange,
  assertWorktreeGitdir,
  withGitdirCheck,
  hardenGitRunner,
} from './runtime/untrusted-container.js';
import { defaultRunner as defaultGitRunner } from './runtime/exec.js';
import { buildJudgmentContext, getMergeBaseDiff } from './judgment/index.js';
import { routingArtifactsDir, routingRecordable } from './routing/artifacts-dir.js';
import { recordReviewerSetOutcome } from './steps/reviewer-set-comparison.js';
import {
  DEFAULT_LOGGER,
  type AggregatedVerdict,
  type DeveloperReturn,
  type PipelineOptions,
  type PipelineOutcome,
  type PipelineResult,
  type ReviewerVerdict,
  type TaskSpec,
} from './types.js';

/** The dispatch board of the checkout the pipeline runs from. */
function dispatchBoardDir(workDir: string): string {
  return process.env.AI_SDLC_DISPATCH_BOARD_DIR ?? join(workDir, '.ai-sdlc', 'dispatch');
}

export async function executePipeline(opts: PipelineOptions): Promise<PipelineResult> {
  const logger = opts.logger ?? DEFAULT_LOGGER;
  if (!opts.spawner) {
    throw new Error(
      'executePipeline requires opts.spawner — pick ShellClaudePSpawner (subscription), ' +
        'ClaudeCodeSDKSpawner (API key), or MockSpawner (tests). ' +
        'See RFC-0012 §8.',
    );
  }

  // Step 0
  logger.progress('00-sweep', 'sweeping merged worktrees');
  const sweep = await sweepMergedWorktrees({ workDir: opts.workDir, runner: opts.runner });
  if (sweep.swept.length > 0) {
    logger.info(`[ai-sdlc-progress] 00-sweep: removed ${sweep.swept.length} merged worktree(s)`);
  }

  // AISDLC-393 — resolve the source kind once so downstream steps can branch
  // consistently. Defaults to 'backlog' when not provided so legacy callers
  // (and the orchestrator path) keep their existing behaviour.
  const sourceKind: 'backlog' | 'gh-issue' = opts.sourceKind ?? 'backlog';
  // AISDLC-720: agents working on a gh-issue run with the untrusted-run signal in
  // their process env, so the governance hook blocks .ai-sdlc/** and workflows.
  // AISDLC-730: an inline taskSpec with no sourceKind also came from outside the backlog.
  const untrustedReason =
    sourceKind === 'gh-issue'
      ? 'gh-issue source'
      : opts.taskSpec && opts.sourceKind === undefined
        ? 'inline taskSpec source'
        : null;
  // AISDLC-1278: the agent can rewrite the worktree `.git` file from inside the container, so
  // the gitdir is re-checked after every untrusted spawn returns, before any host git call.
  // `hostRunner` carries the git hardening for every host git call from Step 6 on.
  let untrustedWorktree: string | null = null;
  const spawner = untrustedReason
    ? withGitdirCheck(
        withUntrustedEnv(opts.spawner, untrustedReason),
        () => untrustedWorktree,
        opts.workDir,
      )
    : opts.spawner;
  const hostRunner = untrustedReason
    ? hardenGitRunner(opts.runner ?? defaultGitRunner)
    : opts.runner;
  // Review depth may only be relaxed for work the caller says is trusted backlog work.
  // An inline taskSpec with no sourceKind came from outside the backlog: untrusted.
  const reviewSourceKind: 'backlog' | 'gh-issue' | undefined =
    opts.taskSpec && opts.sourceKind === undefined ? undefined : sourceKind;
  // RFC-0049 advisory judgments: with no judgment config the context has no
  // provider and every check below is a no-op.
  const judgmentCtx =
    opts.judgment ??
    buildJudgmentContext({
      workDir: opts.workDir,
      taskId: opts.taskId,
      sourceKind,
    });

  // AISDLC-738 — a finished task sent back for another round carries its
  // feedback on the claimed board manifest; an explicit option wins. A block on
  // the manifest only starts resume mode when the dispatch session left it and,
  // when this session can be identified, it is the one that claimed the task.
  let resume: { feedback: string; prNumber?: number; branchGuessed?: boolean } | undefined =
    opts.resume;
  if (!resume) {
    const authority = authoriseResume(
      dispatchBoardDir(opts.workDir),
      opts.taskId,
      opts.resumeIdentity,
    );
    if (authority && !authority.ok) {
      return abort(opts, '', '', null, authority.reason);
    }
    if (authority) {
      resume = {
        feedback: formatResumeFeedback(authority.feedback),
        ...(authority.feedback.prNumber !== undefined
          ? { prNumber: authority.feedback.prNumber }
          : {}),
        ...(authority.feedback.branchGuessed ? { branchGuessed: true } : {}),
      };
    }
  }

  // Step 1 — Validate task.
  //
  // AISDLC-393 — when `opts.taskSpec` is provided, use it directly and skip
  // `findTaskFile`. This is the gh-issue path: the spec was synthesized from
  // the issue body by `fetchGhIssueAsTaskSpec()` in the dogfood layer; no
  // backlog file exists on disk. We still run the same shape-validation
  // checks the file-loaded path applies (at least one AC, title non-empty)
  // so the dispatch refuses garbage input regardless of source.
  //
  // AISDLC-373 — when no taskSpec is provided, thread the optional
  // task-file path override through Step 1 so the single-PR
  // `--task-from-file` operator flow can resolve a task file living inside
  // `.worktrees/<id>/backlog/tasks/` (invisible to the default
  // `findTaskFile()` scan rooted at `<workDir>/backlog/tasks/`).
  let task: TaskSpec;
  if (opts.taskSpec) {
    logger.progress('01-validate', `validating inline ${opts.taskId} (${sourceKind})`);
    const reason = validateInlineTaskSpec(opts.taskSpec);
    if (reason) {
      return abort(opts, '', '', null, reason);
    }
    task = opts.taskSpec;
  } else {
    logger.progress('01-validate', `validating ${opts.taskId}`);
    const validation = await validateTask({
      taskId: opts.taskId,
      workDir: opts.workDir,
      ...(resume ? { resume: true } : {}),
      ...(opts.taskFilePathOverride !== undefined
        ? { taskFilePathOverride: opts.taskFilePathOverride }
        : {}),
    });
    if (!validation.ok || !validation.task) {
      return abort(opts, '', '', null, validation.reason ?? 'validation failed');
    }
    task = validation.task;
  }

  // Step 2
  logger.progress('02-compute-branch', 'computing branch name');
  // AISDLC-1054: a manifest with fixesPr runs on that PR's head branch and opens no new PR.
  const claimed =
    resume || opts.taskSpec || !TASK_ID_RE.test(opts.taskId)
      ? undefined
      : readInflightManifest(dispatchBoardDir(opts.workDir), opts.taskId);
  const fixesPr = claimed?.fixesPr;
  const branch = await computeBranchName({
    taskId: opts.taskId,
    task,
    workDir: opts.workDir,
    runner: opts.runner,
    ...(fixesPr !== undefined ? { fixesPr } : {}),
    ...(fixesPr !== undefined && claimed?.prHeadRef ? { prHeadRef: claimed.prHeadRef } : {}),
  });
  untrustedWorktree = branch.worktreePath;

  // AISDLC-200 — Wrap Steps 3-13 (NOT just 5-13) in a try/finally so that
  // any throw from Step 4 (status flip + sentinel write) AFTER Step 3
  // succeeded triggers Step 13 sentinel cleanup + best-effort worktree
  // removal. Previously the cleanup boundary started AFTER Step 4, so a
  // Step 4 throw orphaned the worktree + propagated as an exception
  // (rather than a structured `PipelineResult`), and the CLI wrapper
  // never reached its `ROLLBACK_OUTCOMES` membership check.
  //
  // Tracking flag: only attempt worktree removal when Step 3 actually
  // created it. Without this, a Step 3 throw would re-enter the runner
  // for a `git worktree remove` against a path that doesn't exist.
  let outcome: PipelineResult['outcome'] = 'aborted';
  let prUrl: string | null = null;
  let siblingPrUrls: string[] = [];
  let iterationsTotal = 0;
  let finalAggregated: AggregatedVerdict | null = null;
  let aborted: string | null = null;
  let cause: PipelineResult['cause'];
  let unresolvedCriteria: number[] = [];
  let worktreeCreated = false;
  // AISDLC-200 — `setupCompleted` flips true once Steps 3-4 BOTH succeed.
  // The best-effort worktree removal in the `finally` only fires when this
  // flag is FALSE — i.e. the gap this fix targets (Step 4 throws after
  // Step 3 succeeded). For post-setup failures (dev-failed, push-failed,
  // etc.) the worktree stays on disk so the wrapper's `rollbackDispatch()`
  // can still inspect the branch for commits beyond origin/main and
  // quarantine them before tearing down. Without this guard, the finally
  // would wipe the branch ref out from under rollback's quarantine probe
  // and any developer commits would be silently lost.
  let setupCompleted = false;
  const cleanupWarnings: string[] = [];
  // AISDLC-393 (round 2, AC-2 fix) — captured Step 4 synthetic-file path so
  // the `finally` block can pass it to `cleanupTask`. Undefined for the
  // backlog path AND for gh-issue dispatches that don't declare
  // `permittedExternalPaths` (no synthetic file is ever materialised in
  // those cases).
  let syntheticTaskFile: string | undefined;
  // AISDLC-730: set once an untrusted marker may exist, so `finally` removes it.
  let untrustedMarkerWritten = false;
  let untrustedBaseSha = '';

  try {
    // Step 3
    logger.progress('03-setup-worktree', `creating worktree at ${branch.worktreePath}`);
    const setup = await setupWorktree({
      ...(opts.taskFilePathOverride !== undefined
        ? { taskFilePathOverride: opts.taskFilePathOverride }
        : {}),
      taskId: opts.taskId,
      branch: branch.branch,
      worktreePath: branch.worktreePath,
      workDir: opts.workDir,
      runner: opts.runner,
      ...(resume || fixesPr !== undefined ? { resume: true } : {}),
      ...(resume?.branchGuessed ? { branchGuessed: true } : {}),
      ...(resume && opts.resumeLeasePolicy
        ? { ownWorktreeCheck: opts.resumeLeasePolicy.ownWorktree }
        : {}),
      // AISDLC-224 — propagate autonomousMode so Step 3 can self-heal
      // stale branches in the orchestrator path (default false → manual path
      // unchanged).
      autonomousMode: opts.autonomousMode,
      // AISDLC-241 — thread the mutex options through so the orchestrator's
      // `buildDefaultDispatch` can activate the in-process (and optionally
      // cross-process file-based) lock across concurrent ticks. When undefined
      // (manual `/ai-sdlc execute` path), `setupWorktree` falls through to
      // `withWorktreeMutex`'s no-op default (no lock applied — backward-compatible).
      mutexOpts: opts.mutexOpts,
      // AISDLC-224 — forward the auto-cleanup event to the orchestrator's
      // events bus when supplied. setupWorktree synthesizes a `ts` field;
      // the loop-side handler stamps `runId`/`tick` before writing.
      // Without this thread, the event is silently dropped on every real
      // orchestrator run (code-reviewer #377 finding 2).
      emitEvent: opts.onWorktreeAutoCleaned
        ? (event) => {
            if (event.type === 'WorktreeAutoCleaned') {
              // OrchestratorEvent is a flat interface (not a discriminated
              // union), so the discriminant check above doesn't narrow
              // field types. Cast to access the WorktreeAutoCleaned-specific
              // fields. The runtime check on `event.type` ensures these
              // fields are actually present.
              const e = event as unknown as {
                taskId: string;
                branch: string;
                reason: string;
                hadOpenPR: boolean;
                hadUncommittedChanges: boolean;
              };
              opts.onWorktreeAutoCleaned!({
                type: 'WorktreeAutoCleaned',
                taskId: e.taskId,
                branch: e.branch,
                reason: e.reason,
                hadOpenPR: e.hadOpenPR,
                hadUncommittedChanges: e.hadUncommittedChanges,
              });
            }
          }
        : undefined,
    });
    worktreeCreated = true;

    // AISDLC-730: persist the untrusted marker outside the agent's environment so a
    // child agent that clears its env is still untrusted (hook re-derives it). A
    // TRUSTED run first clears any stale marker left in this reused worktree, so a
    // previous untrusted run can never lock a trusted session out.
    if (untrustedReason) {
      // AISDLC-1275 - record the base before the developer runs; agent-writable git state
      // (remotes, refs, branches) can never move it.
      const head = await (opts.runner ?? defaultRunner)('git', ['rev-parse', 'HEAD'], {
        cwd: branch.worktreePath,
        allowFailure: true,
      });
      untrustedBaseSha = head.code === 0 ? head.stdout.trim() : '';
      untrustedMarkerWritten = true;
      const marker = writeUntrustedMarker(branch.worktreePath, untrustedReason);
      if (!marker) {
        logger.warn(
          `[ai-sdlc] untrusted-marker: no git dir at ${branch.worktreePath}; env signal only`,
        );
      }
    } else if (clearUntrustedMarker(branch.worktreePath)) {
      logger.warn(
        `[ai-sdlc] untrusted-marker: cleared a stale marker in ${branch.worktreePath} before this trusted run`,
      );
    }

    // Step 4 — AISDLC-199: beginTask now patches the worktree-local copy of
    // the task file (the fresh Step 3 checkout from origin/main) rather than
    // the operator's parent checkout. `workDir` is still passed as a fallback
    // for the standalone CLI invocation path; in the umbrella `executePipeline()`
    // flow the worktree always wins. This keeps the parent's working tree
    // clean per the orchestrator-repo-layout contract — see
    // `pipeline-cli/src/steps/04-flip-status.ts` for the full rationale and
    // the regression test in `execute-pipeline.test.ts` ('Step 4 lifecycle
    // edits land on worktree, not parent') for the proof.
    logger.progress('04-flip-status', 'flipping status to In Progress + writing sentinel');
    const beginResult = await beginTask({
      ...(opts.taskFilePathOverride !== undefined
        ? { taskFilePathOverride: opts.taskFilePathOverride }
        : {}),
      taskId: opts.taskId,
      worktreePath: branch.worktreePath,
      workDir: opts.workDir,
      // AISDLC-393 — `'gh-issue'` skips the frontmatter patch (no file on disk)
      // but still writes the per-worktree sentinel the PreToolUse hook needs.
      sourceKind,
      ...(resume ? { resume: true } : {}),
      // AISDLC-393 (round 2, AC-2 fix) — pass the inline spec so Step 4 can
      // materialise the synthetic task file the PreToolUse hook reads to
      // resolve `permittedExternalPaths`. Without this the hook returns
      // `[]` on gh-issue dispatches and DENIES every external-path write
      // even when the issue's `permitted-external-paths` label declares
      // a valid allowlist. See `BeginTaskOptions.taskSpec` doc-comment.
      ...(opts.taskSpec ? { taskSpec: opts.taskSpec } : {}),
    });
    syntheticTaskFile = beginResult.syntheticTaskFile;
    setupCompleted = true;

    // Step 5 — build developer prompt
    logger.progress('05-build-dev-prompt', `iteration 1`);
    const { prompt: devPrompt, model: devModel } = await buildDeveloperPrompt({
      taskId: opts.taskId,
      task,
      branch: branch.branch,
      worktreePath: branch.worktreePath,
      iteration: 1,
      sourceKind: opts.sourceKind,
      ...(resume ? { resumeFeedback: resume.feedback } : {}),
      ...(resume?.prNumber !== undefined ? { resumePrNumber: resume.prNumber } : {}),
    });

    // Step 5b — spawn developer (LLM)
    const devSpawn = await spawner.spawn({
      type: 'developer',
      prompt: devPrompt,
      cwd: branch.worktreePath,
      ...(devModel ? { model: devModel } : {}),
    });

    // Step 6 — parse developer return (AISDLC-176: retry once on JSON
    // contract violation before failing the dispatch).
    const parsedDev = await parseDeveloperReturnWithRetry({
      acCoverage: {
        ctx: judgmentCtx,
        acceptanceCriteria: task.acceptanceCriteria,
        getDiff: () =>
          getMergeBaseDiff({
            workDir: opts.workDir,
            worktreePath: branch.worktreePath,
            runner: hostRunner,
          }),
      },
      initialResult: devSpawn,
      cwd: branch.worktreePath,
      spawner: spawner,
      onRetrySuccess: ({ initialOutputPreview, retryOutputPreview, durationMs }): void => {
        logger.warn(
          `[ai-sdlc] developer subagent re-emitted JSON envelope on retry ` +
            `(durationMs=${durationMs}, initial output preview: ` +
            `${JSON.stringify(initialOutputPreview.slice(0, 200))})`,
        );
        logger.progress(
          'developer-contract-retry',
          `task=${opts.taskId} recovered after one prose-then-JSON retry`,
        );
        // Forward to the orchestrator events bus when wired (Phase 4
        // events.jsonl). Tier 1 / standalone Tier 2 callers leave this
        // unset and the retry just shows up in the logger output above.
        opts.onDeveloperContractRetry?.({
          taskId: opts.taskId,
          initialOutputPreview,
          retryOutputPreview,
          durationMs,
          // AISDLC-196 — initial-dispatch (Step 5b/6) path. The
          // iteration loop's wire-up emits `phase: 'iteration'` with
          // the actual iteration number so operators can split the
          // recovery-frequency story by code path.
          phase: 'initial',
        });
      },
    });
    if (!parsedDev.ok || !parsedDev.developer) {
      aborted = parsedDev.reason ?? 'developer subagent failed';
      // AISDLC-176 — distinguish "envelope contract violated" (the dev
      // returned non-JSON prose AND failed the retry) from "developer
      // reported failure inside a valid envelope" (commitSha:null,
      // verifications.X:failed, missing keys). The orchestrator + future
      // playbook handlers route these two failure modes differently.
      const failOutcome: PipelineOutcome = parsedDev.contractViolation
        ? 'developer-json-contract-violated'
        : 'developer-failed';
      outcome = failOutcome;
      return abort(opts, branch.branch, branch.worktreePath, null, aborted, failOutcome);
    }
    let initialDev: DeveloperReturn = parsedDev.developer;

    // Step 6 code gate (AISDLC-1078): run the manifest's verifyCommands ourselves and gate on
    // exit status. A red run goes back to step 5 (counted against the iteration cap) and never
    // reaches a reviewer. Runs only for a claimed dispatch manifest; inline specs have none.
    const reviewCap = opts.maxReviewIterations ?? 2;
    let verifyRounds = 0;
    const verifyCommands = claimed?.spec?.verifyCommands;
    if (verifyCommands) {
      const recordFile = join(
        routingArtifactsDir(opts.workDir),
        'verify-runs',
        `${opts.taskId}.json`,
      );
      let firstVerify = true;
      for (;;) {
        const run = await runVerifyCommands({
          ...(firstVerify ? {} : { narrowFrom: recordFile }),
          commands: verifyCommands,
          cwd: branch.worktreePath,
          developerClaimed: initialDev.verifications,
          ...(hostRunner ? { runner: hostRunner } : {}),
          ...(opts.verifyTimeoutMs !== undefined ? { timeoutMs: opts.verifyTimeoutMs } : {}),
        });
        firstVerify = false;
        if (run.refused) {
          aborted = run.refused.reason;
          outcome = 'aborted';
          return abort(opts, branch.branch, branch.worktreePath, null, aborted, 'aborted');
        }
        writeVerifyRunState(routingArtifactsDir(opts.workDir), opts.taskId, run);
        if (run.ok) {
          initialDev = applyVerifyRun(initialDev, run);
          break;
        }
        if (claimedGreenButRed(run)) recordDeveloperHonestyEvent(opts.workDir, opts.taskId, run);
        if (verifyRounds >= reviewCap) {
          aborted = `verify command failed after ${verifyRounds} developer round(s): ${run.failing?.command}`;
          outcome = 'developer-failed';
          return abort(opts, branch.branch, branch.worktreePath, null, aborted, 'developer-failed');
        }
        verifyRounds += 1;
        logger.progress(
          '06-verify',
          `red (${run.failing?.command}); back to step 5, round ${verifyRounds}`,
        );
        const { prompt: fixPrompt, model: fixModel } = await buildDeveloperPrompt({
          taskId: opts.taskId,
          task,
          branch: branch.branch,
          worktreePath: branch.worktreePath,
          iteration: verifyRounds + 1,
          sourceKind: opts.sourceKind,
          resumeFeedback: formatVerifyFeedback(run),
        });
        const fixSpawn = await spawner.spawn({
          type: 'developer',
          prompt: fixPrompt,
          cwd: branch.worktreePath,
          ...(fixModel ? { model: fixModel } : {}),
        });
        const reparsed = await parseDeveloperReturnWithRetry({
          initialResult: fixSpawn,
          cwd: branch.worktreePath,
          spawner,
        });
        if (!reparsed.ok || !reparsed.developer) {
          aborted = reparsed.reason ?? 'developer subagent failed';
          outcome = reparsed.contractViolation
            ? 'developer-json-contract-violated'
            : 'developer-failed';
          return abort(opts, branch.branch, branch.worktreePath, null, aborted, outcome);
        }
        initialDev = {
          ...reparsed.developer,
          acceptanceCriteriaMet: mergeAcceptanceCriteriaMet(
            task,
            initialDev.acceptanceCriteriaMet,
            reparsed.developer.acceptanceCriteriaMet,
          ),
        };
      }
    }

    // Step 7 — build 3 review prompts
    const reviewBuild = await buildReviewPrompts({
      taskId: opts.taskId,
      task,
      branch: branch.branch,
      worktreePath: branch.worktreePath,
      workDir: opts.workDir,
      runner: hostRunner,
      sourceKind: reviewSourceKind,
    });
    // Reviewers must never run on an empty or partial diff.
    if (reviewBuild.diffUnavailable) {
      return abort(
        opts,
        branch.branch,
        branch.worktreePath,
        null,
        'review diff unavailable (git diff failed or came back empty); reviewers not spawned',
      );
    }

    // Step 7b — spawn 3 reviewers in parallel
    const reviewerResults = await spawner.spawnParallel(
      reviewBuild.prompts.map((p) => ({
        type: p.reviewer,
        prompt: p.prompt,
        cwd: branch.worktreePath,
        ...(p.model ? { model: p.model } : {}),
      })),
    );
    const initialVerdicts: ReviewerVerdict[] = reviewerResults.map((r, i) =>
      coerceReviewerVerdict(reviewBuild.prompts[i].reviewer, r),
    );

    // AISDLC-725: record the first round (whatever the verdict) for later delta rounds.
    if (reviewBuild.roundPlan) {
      recordRoundFromVerdicts(
        branch.worktreePath,
        opts.taskId,
        reviewBuild.roundPlan,
        initialVerdicts,
      );
    }

    // Step 8 — aggregate
    const initialVerdict = await aggregateVerdicts({
      grounding: {
        ctx: judgmentCtx,
        worktreePath: branch.worktreePath,
        ...(hostRunner ? { runner: hostRunner } : {}),
      },
      verdicts: initialVerdicts,
      harnessNote: reviewBuild.harnessNote,
    });

    // Step 9 — iteration loop
    // AISDLC-184 — pass the same `onDeveloperContractRetry` hook the
    // initial Step 5b/6 dispatch above uses so iteration-path retries
    // (dev returns prose on iteration N>1, retry helper recovers) emit
    // the same `DeveloperContractRetry` event. Without this the
    // events.jsonl stream undercounts drift on the iteration path.
    const loop = await iterateReviewLoop({
      taskId: opts.taskId,
      worktreePath: branch.worktreePath,
      workDir: opts.workDir,
      task,
      branch: branch.branch,
      initialDeveloperReturn: initialDev,
      initialVerdict,
      maxIterations: Math.max(0, reviewCap - verifyRounds),
      sourceKind,
      reviewSourceKind,
      spawner: spawner,
      ...(hostRunner ? { runner: hostRunner } : {}),
      onIteration: opts.onProgress,
      ...(opts.onDeveloperContractRetry
        ? { onDeveloperContractRetry: opts.onDeveloperContractRetry }
        : {}),
    });
    iterationsTotal = loop.iterations;
    finalAggregated = loop.finalVerdict;

    // AISDLC-722: comparison window for the two-reviewer default. Logs the set that ran and
    // its verdict while the window is open; best effort, never blocks the PR.
    if (reviewBuild.reviewerSet && routingRecordable(branch.worktreePath)) {
      recordReviewerSetOutcome({
        artifactsDir: routingArtifactsDir(branch.worktreePath),
        taskId: opts.taskId,
        classification: reviewBuild.reviewerSet,
        primary: {
          reviewers: loop.finalVerdict.verdicts.map((v) => String(v.agentId)),
          approved: loop.finalVerdict.approved,
        },
      });
    }

    // AISDLC-1278: an untrusted run may not change dependencies, and every host git call
    // from here on ignores worktree config that would run agent-chosen code.
    if (untrustedReason) {
      assertWorktreeGitdir(branch.worktreePath, opts.workDir);
      await assertNoDependencyChange(hostRunner!, branch.worktreePath);
    }

    // Step 10 — finalize (skipped when needs-human-attention)
    const finalized = await finalizeTask({
      taskId: opts.taskId,
      workDir: opts.workDir,
      worktreePath: branch.worktreePath,
      task,
      developerReturn: loop.finalDeveloperReturn,
      verdict: loop.finalVerdict,
      iterations: loop.iterations,
      runner: hostRunner,
      skipCommit: opts.skipFinalizeCommit,
      // AISDLC-393 — `'gh-issue'` skips the backlog file move/patch but still
      // signs the attestation envelope + commits it as a chore so push lands
      // a valid envelope at HEAD.
      sourceKind,
      ...(resume ? { resume: true } : {}),
    });
    unresolvedCriteria = finalized.outstandingAcceptanceCriteria;
    const needsHumanAttention = loop.needsHumanAttention || unresolvedCriteria.length > 0;
    if (unresolvedCriteria.length > 0) {
      logger.warn(
        `[ai-sdlc] Step 10: task ${opts.taskId} has unresolved acceptance criteria: #${unresolvedCriteria.join(', #')}; leaving it open and flagging the PR [needs-human-attention]`,
      );
    }

    // AISDLC-393 (round 2, AC-2 fix) — explicit pre-push synthetic-file
    // removal. Step 4 wrote a transient allowlist marker into
    // `<worktree>/backlog/tasks/` so the PreToolUse hook could resolve
    // `permittedExternalPaths` for the dev subagent. The file MUST NOT land
    // in the commit/PR — delete it before push (Step 11). The `finally`
    // block below also removes it as belt-and-braces in case Step 11 throws
    // before we reach push.
    if (syntheticTaskFile && existsSync(syntheticTaskFile)) {
      try {
        unlinkSync(syntheticTaskFile);
        logger.progress(
          '04-flip-status',
          `pre-push: removed synthetic gh-issue task file (${syntheticTaskFile})`,
        );
      } catch (err) {
        // Non-fatal — Step 13's cleanup will retry. Surface as a warning so
        // operators see it in the events stream.
        logger.warn(
          `[ai-sdlc] pre-push synthetic-file removal failed (non-fatal): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    // Step 11 — push + open PR
    const push = await pushAndPr({
      taskId: opts.taskId,
      workDir: opts.workDir,
      worktreePath: branch.worktreePath,
      branch: branch.branch,
      task,
      developerReturn: loop.finalDeveloperReturn,
      verdict: loop.finalVerdict,
      needsHumanAttention,
      ...(unresolvedCriteria.length > 0
        ? { outstandingAcceptanceCriteria: unresolvedCriteria }
        : {}),
      // The advisory results describe the first dev run and first review round.
      // After a review iteration the code and findings have changed, so they
      // are not carried into the PR body.
      ...(loop.iterations <= 1 && parsedDev.acCoverage ? { acCoverage: parsedDev.acCoverage } : {}),
      ...(loop.iterations <= 1 && initialVerdict.groundingAnnotations
        ? { groundingAnnotations: initialVerdict.groundingAnnotations }
        : {}),
      runner: hostRunner,
      ...(resume || fixesPr !== undefined ? { resume: true } : {}),
      ...(fixesPr !== undefined ? { fixesPr } : {}),
      ...((resume || fixesPr !== undefined) && setup.remoteSha
        ? { resumeRemoteSha: setup.remoteSha }
        : {}),
      ...((resume || fixesPr !== undefined) && opts.resumeLeasePolicy
        ? { resumeLeasePolicy: opts.resumeLeasePolicy }
        : {}),
      // AISDLC-393 — `'gh-issue'` formats the PR title with `(closes #N)` and
      // prepends `Closes #N` to the body so the issue auto-closes on merge.
      sourceKind,
      ...(untrustedReason ? { untrusted: true, untrustedBaseSha } : {}),
      ...(opts.issueNumber !== undefined ? { issueNumber: opts.issueNumber } : {}),
    });
    if (!push.pushed) {
      if (push.cause) {
        // AISDLC-1275 - the branch changes a protected path; nothing was pushed.
        outcome = 'aborted'; // PipelineOutcome equivalent of the AC's `failed`
        cause = push.cause;
        aborted = push.reason ?? push.cause;
      } else if (push.rebaseConflict) {
        // AISDLC-232 — late-rebase hit semantic conflicts. Surface as a
        // dedicated outcome so the orchestrator tick can continue to the next
        // task without rolling back the dev's commits (the branch is intact
        // and the rebase was cleanly aborted). Operator resolves via
        // `/ai-sdlc rebase <pr>` or manual rebase.
        outcome = 'rebase-conflict';
        aborted =
          `rebase-conflict: ${push.rebaseConflict.reason}` +
          (push.rebaseConflict.files.length > 0
            ? `; conflicting files: ${push.rebaseConflict.files.join(', ')}`
            : '');
      } else {
        // Regular push failure (non-fast-forward, network, etc.)
        // outcome already defaults to 'aborted'; just record the reason.
        aborted = push.reason ?? 'push failed';
      }
    } else if (!push.prUrl) {
      aborted = push.reason ?? 'PR creation failed';
    } else {
      prUrl = push.prUrl;
      outcome = needsHumanAttention ? 'needs-human-attention' : 'approved';
    }

    // Bug 2 (AISDLC-354) — auto-promote to ready + arm auto-merge when verdict is APPROVED.
    // Both calls swallow non-zero exits: PR may already be ready, queue may already be armed.
    if (outcome === 'approved' && prUrl) {
      const runner = opts.runner ?? defaultRunner;
      const prNumMatch = prUrl.match(/\/pull\/(\d+)/);
      const prNum = prNumMatch ? parseInt(prNumMatch[1], 10) : null;
      if (prNum !== null) {
        const readyResult = await runner('gh', ['pr', 'ready', String(prNum)], {
          cwd: opts.workDir,
          allowFailure: true,
        });
        if (readyResult.code !== 0) {
          logger.warn(
            `[ai-sdlc] Step 11 auto-promote: gh pr ready exited non-zero (non-fatal): ` +
              `${readyResult.stderr.trim() || readyResult.stdout.trim() || 'unknown error'}`,
          );
        }
        // AISDLC-1275 - an untrusted run is never armed; a human merges it.
        const armResult = untrustedReason
          ? { ok: true as const }
          : await armViaGate({ prNumber: prNum, runner, cwd: opts.workDir });
        if (!armResult.ok) {
          logger.warn(
            `[ai-sdlc] Step 11 auto-promote: auto-merge arm refused (non-fatal): ${armResult.reason}`,
          );
        }
      }
    }

    // Step 12 — sibling PRs (only if main PR opened)
    if (prUrl) {
      const sibs = await siblingPrs({
        taskId: opts.taskId,
        workDir: opts.workDir,
        task,
        developerReturn: loop.finalDeveloperReturn,
        mainPrUrl: prUrl,
        runner: opts.runner,
      });
      siblingPrUrls = sibs.prs.map((p) => p.prUrl).filter((u): u is string => !!u);
    }
  } catch (err) {
    // AISDLC-200 — Convert any post-Step-2 throw into a structured
    // `PipelineResult` so the CLI wrapper (`runExecuteCommand`) reaches
    // its `ROLLBACK_OUTCOMES` membership check and dispatches
    // `rollbackDispatch()` with the resolved branch/worktree. The
    // pre-existing failure path was Step 4 (`beginTask`) throwing on a
    // missing task file or a frontmatter-patch surprise — that threw all
    // the way past the wrapper's `try/catch`, surfaced as
    // `executePipeline threw: ...`, and skipped both Step 13 cleanup AND
    // rollback. Now the throw is captured here, the structured envelope
    // is returned with `outcome: 'aborted'` (which IS in
    // `ROLLBACK_OUTCOMES`), and the wrapper rollback runs as designed.
    //
    // Original error reason is preserved verbatim in `notes` so operators
    // see the same diagnostic they would have on the legacy throw path.
    aborted = err instanceof Error ? err.message : String(err);
    outcome = 'aborted';
  } finally {
    // AISDLC-730: the untrusted run is over (success or error): remove its marker.
    if (untrustedMarkerWritten) {
      try {
        clearUntrustedMarker(branch.worktreePath);
      } catch (err) {
        logger.warn(
          `[ai-sdlc] untrusted-marker cleanup failed (a later trusted run clears it): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    // Step 13 — always cleanup the per-worktree sentinel. Safe even when
    // the sentinel doesn't exist (`cleanupTask` checks first).
    //
    // AISDLC-393 (round 2, AC-2 fix) — also remove the synthetic gh-issue
    // task file (transient hook-allowlist marker). The pre-push removal
    // above is the primary path; this is defense-in-depth for failure
    // paths where the pre-push step was never reached.
    try {
      await cleanupTask({
        taskId: opts.taskId,
        worktreePath: branch.worktreePath,
        ...(syntheticTaskFile ? { syntheticTaskFile } : {}),
        ...(opts.taskSpec ? { taskSpec: opts.taskSpec } : {}),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      cleanupWarnings.push(`sentinel cleanup failed: ${reason}`);
      logger.warn(`[ai-sdlc] Step 13 sentinel cleanup failed (non-fatal): ${reason}`);
    }

    // AISDLC-200 — Best-effort worktree removal when:
    //   1. Step 3 created the worktree (`worktreeCreated === true`), AND
    //   2. Setup never completed (`setupCompleted === false`) — i.e.
    //      Step 4 threw AFTER Step 3 succeeded.
    // For post-setup failures (developer-failed, push-failed,
    // needs-human-attention, etc.) the worktree intentionally stays on
    // disk: the wrapper's `rollbackDispatch()` needs the branch ref to
    // probe for commits beyond `origin/main` and quarantine them before
    // tearing down (`git worktree remove --force` would also delete the
    // branch ref). Pre-cleaning the worktree here would silently strand
    // any developer commits the dev produced before the failure.
    //
    // For the Step-4-throw scenario this fix targets, the branch is
    // EMPTY (Step 4 hasn't even flipped status yet, so the dev never
    // ran), so removing the worktree here is safe AND covers callers of
    // the bare `executePipeline()` library function that don't wire
    // `rollbackDispatch()` themselves. Idempotent: rollback sees
    // `existsSync(worktreePath) === false` and counts it as success.
    if (worktreeCreated && !setupCompleted && existsSync(branch.worktreePath)) {
      const runner = opts.runner ?? defaultRunner;
      try {
        const removed = await runner(
          'git',
          ['worktree', 'remove', '--force', branch.worktreePath],
          { cwd: opts.workDir, allowFailure: true },
        );
        if (removed.code !== 0) {
          const reason = (removed.stderr || removed.stdout).trim();
          cleanupWarnings.push(`worktree remove failed: ${reason}`);
          logger.warn(
            `[ai-sdlc] best-effort worktree remove failed for ${branch.worktreePath}: ${reason}`,
          );
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        cleanupWarnings.push(`worktree remove threw: ${reason}`);
        logger.warn(`[ai-sdlc] best-effort worktree remove threw: ${reason}`);
      }
    }
  }

  // AISDLC-200 — When cleanup encountered warnings, surface them in the
  // returned envelope's `notes` so the CLI wrapper's JSON output gives
  // the operator visibility into partial-cleanup state. Original abort
  // reason takes precedence; warnings are appended.
  let finalNotes: string | undefined = aborted ?? undefined;
  if (unresolvedCriteria.length > 0) {
    const note = `unresolved acceptance criteria: #${unresolvedCriteria.join(', #')}`;
    finalNotes = finalNotes ? `${finalNotes} | ${note}` : note;
  }
  if (cleanupWarnings.length > 0) {
    const warnings = `cleanup warnings: ${cleanupWarnings.join('; ')}`;
    finalNotes = finalNotes ? `${finalNotes} | ${warnings}` : warnings;
  }

  return {
    taskId: opts.taskId,
    branch: branch.branch,
    worktreePath: branch.worktreePath,
    outcome,
    prUrl,
    siblingPrUrls,
    iterations: iterationsTotal,
    finalVerdict: finalAggregated,
    notes: finalNotes,
    ...(cause ? { cause } : {}),
  };
}

/**
 * AISDLC-393 — shape-validate an inline `TaskSpec` passed in via
 * `opts.taskSpec`. Mirrors the file-loaded path's acceptance gates so
 * inline dispatch refuses the same garbage shapes the file path refuses:
 *
 *   - Title must be non-empty (the developer prompt and PR title both
 *     depend on it).
 *   - At least one acceptance criterion must exist (Step 1 has always
 *     required this; the gh-issue adapter inserts a placeholder when the
 *     issue body has no `## Acceptance criteria` section, so this only
 *     fails on programmer error — callers passing a hand-constructed
 *     TaskSpec with `acceptanceCriteria: []`).
 *
 * Returns null on success, a human-readable refusal string on failure.
 *
 * Status checks (Done/Draft/Needs Clarification) are intentionally NOT
 * applied here: the inline path is used for GH-issues (which use a fixed
 * synthesized status of 'To Do') and for tests that script arbitrary
 * specs. The file-loaded path keeps its full Backlog.md status semantics.
 */
function validateInlineTaskSpec(spec: TaskSpec): string | null {
  if (!spec.title || spec.title.trim().length === 0) {
    return 'inline TaskSpec validation: title is empty';
  }
  if (!Array.isArray(spec.acceptanceCriteria) || spec.acceptanceCriteria.length === 0) {
    return 'inline TaskSpec validation: at least one acceptance criterion is required';
  }
  return null;
}

function abort(
  opts: PipelineOptions,
  branch: string,
  worktreePath: string,
  finalVerdict: AggregatedVerdict | null,
  reason: string,
  outcome: PipelineOutcome = 'aborted',
): PipelineResult {
  return {
    taskId: opts.taskId,
    branch,
    worktreePath,
    outcome,
    prUrl: null,
    siblingPrUrls: [],
    iterations: 0,
    finalVerdict,
    notes: reason,
  };
}
