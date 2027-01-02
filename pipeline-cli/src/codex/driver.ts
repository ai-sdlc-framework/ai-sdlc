/**
 * The Codex driver of `next-step` (RFC-0074, AISDLC-1920): one task from start to
 * a draft pull request, with one `codex exec` for each Codex agent.
 *
 * The developer runs in `workspace-write` in the task worktree. No review by
 * Codex counts yet: each review round goes to Claude Code, which leaves the same
 * evidence as a Claude Code run, and a read-only Codex review beside it is only
 * stored in the run folder, with the trial result of its nine proof checks
 * (AISDLC-1921). `next-step` stays the only step sequence.
 *
 * The driver runs outside every sandbox and never changes a sandbox setting of
 * Codex.
 *
 * @module codex/driver
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  checkCodexReview,
  codexProofDirs,
  instructionsHash,
  roleInstructions,
  sandboxWritableRoots,
  writeProofFile,
  type CodexStartRecord,
} from '../attestation/codex-review-proof.js';
import { nonceMarkerLiteral } from '../attestation/harness-transcript.js';
import { now as clockNow } from '../clock.js';
import {
  extractJson,
  failRun,
  readState,
  rollbackStatus,
  type NextStepDeps,
} from '../next-step/next-step.js';
import type {
  FixReportInstruction,
  Instruction,
  NextStepContext,
  SpawnDeveloperInstruction,
  SpawnReviewersInstruction,
  StopInstruction,
} from '../next-step/types.js';
import { strippedSessionEnv } from '../hierarchy/session-env.js';
import { parseExecuteArg } from '../next-step/args.js';
import { loadCodexTable, type CodexTable, type LoadTableOptions } from '../routing/load-table.js';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { resolveTargetBranch } from '../steps/02-compute-branch.js';
import { workflowNextStep } from '../workflow/execute-host.js';
import { blockedChanges, commitDeveloperWork, readGitPointer } from './commit.js';
import { runCodexAgent, runProcess, type CodexAgentResult } from './exec.js';
import { codexPreflight } from './preflight.js';

export interface CodexDriverOptions {
  task: string;
  ctx: NextStepContext;
  codexBin?: string;
  claudeBin?: string;
  /** Store a read-only Codex review beside each Claude Code review. Default true. */
  codexReviews?: boolean;
  deps?: Partial<NextStepDeps>;
  /** Runs the git commands of the commit step. */
  git?: Runner;
  /** The folders a sandboxed agent can write to, for the trial checks. */
  writableRoots?: (worktree: string) => string[];
  readBaseTable?: LoadTableOptions['readBaseTable'];
  /** The instruction cap of a run. Default {@link MAX_INSTRUCTIONS}. */
  maxInstructions?: number;
}

const MINUTE = 60_000;
/** A run is at most this many instructions; a normal one has three. */
const MAX_INSTRUCTIONS = 30;
/** The Claude Code session that only starts the reviewers and relays their reports. */
const COORDINATOR_MODEL = 'sonnet';
const API_KEY_VARIABLE = /API_KEY|^ANTHROPIC_AUTH_TOKEN$/i;

export const SANDBOXED_REASON =
  'this run was started inside a Codex sandbox, which has no network and cannot write session ' +
  'files. Run the same command from a terminal, or approve this one command to run outside the ' +
  'sandbox. Do not turn the sandbox off.';

/** Remove the API key variables, so that every child uses the signed-in subscription. */
export function removeApiKeys(env: NodeJS.ProcessEnv): void {
  for (const name of Object.keys(env)) {
    if (API_KEY_VARIABLE.test(name)) delete env[name];
  }
}

export function codexHomeOf(env: NodeJS.ProcessEnv): string {
  return env.CODEX_HOME || join(env.HOME || homedir(), '.codex');
}

/** A short name of the repository: CODEX_HOME is shared, and task ids repeat between them. */
function repoKey(workDir: string): string {
  let repo = resolve(workDir);
  try {
    repo = realpathSync(repo);
  } catch {
    // a missing folder keeps its resolved name
  }
  return createHash('sha256').update(repo).digest('hex').slice(0, 12);
}

/** Where a run keeps its state: outside everything the developer's sandbox can write. */
export function codexRunStatePath(env: NodeJS.ProcessEnv, task: string, workDir: string): string {
  const name = task.replace(/[^A-Za-z0-9.-]/g, '_');
  return join(codexHomeOf(env), 'ai-sdlc-codex-run', `${name}-${repoKey(workDir)}.json`);
}

/** Codex marks its sandboxed children; a CODEX_HOME that cannot be written says the same. */
export function insideCodexSandbox(env: NodeJS.ProcessEnv): boolean {
  if (env.CODEX_SANDBOX || env.CODEX_SANDBOX_NETWORK_DISABLED) return true;
  const probe = join(codexHomeOf(env), `.ai-sdlc-probe-${process.pid}`);
  try {
    mkdirSync(codexHomeOf(env), { recursive: true });
    writeFileSync(probe, '');
    rmSync(probe, { force: true });
    return false;
  } catch {
    return true;
  }
}

async function codexSignInProblem(run: Run): Promise<string | null> {
  const res = await runProcess(run.codexBin, ['login', 'status'], {
    cwd: run.ctx.workDir,
    env: run.childEnv,
    timeoutMs: MINUTE,
  });
  return res.code === 0 && /Logged in using ChatGPT/.test(`${res.stdout}${res.stderr}`)
    ? null
    : 'Codex has no signed-in subscription. Run `codex login` and sign in with ChatGPT; a run never uses an API key.';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Claude Code must be there, on a subscription, with the plugin whose hooks write the evidence. */
async function claudeProblem(run: Run): Promise<string | null> {
  const ask = (args: string[]) =>
    runProcess(run.claudeBin, args, {
      cwd: run.ctx.workDir,
      env: run.childEnv,
      timeoutMs: 2 * MINUTE,
    });
  const why = 'The reviews of a Codex run go to Claude Code, so none was started.';
  const auth = parseJson((await ask(['auth', 'status'])).stdout) as {
    loggedIn?: unknown;
    authMethod?: unknown;
    apiProvider?: unknown;
  } | null;
  if (!auth) return `Claude Code is not available. Install it and sign in. ${why}`;
  if (
    auth.loggedIn !== true ||
    !['claude.ai', 'oauth_token'].includes(String(auth.authMethod)) ||
    auth.apiProvider !== 'firstParty'
  ) {
    return `Claude Code has no signed-in subscription. Run \`claude auth login\`. ${why}`;
  }
  const plugins = parseJson((await ask(['plugin', 'list', '--json'])).stdout);
  const hasPlugin =
    Array.isArray(plugins) &&
    plugins.some(
      (p: { id?: unknown; enabled?: unknown } | null) =>
        String(p?.id).startsWith('ai-sdlc@') && p?.enabled === true,
    );
  return hasPlugin ? null : `Claude Code has no enabled ai-sdlc plugin. Install it. ${why}`;
}

interface Run {
  ctx: NextStepContext;
  codexBin: string;
  claudeBin: string;
  childEnv: NodeJS.ProcessEnv;
  codexHome: string;
  table: CodexTable;
  git: Runner;
  codexReviews: boolean;
  writableRoots: (worktree: string) => string[];
}

/** The run cannot go on, for a reason that is not an agent's answer. */
class DriverStop extends Error {}
/** A session file names another model: it stops the run, a stored review included. */
class WrongModel extends DriverStop {}

function modelOf(run: Run, role: string): string {
  const model = run.table.cells[role]?.['*']?.model;
  if (!model)
    throw new DriverStop(`the codex table of model-routing.yaml has no model for ${role}`);
  return model;
}

/** The plugin's instructions for a role, without frontmatter and Claude Code only text. */
function instructionsOf(run: Pick<Run, 'ctx'>, role: string): string {
  const file = join(run.ctx.pluginScriptsDir, '..', 'agents', `${role}.md`);
  return roleInstructions(readFileSync(file, 'utf-8'));
}

/**
 * The instructions of a role on the target branch. A project that does not hold
 * the plugin in its repository has only the installed plugin's. A target ref
 * that cannot be read is an error, never a reason to fall back.
 */
export async function mainInstructionsOf(
  run: Pick<Run, 'ctx' | 'git' | 'childEnv'>,
  role: string,
): Promise<string> {
  const ref = `origin/${resolveTargetBranch(run.ctx.workDir)}`;
  const path = `ai-sdlc-plugin/agents/${role}.md`;
  const git = (args: string[]) =>
    run.git('git', args, { cwd: run.ctx.workDir, env: run.childEnv, allowFailure: true });
  const found = await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (found.code !== 0) throw new Error(`the target ref ${ref} does not exist`);
  const listed = await git(['ls-tree', '--full-tree', '--name-only', ref, '--', path]);
  if (listed.code !== 0) throw new Error(`the target ref ${ref} cannot be read: ${listed.stderr}`);
  if (!listed.stdout.trim()) return instructionsOf(run, role);
  const shown = await git(['show', `${ref}:${path}`]);
  if (shown.code !== 0) throw new Error(`${path} on ${ref} cannot be read: ${shown.stderr}`);
  return roleInstructions(shown.stdout);
}

async function startCodex(
  run: Run,
  role: string,
  cwd: string,
  prompt: string,
  schema: object,
  label: string,
  env: Record<string, string>,
): Promise<CodexAgentResult> {
  const result = await runCodexAgent({
    role,
    model: modelOf(run, role),
    cwd,
    prompt,
    schema,
    label,
    runDir: run.ctx.filesDir,
    codexHome: run.codexHome,
    codexBin: run.codexBin,
    env: { ...run.childEnv, ...env },
    timeoutMs: (role === 'developer' ? 90 : 30) * MINUTE,
  });
  if (!result.ok && result.wrongModel) throw new WrongModel(result.reason);
  return result;
}

const strings = { type: 'array', items: { type: 'string' } };
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const status = { type: 'string', enum: ['passed', 'failed', 'skipped'] };

const DEVELOPER_SCHEMA = object({
  summary: { type: 'string' },
  filesChanged: strings,
  commitSha: { type: ['string', 'null'] },
  verifications: object({ build: status, test: status, lint: status, format: status }),
  acceptanceCriteriaMet: { type: 'array', items: { type: 'integer' } },
  notes: { type: 'string' },
});

const REVIEW_SCHEMA = object({
  approved: { type: 'boolean' },
  findings: {
    type: 'array',
    items: object({
      severity: { type: 'string', enum: ['critical', 'major', 'minor', 'suggestion'] },
      file: { type: 'string' },
      line: { type: 'integer' },
      message: { type: 'string' },
    }),
  },
  summary: { type: 'string' },
});

const codexNote = (worktree: string): string =>
  [
    '## This run is in Codex',
    '',
    'This section overrides every commit, rebase, push and pull request step in the text above and below.',
    '- Do not commit, push or open a pull request: `.git` is read-only and there is no network. Leave your changes in the working tree; the pipeline commits them with the git hooks on.',
    '- Report `commitSha` as null and list every file you changed in `filesChanged`.',
    `- Write nothing outside ${worktree}.`,
  ].join('\n');

const refusedNote = (reason: string): string =>
  [
    '## The commit was refused',
    '',
    'Your changes are still in the working tree. Fix what the output below names, then answer as before.',
    '',
    reason,
  ].join('\n');

/**
 * The branch point of the work: a HEAD past it holds a commit of this task, also
 * after a rerun. A fix of a pull request starts at the head on origin.
 */
async function branchPointOf(run: Run, worktree: string): Promise<string> {
  const state = readState(run.ctx.statePath)!;
  const target = state.fixesPr !== undefined ? state.branch : resolveTargetBranch(run.ctx.workDir);
  const base = await run.git('git', ['merge-base', 'HEAD', `origin/${target}`], {
    cwd: worktree,
    env: run.childEnv,
    allowFailure: true,
  });
  return base.code === 0 ? base.stdout.trim() : '';
}

/** Start the developer, commit its files and give `next-step` the real commit id. */
async function developerResult(run: Run, i: SpawnDeveloperInstruction): Promise<string> {
  const gitPointer = readGitPointer(i.cwd);
  // Files of `blockedPaths` the pipeline itself wrote before this round.
  const blockedBefore = await blockedChanges(run.git, run.childEnv, run.ctx.workDir, i.cwd);
  const prompt = [
    instructionsOf(run, 'developer'),
    codexNote(i.cwd),
    readFileSync(i.promptFile, 'utf-8'),
  ];
  // A refused commit gets one more developer round with the output of the hook.
  let refusal: string | undefined;
  for (let attempt = 0; ; attempt++) {
    const answer = await startCodex(
      run,
      'developer',
      i.cwd,
      [...prompt, ...(refusal ? [refusedNote(refusal)] : [])].join('\n\n---\n\n'),
      DEVELOPER_SCHEMA,
      `codex-developer-${i.iteration}${attempt ? '-refused' : ''}`,
      { AI_SDLC_ACTIVE_TASK_ID: i.taskId, AI_SDLC_PROJECT_ROOT: i.cwd },
    );
    if (!answer.ok) throw new DriverStop(answer.reason);
    const parsed = parseJson(extractJson(answer.message));
    // Not an envelope: next-step names the broken contract.
    if (!parsed || typeof parsed !== 'object') return answer.message;
    const developer = parsed as Record<string, unknown>;
    const state = readState(run.ctx.statePath)!;
    const commit = await commitDeveloperWork({
      runner: run.git,
      env: run.childEnv,
      workDir: run.ctx.workDir,
      worktreePath: i.cwd,
      taskId: i.taskId,
      title: state.task.title,
      claimed: Array.isArray(developer.filesChanged) ? developer.filesChanged.map(String) : [],
      gitPointer,
      runBase: await branchPointOf(run, i.cwd),
      blockedBefore,
      messageFile: join(run.ctx.filesDir, 'commit-message.txt'),
      writeMessage: (path, text) => writeFileSync(path, text),
    });
    if (!commit.ok && commit.refusedCommit && attempt === 0) {
      run.ctx.logger.warn('the commit was refused; back to the developer once');
      refusal = commit.reason;
      continue;
    }
    return JSON.stringify({
      ...developer,
      commitSha: commit.ok ? commit.sha : null,
      // An unchanged later round has no files of its own: the developer's list stays.
      ...(commit.ok && commit.files.length > 0 ? { filesChanged: commit.files } : {}),
      ...(commit.ok ? {} : { notes: [commit.reason, developer.notes].filter(Boolean).join('\n') }),
    });
  }
}

/** Ask Claude Code and return its final text. The session id is kept for a correction. */
async function askClaude(run: Run, prompt: string, resume: boolean): Promise<string> {
  const sessionFile = join(run.ctx.filesDir, 'claude-session');
  mkdirSync(run.ctx.filesDir, { recursive: true });
  const args = [
    '-p',
    '--output-format',
    'json',
    '--model',
    COORDINATOR_MODEL,
    '--add-dir',
    run.ctx.filesDir,
    '--allowedTools',
    'Agent,Read,Grep,Glob,Bash(git diff:*),Bash(git log:*),Bash(git show:*)',
    ...(resume ? ['--resume', readFileSync(sessionFile, 'utf-8')] : []),
  ];
  const res = await runProcess(run.claudeBin, args, {
    cwd: run.ctx.workDir,
    env: run.childEnv,
    input: prompt,
    timeoutMs: 60 * MINUTE,
  });
  const out = parseJson(res.stdout) as {
    result?: unknown;
    session_id?: unknown;
    is_error?: unknown;
  } | null;
  if (res.code !== 0 || !out || out.is_error === true || typeof out.result !== 'string') {
    throw new DriverStop(
      `Claude Code did not run the review (${res.code}): ${(res.stderr || res.stdout).trim().slice(-600)}`,
    );
  }
  if (typeof out.session_id === 'string') writeFileSync(sessionFile, out.session_id);
  return out.result;
}

function reviewRequest(i: SpawnReviewersInstruction): string {
  const agents = i.reviewers.map(
    (r) =>
      `- subagent_type: ${r.subagentType}${r.model ? `, model: ${r.model}` : ''}\n  prompt: ${r.bootstrapPrompt}`,
  );
  return [
    `You relay review round ${i.round} of task ${i.taskId}. Edit no file and change nothing.`,
    'Start every agent below with the Agent tool, all in one message, each with exactly this prompt:',
    agents.join('\n'),
    `Then answer with one JSON document of this shape and nothing else: ${i.replyShape}`,
    'Take every value from the agent\'s own answer and use the agentId the Agent tool returned. Never invent or soften a verdict: an agent without a readable verdict is "approved": false.',
    'Where the shape asks for "outputFile", put the agent\'s final message, verbatim, in "output" instead.',
  ].join('\n\n');
}

/**
 * Write the start record of one reviewer (AISDLC-1921). The returned function
 * runs the nine checks and stores the result as a trial: it is not part of the
 * round and no verdict record is written from it. A failure here is only logged.
 */
async function startTrial(
  run: Run,
  i: SpawnReviewersInstruction,
  role: string,
  commit: string,
  nonce: string,
): Promise<((sessionId: string, worktree: string) => void) | null> {
  const warn = (err: unknown): void =>
    run.ctx.logger.warn(
      `Codex review trial not stored: ${role}: ${err instanceof Error ? err.message : String(err)}`,
    );
  try {
    const instructions = await mainInstructionsOf(run, role);
    const dirs = codexProofDirs(run.codexHome);
    const name = `${repoKey(run.ctx.workDir)}-${i.taskId}-r${i.round}-${role}.json`;
    const recordPath = join(dirs.records, name);
    const record: CodexStartRecord = {
      role,
      commit,
      nonce,
      instructionsHash: instructionsHash(instructions),
      startedAt: clockNow().toISOString(),
      sessionId: null,
    };
    writeProofFile(recordPath, record);
    return (sessionId, worktree) => {
      try {
        writeProofFile(recordPath, { ...record, sessionId });
        const result = checkCodexReview({
          codexHome: run.codexHome,
          recordPath,
          commit,
          nonce,
          role,
          instructions,
          writableRoots: run.writableRoots(worktree),
        });
        writeProofFile(join(dirs.trials, name), result);
        const failed = result.checks.filter((c) => !c.ok).map((c) => c.detail);
        run.ctx.logger.warn(
          `Codex review trial (does not count): ${role}: ` +
            (result.passed ? 'all nine checks passed' : failed.join('; ')),
        );
      } catch (err) {
        warn(err);
      }
    };
  } catch (err) {
    warn(err);
    return null;
  }
}

/** A read-only Codex review of the same prompt. It is stored and counts for nothing. */
async function storeCodexReviews(run: Run, i: SpawnReviewersInstruction): Promise<void> {
  if (!run.codexReviews) return;
  const state = readState(run.ctx.statePath)!;
  if (state.review?.staged && state.review.staged.stage !== 'security') return;
  await Promise.all(
    i.reviewers.map(async (r) => {
      const role = r.role.replace(/-codex$/, '');
      try {
        const { headSha, nonce } = state.review!;
        const files = r.promptParts ?? [r.promptFile];
        const prompt = [
          instructionsOf(run, role),
          ...files.map((f) => readFileSync(f, 'utf-8')),
          nonceMarkerLiteral(nonce),
        ].join('\n\n---\n\n');
        const label = `codex-advisory-r${i.round}-${role}`;
        const trial = await startTrial(run, i, role, headSha, nonce);
        const answer = await startCodex(
          run,
          role,
          state.worktreePath,
          prompt,
          REVIEW_SCHEMA,
          label,
          { AI_SDLC_ACTIVE_TASK_ID: i.taskId },
        );
        if (!answer.ok) run.ctx.logger.warn(`Codex review not stored: ${answer.reason}`);
        else trial?.(answer.threadId, state.worktreePath);
      } catch (err) {
        if (err instanceof WrongModel) throw err;
        const reason = err instanceof Error ? err.message : String(err);
        run.ctx.logger.warn(`Codex review not stored: ${role}: ${reason}`);
      }
    }),
  );
}

async function perform(
  run: Run,
  instruction: SpawnDeveloperInstruction | SpawnReviewersInstruction | FixReportInstruction,
): Promise<string> {
  if (instruction.action === 'spawn-developer') return developerResult(run, instruction);
  if (instruction.action === 'fix-report') {
    return askClaude(
      run,
      `Your report could not be used: ${instruction.reason}. Do not start any agent again. Send the corrected JSON document only, of this shape: ${instruction.replyShape}`,
      true,
    );
  }
  const report = await askClaude(run, reviewRequest(instruction), false);
  await storeCodexReviews(run, instruction);
  return report;
}

const stopped = (task: string, reason: string): StopInstruction => ({
  action: 'stop',
  taskId: task,
  outcome: 'aborted',
  reason,
  prUrl: null,
  notes: reason,
});

/** Run one task. Returns the final `done` or `stop` instruction of `next-step`. */
export async function runCodexTask(options: CodexDriverOptions): Promise<Instruction> {
  const { ctx, task } = options;
  const deny = (reason: string): StopInstruction => stopped(task, reason);
  if (insideCodexSandbox(ctx.env)) return deny(SANDBOXED_REASON);
  const arg = parseExecuteArg(task);
  if (!arg.ok || arg.form !== 'backlog-task') {
    return deny(`codex-run takes a backlog task id only, not '${task}'`);
  }

  removeApiKeys(ctx.env);
  // Every review goes to Claude Code, and no bridge may start a Codex review.
  ctx.env.AI_SDLC_REVIEWER_HARNESS = 'claude';
  delete ctx.env.CODEX_SPAWN_AGENT_BIN;

  const table = loadCodexTable({
    workDir: ctx.workDir,
    ...(options.readBaseTable ? { readBaseTable: options.readBaseTable } : {}),
  });
  if (!table.ok)
    return deny(`the codex table of model-routing.yaml cannot be used: ${table.reason}`);
  const run: Run = {
    ctx,
    codexBin: options.codexBin ?? 'codex',
    claudeBin: options.claudeBin ?? 'claude',
    childEnv: strippedSessionEnv(ctx.env) as NodeJS.ProcessEnv,
    codexHome: codexHomeOf(ctx.env),
    table: table.table,
    git: options.git ?? defaultRunner,
    codexReviews: options.codexReviews !== false,
    writableRoots:
      options.writableRoots ??
      ((worktree) => sandboxWritableRoots(ctx.env, [worktree, ctx.workDir])),
  };

  const signIn = await codexSignInProblem(run);
  if (signIn) return deny(signIn);
  const claude = await claudeProblem(run);
  if (claude) return deny(claude);
  const named = new Set(
    Object.values(run.table.cells).flatMap((c) => Object.values(c).map((x) => x.model)),
  );
  const preflight = codexPreflight({
    projectDir: ctx.workDir,
    models: run.table.strength.filter((m) => named.has(m)),
    codexBin: run.codexBin,
    env: run.childEnv,
  });
  if (!preflight.ok) {
    const failed = preflight.checks.filter((c) => c.status === 'fail');
    return deny(
      `Codex preflight failed: ${failed.map((c) => `${c.detail}. Next step: ${c.nextStep}`).join('; ')}`,
    );
  }

  const prior = readState(ctx.statePath);
  if (!prior || prior.phase === 'done' || prior.phase === 'aborted') {
    rmSync(ctx.statePath, { force: true });
    rmSync(ctx.filesDir, { recursive: true, force: true });
  }
  const abort = async (reason: string): Promise<StopInstruction> => {
    const state = readState(ctx.statePath)!;
    let why = reason;
    try {
      await rollbackStatus(ctx, state);
    } catch (err) {
      const failure = err instanceof Error ? err.message : String(err);
      why = `${reason}; the task status could not be rolled back: ${failure}`;
    }
    return failRun(ctx, state, 'aborted', why);
  };
  const cap = options.maxInstructions ?? MAX_INSTRUCTIONS;
  let result: string | undefined;
  for (let n = 0; n < cap; n++) {
    const { instruction } = await workflowNextStep(
      ctx,
      { task, cli: 'codex', codexDriver: true, ...(result !== undefined ? { result } : {}) },
      options.deps,
    );
    if (instruction.action === 'done' || instruction.action === 'stop') return instruction;
    try {
      result = await perform(run, instruction);
    } catch (err) {
      return abort(err instanceof Error ? err.message : String(err));
    }
  }
  return abort(`the run did not end after ${cap} instructions`);
}
