/**
 * The `ai-sdlc-pipeline next-step` state machine (AISDLC-762).
 *
 * One call advances the run as far as it can without an LLM and returns ONE
 * instruction:
 *
 *   spawn-developer  hand `promptFile` to the `developer` agent
 *   spawn-reviewers  hand each prompt file to its reviewer agent, in one message
 *   done             PR exists (or the task is parked for a human)
 *   stop             cannot continue; `reason` is for the operator
 *
 * State lives in a JSON file between calls, so the model keeps no pipeline
 * state in its context. A happy-path run costs 3 `next-step` calls (start,
 * developer result, reviewer result), a worst-case run (two developer passes
 * plus a post-rebase re-review) 6, well inside the 15-call budget (AC-2).
 *
 * @module next-step/next-step
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { consumeDeveloperRound } from '../dispatch/board.js';
import {
  applyVerifyRun,
  claimedGreenButRed,
  formatVerifyFeedback,
  recordDeveloperHonestyEvent,
  runVerifyCommands,
  writeVerifyRunState,
} from '../steps/verify-commands.js';
import { VERIFY_SLOT_REFUSED_CAUSE } from '../runtime/verify-slots.js';
import { checkRedOnMain } from '../steps/red-main-check.js';
import {
  redMainNotes,
  removeRedMain,
  WAITING_FOR_MAIN_CAUSE,
  writeRedMain,
  type RedMainRecord,
} from '../dispatch/red-main.js';
import { loadVerification } from '../steps/verification-config.js';
import { verificationCommandList } from '../steps/verify-defaults.js';
import { buildDeveloperPrompt } from '../steps/05-build-dev-prompt.js';
import { DEFAULT_MAX_ITERATIONS } from '../steps/09-iterate.js';
import { findTaskFile } from '../steps/01-validate.js';
import { patchFrontmatterStatus } from '../steps/04-flip-status.js';
import { cleanupTask } from '../steps/13-cleanup.js';
import { parseDeveloperReturn } from '../steps/06-parse-dev-return.js';
import { formatFeedback } from '../steps/08-aggregate-verdicts.js';
import {
  recordDeveloperResponse,
  recordRoundFromVerdicts,
} from '../incremental-review/review-rounds.js';
import { ccrRefusalMessage, detectCcr, parseExecuteArg } from './args.js';
import { chooseDeveloperCli, otherCliRefusal, type DeveloperCli } from './developer-cli.js';
import { runGhIssue, type GhIssueDeps, defaultGhIssueDeps } from './gh-issue.js';
import { initTask, writeRunFile, type InitFailure, type InitSuccess } from './init.js';
import { defaultArtifactsDir, resolveProjectRoot } from '../routing/artifacts-dir.js';
import { decideResumeReview } from './resume-decision.js';
import { restoreRejectedPush } from './rejected-push.js';
import { bootstrapPromptFor, prepareReview, type ReviewPrepareResult } from './review-prepare.js';
import {
  aggregateRound,
  attachVerdictRecordDraft,
  enforceReviewerCoverage,
  finalizeReview,
  parseReviewReports,
  type ReviewFinalizeResult,
  type ReviewerReport,
} from './review-finalize.js';
import { advanceStagedRound, STAGED_REPORT_SHAPE } from './staged-round.js';
import { checkCancelSignal, refreshClaimHeartbeat, startHeartbeat } from './session.js';
import { leasePreflightStep, preSignRebase, shipTask, type PreSignRebaseResult } from './ship.js';
import type { DeveloperReturn } from '../types.js';
import type { LeasePreflight } from '../hierarchy/lease-preflight.js';
import type {
  DoneInstruction,
  FixReportInstruction,
  Instruction,
  NextStepContext,
  NextStepState,
  ReviewRoundState,
  SpawnDeveloperInstruction,
  SpawnReviewersInstruction,
  StopInstruction,
} from './types.js';

/** Replaceable collaborators; the defaults are the real steps. */
export interface NextStepDeps {
  initTask: (ctx: NextStepContext, taskId: string) => Promise<InitSuccess | InitFailure>;
  prepareReview: (
    ctx: NextStepContext,
    state: NextStepState,
    round: number,
    opts?: { noStaged?: boolean },
  ) => Promise<ReviewPrepareResult>;
  finalizeReview: (
    ctx: NextStepContext,
    state: NextStepState,
    reports: ReviewerReport[],
  ) => Promise<ReviewFinalizeResult>;
  /** AISDLC-798: the hook's lease predicate, evaluated before any rebase, review or signing. */
  leasePreflight: (ctx: NextStepContext, state: NextStepState) => LeasePreflight;
  preSignRebase: (ctx: NextStepContext, state: NextStepState) => Promise<PreSignRebaseResult>;
  ship: (ctx: NextStepContext, state: NextStepState) => Promise<DoneInstruction | StopInstruction>;
  buildDeveloperPrompt: typeof buildDeveloperPrompt;
  /** AISDLC-1086: the machine verify run that replaces the developer's self-report. */
  runVerify: typeof runVerifyCommands;
  /** AISDLC-1751: is a red command red on main, outside the task's change? */
  redMain: typeof checkRedOnMain;
  ghIssue: GhIssueDeps;
}

export const defaultNextStepDeps: NextStepDeps = {
  initTask,
  prepareReview,
  finalizeReview,
  leasePreflight: leasePreflightStep,
  preSignRebase,
  ship: shipTask,
  buildDeveloperPrompt,
  runVerify: runVerifyCommands,
  redMain: checkRedOnMain,
  ghIssue: defaultGhIssueDeps,
};

export interface NextStepInput {
  /** `$ARGUMENTS`: a backlog task id, `gh:<n>`, `#<n>` or `<n>`. */
  task: string;
  /** Raw text the model reports for the pending instruction (agent output). */
  result?: string;
  /** RFC-0074: the launch option naming the CLI that develops the task. */
  cli?: DeveloperCli;
  /** Set by the Codex driver, which carries out the instructions of a Codex run. */
  codexDriver?: boolean;
}

export interface NextStepOutput {
  instruction: Instruction;
  /** Process exit code: 0 for work / done, 1 for stop. */
  exitCode: number;
}

/** AISDLC-1219 (DEC-0392): minutes a developer round may take before the next round is an iterate. */
export const DEFAULT_DEVELOPER_BUDGET_MINUTES = 45;

/** The round budget in minutes: `AI_SDLC_DEVELOPER_BUDGET_MINUTES` when a positive number, else the default. */
export function developerBudgetMinutes(env: NodeJS.ProcessEnv): number {
  const n = Number(env.AI_SDLC_DEVELOPER_BUDGET_MINUTES);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DEVELOPER_BUDGET_MINUTES;
}

/** A fixable reviewer-report slip may be corrected this many times per run. */
export const MAX_REPORT_RETRIES = 2;

/** Agent files in `ai-sdlc-plugin/agents/` register under the plugin name (AISDLC-1369). */
export const PLUGIN_AGENT_PREFIX = 'ai-sdlc:';

export const REPORT_SHAPE =
  '{"reviewers":[{"agent":"<agent name>","agentId":"<agentId the Agent tool returned>","approved":true|false,"findings":[{"severity":"critical|major|minor|suggestion","file":"","line":0,"message":""}],"summary":""}]}';

/** RFC-0074: the developer's final message, for a driver that has only the instruction. */
export const DEVELOPER_OUTPUT_SHAPE =
  '{"summary":"","filesChanged":[""],"commitSha":"<sha or null>","verifications":{"build":"passed|failed|skipped","test":"passed|failed|skipped","lint":"passed|failed|skipped","format":"passed|failed|skipped"},"acceptanceCriteriaMet":[1],"notes":""}';

/** A report shape without the wording of one CLI (RFC-0074). */
export function neutralShape(replyShape: string): string {
  return replyShape
    .replace('<agent name>', '<role>')
    .replace('<review-planner|review-synthesizer>', '<role>')
    .replace('<agentId the Agent tool returned>', '<id of the agent run>');
}

// ── state persistence ───────────────────────────────────────────────

export function readState(path: string): NextStepState | null {
  if (!existsSync(path)) return null;
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as NextStepState;
  if (parsed.schemaVersion !== 1) {
    throw new Error(
      `unsupported next-step state schema in ${path}: ${String(parsed.schemaVersion)}`,
    );
  }
  return parsed;
}

export function writeState(path: string, state: NextStepState): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(state, null, 2) + '\n', 'utf8');
  renameSync(`${path}.tmp`, path);
}

export function exitCodeFor(i: Instruction): number {
  return i.action === 'stop' ? 1 : 0;
}

export function resumeCommand(ctx: NextStepContext, taskId: string): string {
  return (
    `node ${ctx.cliBinDir}/ai-sdlc-pipeline.mjs next-step --task ${taskId} ` +
    `--state ${ctx.statePath} --result -`
  );
}

/** AISDLC-725: record this round (any verdict) so the next round can be a delta round. */
export function recordRound(state: NextStepState): void {
  const plan = state.review?.roundPlan;
  if (!plan || !state.verdict) return;
  try {
    recordRoundFromVerdicts(
      state.worktreePath,
      state.taskId,
      { ...plan, deltaDiff: null },
      state.verdict.verdicts.map((v) => ({
        agentId: String(v.agentId),
        approved: v.approved,
        findings: v.findings,
      })),
    );
  } catch {
    // a recording gap only costs a full review next round
  }
}

/** AISDLC-725: the developer's reply to the last round's findings, for the next reviewers. */
export function recordDeveloperResponseOf(state: NextStepState): void {
  const dev = state.developer;
  if (!dev || !state.review?.roundPlan) return;
  try {
    recordDeveloperResponse(
      state.worktreePath,
      state.taskId,
      state.review.round,
      [dev.summary, typeof dev.notes === 'string' ? dev.notes : ''].filter(Boolean).join('\n\n'),
    );
  } catch {
    // only costs the reply
  }
}

/** Revert the task to its pre-dispatch status; the worktree stays for inspection. */
export async function rollbackStatus(ctx: NextStepContext, state: NextStepState): Promise<void> {
  try {
    const file = findTaskFile(state.taskId, state.worktreePath, { includeCompleted: true });
    if (!file) return;
    const raw = readFileSync(file, 'utf8');
    writeFileSync(file, patchFrontmatterStatus(raw, state.fromStatus), 'utf8');
  } catch (err) {
    ctx.logger.warn(
      `could not revert ${state.taskId} to ${state.fromStatus}: ${(err as Error).message}`,
    );
  }
}

export type VerifyGateOutcome =
  | { kind: 'green'; developer: DeveloperReturn }
  | { kind: 'fix'; file: string; model?: string }
  | { kind: 'halt'; instruction: StopInstruction };

/**
 * AISDLC-1086: run the verification commands in the worktree after the developer returns. The
 * machine result replaces the developer's claim; a red run builds the next developer prompt from
 * the failing command's output tail (a fix round, capped by `maxIterations`) and never reaches a
 * reviewer. Shared by the Machine and the workflow engine host.
 */
export async function runVerifyGate(
  ctx: NextStepContext,
  deps: NextStepDeps,
  state: NextStepState,
  developer: DeveloperReturn,
): Promise<VerifyGateOutcome> {
  const artifactsDir =
    ctx.env.ARTIFACTS_DIR || defaultArtifactsDir(resolveProjectRoot(state.worktreePath));
  const recordFile = join(artifactsDir, 'verify-runs', `${state.taskId}.json`);
  const boardDir = join(state.workDir, '.ai-sdlc', 'dispatch');
  const configured = verificationCommandList(loadVerification(state.workDir));
  removeRedMain(boardDir, state.taskId);
  const run = await deps.runVerify({
    ...(state.verifyRan ? { narrowFrom: recordFile } : {}),
    commands: configured,
    cwd: state.worktreePath,
    runner: ctx.runner,
    developerClaimed: developer.verifications,
    slotDeps: { taskId: state.taskId },
  });
  // AISDLC-1769: no suite ran, so no repair round; the cause lets the playbook re-queue it.
  const refusedHalt = async (reason: string): Promise<VerifyGateOutcome> => {
    await rollbackStatus(ctx, state);
    const stop = await failRun(ctx, state, 'aborted', reason, { developer });
    stop.cause = VERIFY_SLOT_REFUSED_CAUSE;
    if (state.result) writeState(ctx.statePath, state);
    return { kind: 'halt', instruction: stop };
  };
  if (run.refused) return refusedHalt(run.refused.reason);
  state.verifyRan = true;
  writeVerifyRunState(artifactsDir, state.taskId, run);
  if (run.ok) return { kind: 'green', developer: applyVerifyRun(developer, run) };
  if (claimedGreenButRed(run)) recordDeveloperHonestyEvent(state.workDir, state.taskId, run);
  // AISDLC-1751: a failure that is main's costs no repair round and opens no decision.
  const red = run.failing
    ? await deps.redMain({
        failing: run.failing,
        worktree: state.worktreePath,
        configured,
        runner: ctx.runner,
      })
    : null;
  // The run on main never started: whose failure this is stays unknown, so no repair round.
  if (red && 'refused' in red) return refusedHalt(red.refused);
  if (red) {
    const record: RedMainRecord = {
      schemaVersion: 'v1',
      taskId: state.taskId,
      ...red,
      detectedAt: ctx.now().toISOString(),
    };
    writeRedMain(boardDir, record);
    await rollbackStatus(ctx, state);
    const stop = await failRun(ctx, state, 'aborted', redMainNotes(record), { developer });
    stop.cause = WAITING_FOR_MAIN_CAUSE;
    if (state.result) writeState(ctx.statePath, state);
    return { kind: 'halt', instruction: stop };
  }
  const spent = state.verifyRounds ?? 0;
  if (spent >= state.maxIterations) {
    await rollbackStatus(ctx, state);
    return {
      kind: 'halt',
      instruction: await failRun(
        ctx,
        state,
        'developer-failed',
        `verify command failed after ${spent} developer fix round(s): ${run.failing?.command}. Worktree preserved at ${state.worktreePath}. To clean up: /ai-sdlc cleanup ${state.taskId}`,
        { developer },
      ),
    };
  }
  state.verifyRounds = spent + 1;
  ctx.logger.progress(
    '06-verify',
    `red (${run.failing?.command}); back to the developer, fix round ${state.verifyRounds}`,
  );
  const built = await deps.buildDeveloperPrompt({
    ...(state.fixesPr !== undefined ? { fixesPr: state.fixesPr } : {}),
    taskId: state.taskId,
    task: state.task,
    branch: state.branch,
    worktreePath: state.worktreePath,
    iteration: state.iteration + state.verifyRounds,
    resumeFeedback: formatVerifyFeedback(run),
    sourceKind: 'backlog',
  });
  const file = writeRunFile(ctx, `developer-prompt-verify-${state.verifyRounds}.md`, built.prompt);
  return {
    kind: 'fix',
    file,
    ...(built.model && built.modelArm !== 'default' ? { model: built.model } : {}),
  };
}

/**
 * Stop the run: drop the sentinel (the implicit try/finally of Step 4), persist the
 * stop as the result and return it. Shared by the Machine and the workflow engine.
 */
export async function failRun(
  ctx: NextStepContext,
  state: NextStepState,
  outcome: StopInstruction['outcome'],
  reason: string,
  opts: { persist?: boolean; developer?: NextStepState['developer'] } = {},
): Promise<StopInstruction> {
  const stop: StopInstruction = {
    action: 'stop',
    taskId: state.taskId,
    outcome,
    reason,
    branch: state.branch,
    worktreePath: state.worktreePath,
    prUrl: null,
    developer: opts.developer ?? state.developer,
    notes: reason,
  };
  if (opts.persist !== false) {
    try {
      await cleanupTask({ taskId: state.taskId, worktreePath: state.worktreePath });
    } catch (err) {
      ctx.logger.warn(`sentinel cleanup failed (non-fatal): ${(err as Error).message}`);
    }
    state.phase = 'aborted';
    state.result = stop;
    delete state.pending;
    writeState(ctx.statePath, state);
    refreshClaimHeartbeat(ctx, state.taskIdLower, 'aborted', 'aborted');
  }
  return stop;
}

/**
 * The report was unusable but nothing irreversible happened: ask for a corrected
 * report (twice at most) instead of burning the reviewer fan-out.
 */
export async function fixReportOrFail(
  ctx: NextStepContext,
  state: NextStepState,
  reason: string,
  replyShape: string = REPORT_SHAPE,
): Promise<Instruction> {
  const retries = state.reportRetries ?? 0;
  if (retries >= MAX_REPORT_RETRIES) {
    return failRun(ctx, state, 'aborted', `${reason} (after ${retries} corrected reports)`);
  }
  state.reportRetries = retries + 1;
  const instruction: FixReportInstruction = {
    action: 'fix-report',
    taskId: state.taskId,
    round: state.review?.round ?? 0,
    reason,
    replyShape,
    outputShape: neutralShape(replyShape),
    reply: resumeCommand(ctx, state.taskId),
  };
  state.pending = instruction;
  writeState(ctx.statePath, state);
  return instruction;
}

/** The `spawn-developer` instruction for the current iteration. */
export function buildSpawnDeveloper(
  ctx: NextStepContext,
  state: NextStepState,
  promptFile: string,
  model?: string,
): SpawnDeveloperInstruction {
  return {
    action: 'spawn-developer',
    taskId: state.taskId,
    role: 'developer',
    outputShape: DEVELOPER_OUTPUT_SHAPE,
    agent: 'ai-sdlc:developer',
    iteration: state.iteration,
    promptFile,
    cwd: state.worktreePath,
    ...(model ? { model } : {}),
    reply: resumeCommand(ctx, state.taskId),
  };
}

/** The `spawn-reviewers` instruction for one review round. */
export function buildSpawnReviewers(
  ctx: NextStepContext,
  state: NextStepState,
  review: ReviewRoundState,
): SpawnReviewersInstruction {
  const replyShape =
    review.staged && review.staged.stage !== 'security' ? STAGED_REPORT_SHAPE : REPORT_SHAPE;
  return {
    action: 'spawn-reviewers',
    taskId: state.taskId,
    round: review.round,
    reviewers: review.spawned
      .filter((r) => !review.rerun || review.rerun.includes(r.agent))
      .map((r) => ({
        role: r.agent,
        agent: r.agent,
        subagentType: `${PLUGIN_AGENT_PREFIX}${r.agent}`,
        promptFile: r.promptFile,
        ...(r.promptParts ? { promptParts: r.promptParts } : {}),
        bootstrapPrompt: bootstrapPromptFor(r.promptFile, r.promptParts),
        ...(r.model ? { model: r.model } : {}),
      })),
    replyShape,
    outputShape: neutralShape(replyShape),
    reply: resumeCommand(ctx, state.taskId),
  };
}

// ── the machine ─────────────────────────────────────────────────────

export async function nextStep(
  ctx: NextStepContext,
  input: NextStepInput,
  overrides: Partial<NextStepDeps> = {},
): Promise<NextStepOutput> {
  const deps: NextStepDeps = { ...defaultNextStepDeps, ...overrides };
  const machine = new Machine(ctx, deps);
  const instruction = await machine.run(input);
  return { instruction, exitCode: exitCodeFor(instruction) };
}

class Machine {
  private state: NextStepState | null = null;

  constructor(
    private readonly ctx: NextStepContext,
    private readonly deps: NextStepDeps,
  ) {}

  async run(input: NextStepInput): Promise<Instruction> {
    const stopHeartbeat = startHeartbeat(this.ctx, () => this.state?.taskIdLower);
    try {
      return await this.runInner(input);
    } catch (err) {
      // A throw after the task began must still drop the sentinel and revert status.
      const state = this.state;
      if (state === null || state.phase === 'aborted' || state.phase === 'done') throw err;
      const reason = err instanceof Error ? err.message : String(err);
      await this.rollbackStatus(state);
      return this.fail(state, 'aborted', reason);
    } finally {
      stopHeartbeat();
    }
  }

  private async runInner(input: NextStepInput): Promise<Instruction> {
    const existing = readState(this.ctx.statePath);
    if (existing === null) return this.start(input);

    // Before `this.state`: a refused call writes nothing, the heartbeat included.
    const refusal = otherCliRefusal(existing, input.cli);
    if (refusal) return this.early(existing.taskId, refusal);

    this.state = existing;
    const s = existing;
    s.calls += 1;
    const argTaskId = input.task.trim().toLowerCase();
    if (argTaskId !== s.taskIdLower && argTaskId !== s.taskId.toLowerCase()) {
      return this.fail(
        s,
        'aborted',
        `state file ${this.ctx.statePath} belongs to ${s.taskId}, not '${input.task}'`,
        { persist: false },
      );
    }
    if ((s.phase === 'done' || s.phase === 'aborted') && s.result) return s.result;

    if (input.result === undefined || input.result.trim() === '') {
      // Nothing to act on: re-emit the pending instruction (idempotent re-call).
      if (s.pending) return s.pending;
      return this.fail(s, 'aborted', `next-step called with no result while ${s.phase}`);
    }
    if (s.phase === 'awaiting-developer') return this.onDeveloper(s, input.result);
    if (s.phase === 'awaiting-reviewers') return this.onReviewers(s, input.result);
    return this.fail(s, 'aborted', `unexpected phase ${s.phase}`);
  }

  // ── start ─────────────────────────────────────────────────────────

  private async start({ task: rawArg, cli, codexDriver }: NextStepInput): Promise<Instruction> {
    const { ctx, deps } = this;
    const ccr = detectCcr({ env: ctx.env, homeDir: ctx.homeDir, exists: ctx.exists });
    if (ccr !== null) return this.early(rawArg, ccrRefusalMessage(ccr));
    const arg = parseExecuteArg(rawArg);
    if (!arg.ok) return this.early(rawArg, arg.reason);
    const chosen = await chooseDeveloperCli(ctx, cli, codexDriver);
    if (!chosen.ok) return this.early(rawArg, chosen.reason);
    if (arg.form === 'gh-issue') return runGhIssue(ctx, arg.issueNumber, deps.ghIssue);
    ctx.logger.progress('step-1', `detected ARG_FORM=backlog-task (${arg.taskId})`);
    const init = await deps.initTask(ctx, arg.taskId);
    if (!init.ok) return this.early(arg.taskId, init.reason, init.cause);

    const state: NextStepState = {
      schemaVersion: 1,
      taskId: arg.taskId,
      taskIdLower: arg.taskId.toLowerCase(),
      sourceKind: 'backlog',
      developerCli: chosen.cli,
      phase: 'awaiting-developer',
      workDir: ctx.workDir,
      branch: init.branch,
      worktreePath: init.worktreePath,
      task: init.task,
      fromStatus: init.fromStatus,
      iteration: 1,
      maxIterations: DEFAULT_MAX_ITERATIONS,
      developer: null,
      review: null,
      verdict: null,
      postRebaseReviewed: false,
      needsHumanAttention: false,
      classifierLine: '',
      reviewRound: 0,
      calls: 1,
      ...(init.fixesPr !== undefined ? { fixesPr: init.fixesPr } : {}),
      ...(init.leaseHead ? { leaseHead: init.leaseHead } : {}),
    };
    this.state = state;
    refreshClaimHeartbeat(ctx, state.taskIdLower, '01-validated');
    if (checkCancelSignal(ctx, state.taskIdLower, state.taskId)) {
      return this.fail(
        state,
        'aborted',
        'cancelled by operator signal at step boundary (AISDLC-481)',
      );
    }
    if (init.resumed) {
      // AISDLC-947: an unchanged patch id needs no developer and no reviewer.
      const decision = await decideResumeReview(ctx, init.worktreePath, {
        taskId: state.taskId,
        ...(init.developerRound ? { developerRound: true } : {}),
      });
      ctx.logger.info(`[resume] ${decision.note}`);
      if (decision.branch === 'developer-round') {
        // The developer prompt already carries the resume note; the delta review is decided
        // after the developer has run (onDeveloper).
        state.developerRoundPending = true;
      } else {
        state.resumeReview = decision;
      }
      if (decision.branch === 'push-retry') {
        // AISDLC-1777: the approved round is restored; only the push step's gates run again.
        if (init.resume) state.unreadResume = init.resume;
        restoreRejectedPush(state, decision.record);
        return this.afterVerdict(state);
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
        return this.review(state);
      }
    }
    return this.spawnDeveloper(state, init.promptFile, init.model);
  }

  /** A failure before any state exists: nothing to persist, nothing to roll back. */
  private early(taskId: string, reason: string, cause?: string): StopInstruction {
    return {
      action: 'stop',
      taskId,
      outcome: 'aborted',
      reason,
      ...(cause ? { cause } : {}),
      prUrl: null,
      notes: reason,
    };
  }

  // ── developer ─────────────────────────────────────────────────────

  private async spawnDeveloper(
    state: NextStepState,
    promptFile: string,
    model?: string,
  ): Promise<SpawnDeveloperInstruction> {
    refreshClaimHeartbeat(this.ctx, state.taskIdLower, '05-dev-running');
    const instruction = buildSpawnDeveloper(this.ctx, state, promptFile, model);
    state.phase = 'awaiting-developer';
    state.developerSpawnedAt = this.ctx.now().toISOString();
    state.pending = instruction;
    this.save(state);
    return instruction;
  }

  /**
   * AISDLC-1219 (DEC-0392): a developer round longer than its budget is an `iterate-needed` verdict
   * note carrying the elapsed minutes. The next round reuses this worktree; nothing restarts from zero.
   */
  private async overBudgetIterate(state: NextStepState): Promise<Instruction | null> {
    const { ctx, deps } = this;
    if (!state.developerSpawnedAt || state.iteration >= state.maxIterations) return null;
    const elapsedMin = Math.round(
      (ctx.now().getTime() - Date.parse(state.developerSpawnedAt)) / 60000,
    );
    const budget = developerBudgetMinutes(ctx.env);
    if (!(elapsedMin > budget)) return null;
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
    return this.spawnDeveloper(
      state,
      file,
      built.model && built.modelArm !== 'default' ? built.model : undefined,
    );
  }

  private async onDeveloper(state: NextStepState, text: string): Promise<Instruction> {
    const { ctx } = this;
    delete state.pending;
    refreshClaimHeartbeat(ctx, state.taskIdLower, '06-dev-done');
    if (checkCancelSignal(ctx, state.taskIdLower, state.taskId)) {
      return this.fail(
        state,
        'aborted',
        'cancelled by operator signal at step boundary (AISDLC-481)',
      );
    }
    const parsed = await parseDeveloperReturn({ developerReturn: extractJson(text) });
    if (!parsed.ok || !parsed.developer) {
      await this.rollbackStatus(state);
      const reason = parsed.reason ?? 'developer subagent failed';
      return this.fail(
        state,
        parsed.contractViolation ? 'developer-json-contract-violated' : 'developer-failed',
        `${reason}. Worktree preserved at ${state.worktreePath}. To clean up: /ai-sdlc cleanup ${state.taskId}`,
        { developer: parsed.developer ?? null },
      );
    }
    const gate = await runVerifyGate(ctx, this.deps, state, parsed.developer);
    if (gate.kind === 'halt') return gate.instruction;
    if (gate.kind === 'fix') return this.spawnDeveloper(state, gate.file, gate.model);
    state.developer = gate.developer;
    this.recordDeveloperResponse(state);
    const overBudget = await this.overBudgetIterate(state);
    if (overBudget) return overBudget;
    if (state.developerRoundPending) {
      // AISDLC-1053: the ordered round ran. Clear the flag so a later resume of this manifest
      // takes the normal path, then pick the review from the new patch id (delta, or full).
      delete state.developerRoundPending;
      consumeDeveloperRound(join(state.workDir, '.ai-sdlc', 'dispatch'), state.taskId);
      state.resumeReview = await decideResumeReview(ctx, state.worktreePath);
      ctx.logger.info(`[resume] ${state.resumeReview.note}`);
    }
    return this.review(state);
  }

  private recordRound(state: NextStepState): void {
    recordRound(state);
  }

  private recordDeveloperResponse(state: NextStepState): void {
    recordDeveloperResponseOf(state);
  }

  private async rollbackStatus(state: NextStepState): Promise<void> {
    await rollbackStatus(this.ctx, state);
  }

  // ── review ────────────────────────────────────────────────────────

  private async review(
    state: NextStepState,
    opts: { noStaged?: boolean } = {},
  ): Promise<Instruction> {
    const { ctx, deps } = this;
    state.reviewRound += 1;
    const prep = await deps.prepareReview(ctx, state, state.reviewRound, opts);
    if (prep.kind === 'abort') return this.fail(state, 'aborted', prep.reason);
    state.review = prep.review;
    state.reviewRound = prep.review.round;
    state.classifierLine = prep.classifierLine;
    if (prep.kind === 'nothing-to-spawn') {
      state.verdict = await aggregateRound(prep.verdicts, prep.review.harnessNote);
      await attachVerdictRecordDraft(ctx, state, state.verdict);
      if (!prep.review.staged) await enforceReviewerCoverage(ctx, state, state.verdict);
      return this.afterVerdict(state);
    }
    refreshClaimHeartbeat(ctx, state.taskIdLower, '07-reviewers-running');
    return this.spawnReviewers(state, prep.review);
  }

  private spawnReviewers(state: NextStepState, review: ReviewRoundState): Instruction {
    const { ctx } = this;
    const instruction = buildSpawnReviewers(ctx, state, review);
    state.review = review;
    state.phase = 'awaiting-reviewers';
    state.pending = instruction;
    this.save(state);
    return instruction;
  }

  private async onReviewers(state: NextStepState, text: string): Promise<Instruction> {
    const { ctx, deps } = this;
    let reports: ReviewerReport[];
    try {
      reports = parseReviewReports(extractJson(text));
    } catch (err) {
      return this.fixReport(
        state,
        `reviewer result is not valid JSON (${(err as Error).message})`,
        state.review?.staged && state.review.staged.stage !== 'security'
          ? STAGED_REPORT_SHAPE
          : REPORT_SHAPE,
      );
    }
    if (state.review?.staged && state.review.staged.stage !== 'security') {
      return this.onStagedStage(state, reports);
    }
    const fin = await deps.finalizeReview(ctx, state, reports);
    if (!fin.ok) {
      if (fin.rerun && state.review) return this.spawnReviewers(state, state.review);
      return fin.recoverable
        ? this.fixReport(state, fin.reason)
        : this.fail(state, 'aborted', fin.reason);
    }
    delete state.pending;
    delete state.reportRetries;
    for (const w of fin.warnings) ctx.logger.warn(w);
    state.verdict = fin.verdict;
    this.recordRound(state);
    refreshClaimHeartbeat(ctx, state.taskIdLower, '07c-leaves-emitted');
    if (checkCancelSignal(ctx, state.taskIdLower, state.taskId)) {
      return this.fail(
        state,
        'aborted',
        'cancelled by operator signal at step boundary (AISDLC-481)',
      );
    }
    return this.afterVerdict(state);
  }

  /** One model call of the staged review (RFC-0052) came back. */
  private async onStagedStage(
    state: NextStepState,
    reports: ReviewerReport[],
  ): Promise<Instruction> {
    const { ctx } = this;
    const artifactsDir =
      ctx.env.ARTIFACTS_DIR || defaultArtifactsDir(resolveProjectRoot(state.worktreePath));
    const next = await advanceStagedRound(ctx, state, reports, artifactsDir);
    if (next.kind === 'fix') return this.fixReport(state, next.reason, STAGED_REPORT_SHAPE);
    if (next.kind === 'abort') return this.fail(state, 'aborted', next.reason);
    delete state.reportRetries;
    if (next.kind === 'fallback') {
      ctx.logger.warn(
        `staged review fell back to the three-reviewer set (${next.reason}); see cli-staged-review status`,
      );
      delete state.pending;
      return this.review(state, { noStaged: true });
    }
    return this.spawnReviewers(state, next.review);
  }

  private async fixReport(
    state: NextStepState,
    reason: string,
    replyShape: string = REPORT_SHAPE,
  ): Promise<Instruction> {
    return fixReportOrFail(this.ctx, state, reason, replyShape);
  }

  /** Gate decision (Step 8) then Step 9 iteration or Step 10.5 + ship. */
  private async afterVerdict(state: NextStepState): Promise<Instruction> {
    const { ctx, deps } = this;
    const verdict = state.verdict!;
    if (verdict.decision === 'APPROVED') {
      const lease = deps.leasePreflight(ctx, state);
      if (lease.status === 'refused') {
        if (lease.blocking) return this.fail(state, 'aborted', lease.message);
        ctx.logger.warn(lease.message);
      }
      if (!state.postRebaseReviewed) {
        const rebase = await deps.preSignRebase(ctx, state);
        if (rebase.kind === 'failed') return this.fail(state, 'aborted', rebase.reason);
        if (rebase.kind === 'changed') {
          // The rebase moved content inside our files: the approval no longer binds.
          state.postRebaseReviewed = true;
          ctx.logger.progress(
            'step-10.5',
            `rebased; contentHash changed (${rebase.before} -> ${rebase.after}); re-running reviewers (1 round)`,
          );
          return this.review(state);
        }
      }
      refreshClaimHeartbeat(ctx, state.taskIdLower, '10-signing');
      return this.finish(state, false);
    }

    if (state.iteration < state.maxIterations) {
      state.iteration += 1;
      state.postRebaseReviewed = false;
      const built = await deps.buildDeveloperPrompt({
        ...(state.fixesPr !== undefined ? { fixesPr: state.fixesPr } : {}),
        taskId: state.taskId,
        task: state.task,
        branch: state.branch,
        worktreePath: state.worktreePath,
        iteration: state.iteration,
        reviewerFeedback: formatFeedback(verdict.verdicts),
        sourceKind: 'backlog',
        ...state.unreadResume,
      });
      delete state.unreadResume;
      const file = writeRunFile(ctx, `developer-prompt-${state.iteration}.md`, built.prompt);
      return this.spawnDeveloper(
        state,
        file,
        built.model && built.modelArm !== 'default' ? built.model : undefined,
      );
    }
    // Iteration cap reached: open the PR anyway, flagged for a human.
    state.needsHumanAttention = true;
    return this.finish(state, true);
  }

  // ── terminal states ───────────────────────────────────────────────

  private async finish(state: NextStepState, needsHuman: boolean): Promise<Instruction> {
    state.needsHumanAttention = needsHuman;
    const result = await this.deps.ship(this.ctx, state);
    state.phase = result.action === 'done' ? 'done' : 'aborted';
    state.result = result;
    delete state.pending;
    this.save(state);
    return result;
  }

  private async fail(
    state: NextStepState,
    outcome: StopInstruction['outcome'],
    reason: string,
    opts: { persist?: boolean; developer?: NextStepState['developer'] } = {},
  ): Promise<StopInstruction> {
    return failRun(this.ctx, state, outcome, reason, opts);
  }

  private save(state: NextStepState): void {
    writeState(this.ctx.statePath, state);
  }
}

/**
 * Pull the JSON object out of an agent's final message. Agents sometimes wrap
 * the envelope in prose or a code fence; take the outermost `{...}` / `[...]`.
 * Text that holds no JSON is returned unchanged so the caller reports it.
 */
export function extractJson(text: string): string {
  const trimmed = text.trim();
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    // fall through to extraction
  }
  const open = trimmed.search(/[{[]/);
  if (open === -1) return trimmed;
  const closer = trimmed[open] === '{' ? '}' : ']';
  const close = trimmed.lastIndexOf(closer);
  return close > open ? trimmed.slice(open, close + 1) : trimmed;
}
