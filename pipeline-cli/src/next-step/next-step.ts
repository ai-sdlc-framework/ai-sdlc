/**
 * The `ai-sdlc-pipeline next-step` protocol and the collaborators behind it (AISDLC-762).
 *
 * The workflow engine (`workflow/execute-host.ts`) drives the run; this module holds what
 * its step implementations share: the replaceable steps, the state file, the instruction
 * builders, the machine verify gate and the terminal stop. One call returns ONE instruction:
 *
 *   spawn-developer  hand `promptFile` to the `developer` agent
 *   spawn-reviewers  hand each prompt file to its reviewer agent, in one message
 *   done             PR exists (or the task is parked for a human)
 *   stop             cannot continue; `reason` is for the operator
 *
 * @module next-step/next-step
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
import { findTaskFile } from '../steps/01-validate.js';
import { patchFrontmatterStatus } from '../steps/04-flip-status.js';
import { cleanupTask } from '../steps/13-cleanup.js';
import {
  recordDeveloperResponse,
  recordRoundFromVerdicts,
} from '../incremental-review/review-rounds.js';
import type { DeveloperCli } from './developer-cli.js';
import { STAGED_REPORT_SHAPE } from './staged-round.js';
import { type GhIssueDeps, defaultGhIssueDeps } from './gh-issue.js';
import { initTask, writeRunFile, type InitFailure, type InitSuccess } from './init.js';
import { defaultArtifactsDir, resolveProjectRoot } from '../routing/artifacts-dir.js';
import { bootstrapPromptFor, prepareReview, type ReviewPrepareResult } from './review-prepare.js';
import {
  finalizeReview,
  type ReviewFinalizeResult,
  type ReviewerReport,
} from './review-finalize.js';
import { refreshClaimHeartbeat } from './session.js';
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
    opts?: { noStaged?: boolean; stagedSampledIn?: () => boolean },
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
 * reviewer.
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
 * stop as the result and return it.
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
