/**
 * The execute-task host of the workflow engine (RFC-0056 phase 3). It supplies what the
 * engine does not own: the step implementations (the collaborators in
 * `next-step/next-step.ts`), the agent prompts, and the `next-step` reply protocol.
 *
 * @module workflow/execute-host
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultArtifactsDir, resolveProjectRoot } from '../routing/artifacts-dir.js';
import { consumeDeveloperRound } from '../dispatch/board.js';
import { parseDeveloperReturn } from '../steps/06-parse-dev-return.js';
import { formatFeedback } from '../steps/08-aggregate-verdicts.js';
import { DEFAULT_MAX_ITERATIONS } from '../steps/09-iterate.js';
import { ccrRefusalMessage, detectCcr, parseExecuteArg } from '../next-step/args.js';
import { chooseDeveloperCli, otherCliRefusal } from '../next-step/developer-cli.js';
import type { DeveloperCli } from '../next-step/developer-cli.js';
import { runGhIssue } from '../next-step/gh-issue.js';
import { writeRunFile } from '../next-step/init.js';
import { decideResumeReview } from '../next-step/resume-decision.js';
import { restoreRejectedPush } from '../next-step/rejected-push.js';
import {
  buildSpawnDeveloper,
  buildSpawnReviewers,
  defaultNextStepDeps,
  developerBudgetMinutes,
  exitCodeFor,
  extractJson,
  failRun,
  fixReportOrFail,
  readState,
  recordDeveloperResponseOf,
  PLUGIN_AGENT_PREFIX,
  recordRound,
  REPORT_SHAPE,
  rollbackStatus,
  runVerifyGate,
  writeState,
  type NextStepDeps,
  type NextStepInput,
  type NextStepOutput,
} from '../next-step/next-step.js';
import { bootstrapPromptFor } from '../next-step/review-prepare.js';
import {
  aggregateRound,
  attachVerdictRecordDraft,
  enforceReviewerCoverage,
  parseReviewReports,
  type ReviewerReport,
} from '../next-step/review-finalize.js';
import { checkCancelSignal, refreshClaimHeartbeat, startHeartbeat } from '../next-step/session.js';
import { advanceStagedRound, STAGED_REPORT_SHAPE } from '../next-step/staged-round.js';
import type {
  Instruction,
  NextStepContext,
  NextStepState,
  StopInstruction,
} from '../next-step/types.js';
import {
  loadWorkflowFromBase,
  newRunState,
  WorkflowEngine,
  WorkflowRefusal,
  type EngineHost,
  type EngineNode,
  type LedgerEntry,
  type PreparedWorkflow,
  type ResultOutcome,
  type ShadowResult,
  type ShadowSpawn,
  type SpawnOutcome,
  type StepOutcome,
  type WorkflowRunState,
  type PauseOutcome,
} from './engine.js';
import {
  fileHumanDecision,
  PROCEED_OPTION,
  readHumanAnswer,
  type HumanPause,
} from './human-decision.js';

/** Impl ids the execute host implements: the 14 steps of the default document. */
export const EXECUTE_IMPLS: ReadonlySet<string> = new Set([
  'parent-upkeep',
  'validate-task',
  'compute-branch',
  'setup-worktree',
  'flip-status',
  'build-dev-prompt',
  'parse-dev-return',
  'build-review-prompts',
  'aggregate-verdicts',
  'iterate-review',
  'finalize-task',
  'push-and-pr',
  'sibling-prs',
  'cleanup-task',
]);

/** What `parent-upkeep` (the init bundle) already did when it returns. */
const INIT_COVERS = [
  'validate-task',
  'compute-branch',
  'setup-worktree',
  'flip-status',
  'build-dev-prompt',
];
/** What `finalize-task` (the ship bundle) already did when it returns. */
const SHIP_COVERS = ['push-and-pr', 'sibling-prs', 'cleanup-task'];

const LEDGER_FILE = 'workflow-comparison-ledger.jsonl';

function taskNumber(taskId: string): number {
  const m = taskId.match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

/** Reviewers of the round that returned, approvals held from a verdict record included. */
function countReturns(review: NextStepState['review'], reports: ReviewerReport[]): number {
  if (!review) return 0;
  const all = [...(review.heldReports ?? []), ...reports];
  const returned = review.spawned.filter((sp) =>
    all.some((r) => r.agent === sp.agent || r.agent === sp.reviewer),
  );
  return returned.length + (review.held?.length ?? 0);
}

function countFindings(report: ReviewerReport): Record<string, number> {
  const out: Record<string, number> = { critical: 0, major: 0, minor: 0, suggestion: 0 };
  for (const f of report.findings ?? []) out[f.severity] = (out[f.severity] ?? 0) + 1;
  return out;
}

class ExecuteHost implements EngineHost {
  readonly knownImpls = EXECUTE_IMPLS;
  state: NextStepState | null = null;
  run!: WorkflowRunState;
  prepared!: PreparedWorkflow;
  /** RFC-0074: chosen before the first step of a new run. */
  developerCli: DeveloperCli = 'claude';

  constructor(
    readonly ctx: NextStepContext,
    readonly deps: NextStepDeps,
    public taskArg: string,
  ) {}

  now(): Date {
    return this.ctx.now();
  }

  taskId(): string {
    return this.state?.taskId ?? this.taskArg;
  }

  sampleKey(): { source: 'pr' | 'task'; value: number } {
    const pr = Number(this.ctx.env.AI_SDLC_PR_NUMBER);
    if (Number.isInteger(pr) && pr > 0) return { source: 'pr', value: pr };
    return { source: 'task', value: taskNumber(this.taskId()) };
  }

  persist(): void {
    if (this.state) writeState(this.ctx.statePath, this.state);
  }

  appendLedger(entry: LedgerEntry): void {
    const file = join(this.ctx.filesDir, LEDGER_FILE);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify(entry) + '\n', 'utf8');
  }

  onLoopExhausted(): void {
    // Iteration cap reached: open the PR anyway, flagged for a human.
    if (this.state) this.state.needsHumanAttention = true;
  }

  private get s(): NextStepState {
    if (!this.state) throw new Error('workflow host: no run state yet');
    return this.state;
  }

  private early(taskId: string, reason: string, cause?: string): StepOutcome {
    return {
      kind: 'halt',
      instruction: {
        action: 'stop',
        taskId,
        outcome: 'aborted',
        reason,
        ...(cause ? { cause } : {}),
        prUrl: null,
        notes: reason,
      },
    };
  }

  private cancelled(state: NextStepState): boolean {
    return checkCancelSignal(this.ctx, state.taskIdLower, state.taskId);
  }

  private cancelHalt(state: NextStepState): Promise<StepOutcome> {
    return failRun(
      this.ctx,
      state,
      'aborted',
      'cancelled by operator signal at step boundary (AISDLC-481)',
    ).then((instruction) => ({ kind: 'halt', instruction }));
  }

  // ── steps ─────────────────────────────────────────────────────────

  async runStep(nodeId: string, node: EngineNode, run: WorkflowRunState): Promise<StepOutcome> {
    switch (node.impl) {
      case 'parent-upkeep':
        return this.init(run);
      case 'parse-dev-return':
        return this.parse(run);
      case 'build-review-prompts':
        return this.plan(run);
      case 'aggregate-verdicts':
        return {
          kind: 'ok',
          output: { decision: this.s.verdict?.decision ?? 'CHANGES_REQUESTED' },
        };
      case 'iterate-review':
        return this.iterate(run);
      case 'finalize-task':
        return this.finalize();
      default:
        // Steps an init or ship bundle covers never reach here; an uncovered one is a document bug.
        throw new WorkflowRefusal(
          'unknown-impl',
          `node '${nodeId}' impl '${node.impl}' has no handler`,
        );
    }
  }

  /** Steps 0-5 in one call, then the resume-unchanged shortcut. */
  private async init(run: WorkflowRunState): Promise<StepOutcome> {
    const { ctx, deps } = this;
    ctx.logger.progress('step-1', `detected ARG_FORM=backlog-task (${this.taskArg})`);
    const init = await deps.initTask(ctx, this.taskArg);
    if (!init.ok) return this.early(this.taskArg, init.reason, init.cause);

    const loop = this.prepared.edges.find((e) => e.loop);
    const state: NextStepState = {
      schemaVersion: 1,
      taskId: this.taskArg,
      taskIdLower: this.taskArg.toLowerCase(),
      sourceKind: 'backlog',
      developerCli: this.developerCli,
      phase: 'awaiting-developer',
      workDir: ctx.workDir,
      branch: init.branch,
      worktreePath: init.worktreePath,
      task: init.task,
      fromStatus: init.fromStatus,
      iteration: 1,
      maxIterations: loop?.loop?.max ?? DEFAULT_MAX_ITERATIONS,
      developer: null,
      review: null,
      verdict: null,
      postRebaseReviewed: false,
      needsHumanAttention: false,
      classifierLine: '',
      reviewRound: 0,
      calls: 1,
      workflow: run,
      ...(init.fixesPr !== undefined ? { fixesPr: init.fixesPr } : {}),
      ...(init.leaseHead ? { leaseHead: init.leaseHead } : {}),
    };
    this.state = state;
    run.scratch.devPrompt = { file: init.promptFile, ...(init.model ? { model: init.model } : {}) };
    refreshClaimHeartbeat(ctx, state.taskIdLower, '01-validated');
    if (this.cancelled(state)) return this.cancelHalt(state);
    if (init.resumed) {
      // AISDLC-947: an unchanged patch id needs no developer and no reviewer.
      const decision = await decideResumeReview(ctx, init.worktreePath, {
        taskId: state.taskId,
        ...(init.developerRound ? { developerRound: true } : {}),
      });
      ctx.logger.info(`[resume] ${decision.note}`);
      if (decision.branch === 'developer-round') {
        // AISDLC-1053: the review is decided after the ordered developer round (parse).
        state.developerRoundPending = true;
      } else {
        state.resumeReview = decision;
      }
      if (decision.branch === 'push-retry') {
        // AISDLC-1777: the approved round is restored; `plan` spawns no reviewer for it.
        if (init.resume) state.unreadResume = init.resume;
        restoreRejectedPush(state, decision.record);
        run.scratch.pushRetry = true;
        return { kind: 'ok', covers: [...INIT_COVERS, 'develop', 'parse-dev-return'] };
      }
      if (decision.branch === 'unchanged' || decision.branch === 'top-up') {
        if (init.resume) state.unreadResume = init.resume;
        const head = await ctx.runner('git', ['rev-parse', 'HEAD'], {
          cwd: init.worktreePath,
          allowFailure: true,
        });
        state.developer = {
          summary: 'Resume: the head has a review verdict record; no developer run.',
          filesChanged: [],
          commitSha: head.code === 0 ? head.stdout.trim() : null,
          verifications: { build: 'skipped', test: 'skipped', lint: 'skipped', format: 'skipped' },
          acceptanceCriteriaMet: [],
          notes: decision.note,
        };
        return { kind: 'ok', covers: [...INIT_COVERS, 'develop', 'parse-dev-return'] };
      }
    }
    return { kind: 'ok', covers: INIT_COVERS };
  }

  private async parse(run: WorkflowRunState): Promise<StepOutcome> {
    const state = this.s;
    const parsed = await parseDeveloperReturn({
      developerReturn: extractJson(String(run.scratch.devText ?? '')),
    });
    if (!parsed.ok || !parsed.developer) {
      await rollbackStatus(this.ctx, state);
      const reason = parsed.reason ?? 'developer subagent failed';
      return {
        kind: 'halt',
        instruction: await failRun(
          this.ctx,
          state,
          parsed.contractViolation ? 'developer-json-contract-violated' : 'developer-failed',
          `${reason}. Worktree preserved at ${state.worktreePath}. To clean up: /ai-sdlc cleanup ${state.taskId}`,
          { developer: parsed.developer ?? null },
        ),
      };
    }
    const gate = await runVerifyGate(this.ctx, this.deps, state, parsed.developer);
    if (gate.kind === 'halt') return { kind: 'halt', instruction: gate.instruction };
    if (gate.kind === 'fix') {
      // AISDLC-1086: a red verify run goes back to the developer and never reaches a reviewer.
      run.scratch.devPrompt = { file: gate.file, ...(gate.model ? { model: gate.model } : {}) };
      return {
        kind: 'invalidate',
        nodes: ['develop', 'parse'],
        detail: 'machine verify run red; developer fix round',
      };
    }
    state.developer = gate.developer;
    recordDeveloperResponseOf(state);
    if (await this.overBudgetIterate(run)) {
      return {
        kind: 'invalidate',
        nodes: ['develop', 'parse'],
        detail: 'developer round over budget',
      };
    }
    if (state.developerRoundPending) {
      // AISDLC-1053: the ordered round ran; pick the review from the new patch id.
      delete state.developerRoundPending;
      consumeDeveloperRound(join(state.workDir, '.ai-sdlc', 'dispatch'), state.taskId);
      state.resumeReview = await decideResumeReview(this.ctx, state.worktreePath);
      this.ctx.logger.info(`[resume] ${state.resumeReview.note}`);
    }
    return { kind: 'ok' };
  }

  /**
   * AISDLC-1219 (DEC-0392): a developer round longer than its budget is an `iterate-needed` note
   * carrying the elapsed minutes. The next round reuses this worktree; nothing restarts from zero.
   * The round counts as a pass of the loop, so it spends the iteration cap.
   */
  private async overBudgetIterate(run: WorkflowRunState): Promise<boolean> {
    const { ctx, deps } = this;
    const state = this.s;
    if (!state.developerSpawnedAt || state.iteration >= state.maxIterations) return false;
    const elapsedMin = Math.round(
      (ctx.now().getTime() - Date.parse(state.developerSpawnedAt)) / 60000,
    );
    const budget = developerBudgetMinutes(ctx.env);
    if (!(elapsedMin > budget)) return false;
    const note = `iterate-needed: the developer round took ${elapsedMin} minutes, over the ${budget} minute budget (DEC-0392). Continue in the existing worktree ${state.worktreePath}; its commits and files stay, do not start over.`;
    ctx.logger.warn(note);
    state.iteration += 1;
    state.postRebaseReviewed = false;
    const built = await deps.buildDeveloperPrompt({
      ...(state.fixesPr !== undefined ? { fixesPr: state.fixesPr } : {}),
      taskId: state.taskId,
      task: state.task,
      branch: state.branch,
      worktreePath: state.worktreePath,
      iteration: state.iteration,
      reviewerFeedback: note,
      sourceKind: 'backlog',
    });
    const file = writeRunFile(ctx, `developer-prompt-${state.iteration}.md`, built.prompt);
    run.scratch.devPrompt = {
      file,
      ...(built.model && built.modelArm !== 'default' ? { model: built.model } : {}),
    };
    const loop = this.prepared.edges.find((e) => e.loop);
    if (loop) {
      const key = `${loop.from}->${loop.to}`;
      run.loops[key] = (run.loops[key] ?? 0) + 1;
    }
    return true;
  }

  /** Step 7: up to the point where reviewers are spawned. */
  private async plan(run: WorkflowRunState): Promise<StepOutcome> {
    const { ctx, deps } = this;
    const state = this.s;
    if (run.scratch.pushRetry === true) {
      // Once only: a post-rebase re-review of changed content reviews as usual.
      delete run.scratch.pushRetry;
      run.scratch.nothingToSpawn = true;
      return { kind: 'ok', output: { reviewers: [] } };
    }
    state.reviewRound += 1;
    // `with.lenses` on the plan node is the document knob: without `staged` the staged review is off.
    const lenses = this.prepared.nodes.plan?.with?.lenses;
    const lensesOptOut = Array.isArray(lenses) && !lenses.includes('staged');
    const noStaged = run.scratch.noStaged === true || lensesOptOut;
    delete run.scratch.noStaged;
    const prep = await deps.prepareReview(
      ctx,
      state,
      state.reviewRound,
      noStaged ? { noStaged } : {},
    );
    if (prep.kind === 'abort') {
      return { kind: 'halt', instruction: await failRun(ctx, state, 'aborted', prep.reason) };
    }
    state.review = prep.review;
    // AISDLC-1335: the recorded-round plan names the round everywhere.
    state.reviewRound = prep.review.round;
    state.classifierLine = prep.classifierLine;
    if (prep.kind === 'nothing-to-spawn') {
      state.verdict = await aggregateRound(prep.verdicts, prep.review.harnessNote);
      await attachVerdictRecordDraft(ctx, state, state.verdict);
      if (!prep.review.staged) await enforceReviewerCoverage(ctx, state, state.verdict);
      run.scratch.nothingToSpawn = true;
      return { kind: 'ok', output: { reviewers: [] } };
    }
    run.scratch.nothingToSpawn = false;
    refreshClaimHeartbeat(ctx, state.taskIdLower, '07-reviewers-running');
    return { kind: 'ok', output: { reviewers: prep.review.spawned.map((r) => r.agent) } };
  }

  /** Step 9: the next developer prompt; the loop edge then re-enters `develop`. */
  private async iterate(run: WorkflowRunState): Promise<StepOutcome> {
    const { ctx, deps } = this;
    const state = this.s;
    state.iteration += 1;
    state.postRebaseReviewed = false;
    const built = await deps.buildDeveloperPrompt({
      ...(state.fixesPr !== undefined ? { fixesPr: state.fixesPr } : {}),
      taskId: state.taskId,
      task: state.task,
      branch: state.branch,
      worktreePath: state.worktreePath,
      iteration: state.iteration,
      reviewerFeedback: formatFeedback(state.verdict!.verdicts),
      sourceKind: 'backlog',
      ...state.unreadResume,
    });
    delete state.unreadResume;
    const file = writeRunFile(ctx, `developer-prompt-${state.iteration}.md`, built.prompt);
    run.scratch.devPrompt = {
      file,
      ...(built.model && built.modelArm !== 'default' ? { model: built.model } : {}),
    };
    return { kind: 'ok' };
  }

  /** Step 8 APPROVED path, 10.5 and 10-13: lease, pre-sign rebase, signing hand-off, ship. */
  private async finalize(): Promise<StepOutcome> {
    const { ctx, deps } = this;
    const state = this.s;
    if (!state.needsHumanAttention) {
      const lease = deps.leasePreflight(ctx, state);
      if (lease.status === 'refused') {
        if (lease.blocking) {
          return { kind: 'halt', instruction: await failRun(ctx, state, 'aborted', lease.message) };
        }
        ctx.logger.warn(lease.message);
      }
      if (!state.postRebaseReviewed) {
        const rebase = await deps.preSignRebase(ctx, state);
        if (rebase.kind === 'failed') {
          const stop = await failRun(ctx, state, 'aborted', rebase.reason);
          // AISDLC-1998: the executor passes it to `complete --cause`, so the record names it.
          if (rebase.cause === 'rebase-conflict') {
            stop.cause = rebase.cause;
            this.persist();
          }
          return { kind: 'halt', instruction: stop };
        }
        if (rebase.kind === 'changed') {
          // The rebase moved content inside our files: the approval no longer binds.
          state.postRebaseReviewed = true;
          ctx.logger.progress(
            'step-10.5',
            `rebased; contentHash changed (${rebase.before} -> ${rebase.after}); re-running reviewers (1 round)`,
          );
          return {
            kind: 'invalidate',
            nodes: ['plan', 'review', 'aggregate'],
            detail: 'post-rebase re-review',
          };
        }
      }
      refreshClaimHeartbeat(ctx, state.taskIdLower, '10-signing');
    }
    const result = await deps.ship(ctx, state);
    state.phase = result.action === 'done' ? 'done' : 'aborted';
    state.result = result;
    delete state.pending;
    this.persist();
    if (result.action === 'stop') return { kind: 'halt', instruction: result };
    return { kind: 'ok', covers: SHIP_COVERS };
  }

  // ── human ─────────────────────────────────────────────────────────

  async pause(nodeId: string, node: EngineNode, run: WorkflowRunState): Promise<PauseOutcome> {
    const { ctx } = this;
    const state = this.state;
    if (!state) {
      throw new WorkflowRefusal(
        'invalid-document',
        `human node '${nodeId}' runs before the task is initialised; add an edge from 'upkeep'`,
      );
    }
    const key = `human:${nodeId}:${run.epoch}`;
    let filed = run.scratch[key] as HumanPause | undefined;
    if (!filed) {
      filed = fileHumanDecision({
        taskId: state.taskId,
        nodeId,
        epoch: run.epoch,
        ...(node.prompt ? { prompt: node.prompt } : {}),
        workDir: state.workDir,
        worktreePath: state.worktreePath,
        env: ctx.env,
        now: ctx.now(),
      });
      run.scratch[key] = filed;
    }
    const answer = readHumanAnswer(filed, {
      workDir: state.workDir,
      worktreePath: state.worktreePath,
      env: ctx.env,
    });
    const id = filed.decisionId;
    if (answer.kind === 'open') {
      state.phase = 'awaiting-human';
      delete state.pending;
      // Terminal for the claim: no agent runs while the operator decides.
      refreshClaimHeartbeat(ctx, state.taskIdLower, 'human-pause', 'aborted');
      const reason =
        `paused at human node '${nodeId}': waiting for the operator to answer ${id}. ` +
        `Answer it with 'cli-decisions answer ${id} ${PROCEED_OPTION}' (or 'stop'), then run ` +
        `/ai-sdlc execute ${state.taskId} again. A dispatched executor reports outcome ` +
        `'blocked' with --decisions ${id}.`;
      return {
        kind: 'waiting',
        instruction: {
          action: 'stop',
          taskId: state.taskId,
          outcome: 'aborted',
          reason,
          cause: 'waiting-for-human',
          branch: state.branch,
          worktreePath: state.worktreePath,
          prUrl: null,
          notes: reason,
        },
      };
    }
    if (answer.kind === 'answered' && answer.optionId === PROCEED_OPTION) {
      return { kind: 'answered', output: { answer: answer.optionId } };
    }
    const why =
      answer.kind === 'answered' ? `was answered '${answer.optionId}'` : `is ${answer.lifecycle}`;
    await rollbackStatus(ctx, state);
    return {
      kind: 'halt',
      instruction: await failRun(ctx, state, 'aborted', `human node '${nodeId}': ${id} ${why}`),
    };
  }

  async joinFailed(reason: string): Promise<Instruction> {
    await rollbackStatus(this.ctx, this.s);
    return failRun(this.ctx, this.s, 'aborted', reason);
  }

  // ── agents ────────────────────────────────────────────────────────

  async spawn(
    nodeId: string,
    node: EngineNode | undefined,
    shadows: ShadowSpawn[],
    run: WorkflowRunState,
  ): Promise<SpawnOutcome> {
    const { ctx } = this;
    const state = this.s;
    if (node?.kind === 'agent' && node.role === 'developer') {
      const dev = run.scratch.devPrompt as { file: string; model?: string };
      refreshClaimHeartbeat(ctx, state.taskIdLower, '05-dev-running');
      const instruction = buildSpawnDeveloper(ctx, state, dev.file, dev.model);
      state.phase = 'awaiting-developer';
      state.developerSpawnedAt = ctx.now().toISOString();
      state.pending = instruction;
      return { kind: 'spawn', instruction };
    }
    if (node?.kind === 'fanout' && run.scratch.nothingToSpawn === true && shadows.length === 0) {
      return { kind: 'none', detail: 'review plan spawned no reviewer' };
    }
    if (node && node.kind !== 'fanout') {
      throw new WorkflowRefusal(
        'unknown-impl',
        `agent node '${nodeId}' role '${node.role}' has no host`,
      );
    }
    const review = state.review;
    if (!review) throw new Error('workflow host: review spawn without a review plan');
    const base = buildSpawnReviewers(ctx, state, review);
    const reviewers = run.scratch.nothingToSpawn === true && node ? [] : [...base.reviewers];
    for (const sh of shadows) {
      const file = writeRunFile(
        ctx,
        `shadow-${sh.role}-r${review.round}.md`,
        `Role: ${sh.role} (non-gating shadow review, RFC-0056 OQ-1).\nTask: ${state.taskId}\nWorktree: ${state.worktreePath}\n` +
          `Review the diff on the branch against the task acceptance criteria and reply with the reviewer JSON.\n` +
          `Your verdict is recorded in the comparison ledger and never gates the run.\n`,
      );
      reviewers.push({
        role: sh.role,
        agent: sh.role,
        subagentType: `${PLUGIN_AGENT_PREFIX}${sh.role}`,
        promptFile: file,
        bootstrapPrompt: bootstrapPromptFor(file),
      });
    }
    const instruction = { ...base, reviewers };
    state.review = review;
    state.phase = 'awaiting-reviewers';
    state.pending = instruction;
    return { kind: 'spawn', instruction };
  }

  async onResult(
    nodeId: string | undefined,
    node: EngineNode | undefined,
    text: string,
    shadows: ShadowSpawn[],
  ): Promise<ResultOutcome> {
    const { ctx } = this;
    const state = this.s;
    if (node?.kind === 'agent') {
      delete state.pending;
      refreshClaimHeartbeat(ctx, state.taskIdLower, '06-dev-done');
      if (this.cancelled(state)) {
        return {
          kind: 'halt',
          instruction: await failRun(
            ctx,
            state,
            'aborted',
            'cancelled by operator signal at step boundary (AISDLC-481)',
          ),
        };
      }
      // Persisted: a human node may sit between `develop` and `parse`.
      this.run.scratch.devText = text;
      return { kind: 'ok' };
    }
    return this.onReviewers(state, text, shadows, nodeId);
  }

  private fixReplyShape(state: NextStepState): string {
    return state.review?.staged && state.review.staged.stage !== 'security'
      ? STAGED_REPORT_SHAPE
      : REPORT_SHAPE;
  }

  private async onReviewers(
    state: NextStepState,
    text: string,
    shadows: ShadowSpawn[],
    nodeId: string | undefined,
  ): Promise<ResultOutcome> {
    const { ctx, deps } = this;
    let all: ReviewerReport[];
    try {
      all = parseReviewReports(extractJson(text));
    } catch (err) {
      return this.corrected(
        state,
        `reviewer result is not valid JSON (${(err as Error).message})`,
        this.fixReplyShape(state),
      );
    }
    // A non-gating node's report is set aside: it never reaches a join or `aggregate`.
    const shadowRoles = new Set(shadows.map((s) => s.role));
    const setAside = all.filter((r) => shadowRoles.has(r.agent));
    const reports = all.filter((r) => !shadowRoles.has(r.agent));
    const shadowResults: ShadowResult[] = shadows.flatMap((sh) => {
      const r = setAside.find((x) => x.agent === sh.role);
      return r
        ? [
            {
              nodeId: sh.nodeId,
              role: sh.role,
              approved: r.approved,
              findings: countFindings(r),
              ...(r.summary ? { summary: r.summary } : {}),
            },
          ]
        : [{ nodeId: sh.nodeId, role: sh.role }];
    });
    if (nodeId === undefined) {
      delete state.pending;
      return { kind: 'ok', shadows: shadowResults };
    }

    if (state.review?.staged && state.review.staged.stage !== 'security') {
      const artifactsDir =
        ctx.env.ARTIFACTS_DIR || defaultArtifactsDir(resolveProjectRoot(state.worktreePath));
      const next = await advanceStagedRound(ctx, state, reports, artifactsDir);
      if (next.kind === 'fix') return this.corrected(state, next.reason, STAGED_REPORT_SHAPE);
      if (next.kind === 'abort') {
        return { kind: 'halt', instruction: await failRun(ctx, state, 'aborted', next.reason) };
      }
      delete state.reportRetries;
      if (next.kind === 'fallback') {
        ctx.logger.warn(
          `staged review fell back to the three-reviewer set (${next.reason}); see cli-staged-review status`,
        );
        delete state.pending;
        this.run.scratch.noStaged = true;
        return { kind: 'invalidate', nodes: ['plan', 'review'], detail: 'staged fallback' };
      }
      state.review = next.review;
      state.phase = 'awaiting-reviewers';
      const instruction = buildSpawnReviewers(ctx, state, next.review);
      state.pending = instruction;
      return { kind: 'respawn', instruction, shadows: shadowResults };
    }

    // Counted before finalize, which drops the reports held across a single-reviewer re-run.
    const returned = countReturns(state.review, reports);
    const fin = await deps.finalizeReview(ctx, state, reports);
    if (!fin.ok) {
      if (fin.rerun && state.review) {
        const instruction = buildSpawnReviewers(ctx, state, state.review);
        state.pending = instruction;
        return { kind: 'respawn', instruction, shadows: shadowResults };
      }
      return fin.recoverable
        ? this.corrected(state, fin.reason, this.fixReplyShape(state))
        : { kind: 'halt', instruction: await failRun(ctx, state, 'aborted', fin.reason) };
    }
    delete state.pending;
    delete state.reportRetries;
    for (const w of fin.warnings) ctx.logger.warn(w);
    state.verdict = fin.verdict;
    recordRound(state);
    refreshClaimHeartbeat(ctx, state.taskIdLower, '07c-leaves-emitted');
    if (this.cancelled(state)) {
      return {
        kind: 'halt',
        instruction: await failRun(
          ctx,
          state,
          'aborted',
          'cancelled by operator signal at step boundary (AISDLC-481)',
        ),
      };
    }
    return { kind: 'ok', shadows: shadowResults, returns: returned };
  }

  /** An unusable report: ask for a corrected one (twice at most), or stop. */
  private async corrected(
    state: NextStepState,
    reason: string,
    replyShape: string,
  ): Promise<ResultOutcome> {
    const next = await fixReportOrFail(this.ctx, state, reason, replyShape);
    return next.action === 'fix-report'
      ? { kind: 'respawn', instruction: next }
      : { kind: 'halt', instruction: next };
  }
}

// ── entry point ─────────────────────────────────────────────────────

const BASE_REF_ENV = 'AI_SDLC_WORKFLOW_BASE_REF';

/**
 * Advance the run by one `next-step` call. The golden replay test pins the instruction
 * sequences and exit codes.
 */
export async function workflowNextStep(
  ctx: NextStepContext,
  input: NextStepInput,
  overrides: Partial<NextStepDeps> = {},
): Promise<NextStepOutput> {
  const deps: NextStepDeps = { ...defaultNextStepDeps, ...overrides };
  // AISDLC-1155: the state path is NOT written to ctx.env (the live process.env). The ship step
  // passes it in the env of the sign and push spawns, the only children that read it.
  const instruction = await runEngine(ctx, deps, input);
  return { instruction, exitCode: exitCodeFor(instruction) };
}

async function runEngine(
  ctx: NextStepContext,
  deps: NextStepDeps,
  input: NextStepInput,
): Promise<Instruction> {
  const existing = readState(ctx.statePath);
  // RFC-0074: refused here, before the engine writes anything.
  const refusal = existing && otherCliRefusal(existing, input.cli);
  if (existing && refusal) return stop(existing.taskId, refusal);
  const host = new ExecuteHost(ctx, deps, existing?.taskId ?? input.task.trim());
  // AISDLC-1592: keep the claim heartbeat fresh while a long step runs.
  const stopHeartbeat = startHeartbeat(ctx, () => host.state?.taskIdLower);
  try {
    return existing === null ? await start(host, input) : await resumeRun(host, existing, input);
  } catch (err) {
    const state = host.state;
    if (err instanceof WorkflowRefusal && state === null) return stop(input.task, err.message);
    // A throw after the task began must still drop the sentinel and revert status.
    if (state === null || state.phase === 'aborted' || state.phase === 'done') throw err;
    const reason = err instanceof Error ? err.message : String(err);
    await rollbackStatus(ctx, state);
    return failRun(ctx, state, 'aborted', reason);
  } finally {
    stopHeartbeat();
  }
}

function stop(taskId: string, reason: string): StopInstruction {
  return { action: 'stop', taskId, outcome: 'aborted', reason, prUrl: null, notes: reason };
}

async function load(
  host: ExecuteHost,
  baseRef: string,
  expect?: { path: string; sha256: string; baseSha: string },
): Promise<PreparedWorkflow> {
  return loadWorkflowFromBase({
    runner: host.ctx.runner,
    workDir: host.ctx.workDir,
    baseRef,
    knownImpls: host.knownImpls,
    ...(expect ? { expect } : {}),
  });
}

async function start(host: ExecuteHost, input: NextStepInput): Promise<Instruction> {
  const { ctx, deps } = host;
  const ccr = detectCcr({ env: ctx.env, homeDir: ctx.homeDir, exists: ctx.exists });
  if (ccr !== null) return stop(input.task, ccrRefusalMessage(ccr));
  const arg = parseExecuteArg(input.task);
  if (!arg.ok) return stop(input.task, arg.reason);
  const chosen = await chooseDeveloperCli(ctx, input.cli, input.codexDriver);
  if (!chosen.ok) return stop(input.task, chosen.reason);
  if (arg.form === 'gh-issue') return runGhIssue(ctx, arg.issueNumber, deps.ghIssue);

  host.developerCli = chosen.cli;
  host.taskArg = arg.taskId;
  host.prepared = await load(host, ctx.env[BASE_REF_ENV] || 'origin/main');
  host.run = newRunState(host.prepared);
  const engine = new WorkflowEngine(host.prepared, host, host.run);
  return finish(host, await engine.advance());
}

async function resumeRun(
  host: ExecuteHost,
  s: NextStepState,
  input: NextStepInput,
): Promise<Instruction> {
  const { ctx } = host;
  host.state = s;
  s.calls += 1;
  const argTaskId = input.task.trim().toLowerCase();
  if (argTaskId !== s.taskIdLower && argTaskId !== s.taskId.toLowerCase()) {
    return failRun(
      ctx,
      s,
      'aborted',
      `state file ${ctx.statePath} belongs to ${s.taskId}, not '${input.task}'`,
      { persist: false },
    );
  }
  if ((s.phase === 'done' || s.phase === 'aborted') && s.result) return s.result;
  const wf = s.workflow;
  if (!wf) {
    // Not persisted: the refused run's state stays as it was.
    return failRun(
      ctx,
      s,
      'aborted',
      `state file ${ctx.statePath} was written by the legacy state machine, which has been ` +
        'removed; start a fresh run with --fresh (or delete the state file)',
      { persist: false },
    );
  }
  // A paused run takes no result: it asks again whether the decision is answered.
  const paused = s.phase === 'awaiting-human';
  if (!paused && (input.result === undefined || input.result.trim() === '')) {
    // Nothing to act on: re-emit the pending instruction (idempotent re-call).
    if (s.pending) return s.pending;
    return failRun(ctx, s, 'aborted', `next-step called with no result while ${s.phase}`);
  }
  if (!paused && s.phase !== 'awaiting-developer' && s.phase !== 'awaiting-reviewers') {
    return failRun(ctx, s, 'aborted', `unexpected phase ${s.phase}`);
  }
  host.run = wf;
  host.prepared = await load(host, wf.baseSha, {
    path: wf.path,
    sha256: wf.sha256,
    baseSha: wf.baseSha,
  });
  const engine = new WorkflowEngine(host.prepared, host, wf);
  return finish(host, await (paused ? engine.advance() : engine.resume(input.result as string)));
}

/** The graph ended (`null`): the ship step stored the result. Anything else is an engine bug. */
async function finish(host: ExecuteHost, out: Instruction | null): Promise<Instruction> {
  if (out !== null) {
    // A terminal stop from a step already persisted its own state; spawns persisted via the engine.
    host.persist();
    return out;
  }
  const state = host.state;
  if (state?.result) {
    host.persist();
    return state.result;
  }
  if (state) return failRun(host.ctx, state, 'aborted', 'workflow ended without a result');
  return stop(host.taskId(), 'workflow ended before the task was initialised');
}

/** Test seam: read the comparison ledger a run wrote. */
export function readLedger(ctx: NextStepContext): LedgerEntry[] {
  try {
    return readFileSync(join(ctx.filesDir, LEDGER_FILE), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as LedgerEntry);
  } catch {
    return [];
  }
}
