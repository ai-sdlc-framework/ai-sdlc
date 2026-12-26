/**
 * First `next-step` call: Steps 0-5 of the pipeline, all deterministic.
 *
 *   0/0.5 parent: asserted clean under dispatch; self-heal, sweep, untracked sync,
 *         debris prune inline when standalone (AISDLC-981)
 *   1    validate the backlog task, dependency pre-flight (AISDLC-117)
 *   2-4  branch name, worktree (+ hooks check, AISDLC-693), In Progress + sentinel
 *   5    developer prompt (written to a file for the model to hand to the agent)
 *
 * @module next-step/init
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeBranchName, resolveTargetBranch } from '../steps/02-compute-branch.js';
import { PUSH_NON_FAST_FORWARD_CAUSE } from '../hierarchy/playbook.js';
import { consumeRebaseOntoMain, readInflightManifest } from '../dispatch/board.js';
import { DEPENDENCY_BLOCKED_CAUSE } from '../dispatch/complete.js';
import { formatResumeFeedback } from '../dispatch/resume.js';
import { resolveResumeBranch } from './resume-branch.js';
import { readyFixBranch, resolveFixTarget, syncFixWorktree } from './fixes-pr.js';
import { setupWorktree } from '../steps/03-setup-worktree.js';
import { beginTask, patchFrontmatterStatus } from '../steps/04-flip-status.js';
import { cleanupTask } from '../steps/13-cleanup.js';
import { buildDeveloperPrompt } from '../steps/05-build-dev-prompt.js';
import { assertParentClean, parentUpkeepMode, runParentUpkeep } from '../steps/00-parent-upkeep.js';
import { findTaskFile, validateTask } from '../steps/01-validate.js';
import type { NextStepContext } from './types.js';
import type { TaskSpec } from '../types.js';

export interface InitSuccess {
  ok: true;
  branch: string;
  worktreePath: string;
  task: TaskSpec;
  fromStatus: string;
  promptFile: string;
  model?: string;
  /** True when the task re-entered an existing branch or worktree (AISDLC-947). */
  resumed?: boolean;
  /** AISDLC-1053: the manifest orders a developer round despite an unchanged patch id. */
  developerRound?: boolean;
  /** AISDLC-1715: the manifest's resume feedback, for a developer spawned later in the round. */
  resume?: ResumePromptOptions;
  /** AISDLC-1717: the open PR this task fixes; the run pushes to it and creates none. */
  fixesPr?: number;
  /** AISDLC-1788: the remote branch head at Step 3 of a conflict round; the lease is pinned to it. */
  leaseHead?: string;
}

/** The resume fields of the developer prompt. */
export interface ResumePromptOptions {
  resumeFeedback: string;
  resumePrNumber?: number;
  resolveConflict?: true;
}

export interface InitFailure {
  ok: false;
  reason: string;
  /** Cause code for the stop instruction (e.g. `parent-dirty`). */
  cause?: string;
}

/** Read the `status:` frontmatter value, defaulting to `To Do`. */
export function statusOf(task: TaskSpec): string {
  return task.status?.trim() || 'To Do';
}

/** Write a prompt (or any scratch text) under the run's files directory. */
export function writeRunFile(ctx: NextStepContext, name: string, content: string): string {
  mkdirSync(ctx.filesDir, { recursive: true });
  const file = join(ctx.filesDir, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

export async function initTask(
  ctx: NextStepContext,
  taskId: string,
): Promise<InitSuccess | InitFailure> {
  const { workDir, runner } = ctx;

  // Steps 0 / 0.5 — the parent belongs to the dispatch tick (AISDLC-981): under a
  // hierarchy session only assert it; standalone (or AI_SDLC_PARENT_UPKEEP=inline)
  // run the repairs here.
  if (parentUpkeepMode(ctx.env) === 'inline') {
    const upkeep = await runParentUpkeep({
      workDir,
      runner,
      pluginScriptsDir: ctx.pluginScriptsDir,
      exists: ctx.exists,
      logger: ctx.logger,
    });
    if (!upkeep.ok) return { ok: false, reason: upkeep.reason };
  } else {
    const parent = await assertParentClean(workDir, runner);
    if (!parent.ok) {
      return {
        ok: false,
        reason: parent.reason,
        ...(parent.cause ? { cause: parent.cause } : {}),
      };
    }
  }

  // AISDLC-849: decide resume before validating, so a task file the dev already
  // moved to backlog/completed/ is found instead of refused. A fresh task still
  // validates against backlog/tasks/ only.
  const known = await resolveResumeBranch(ctx, taskId);
  const knownWorktree = join(workDir, '.worktrees', taskId.toLowerCase());
  const priorWork = known !== undefined || existsSync(join(knownWorktree, '.git'));

  // AISDLC-1015: a manifest `resume` block claims a previous attempt left a branch. When
  // it did not, refuse in one line naming the manifest field instead of failing deep in Step 3.
  if (known?.source === 'manifest' && !(await hasExistingWork(ctx, known.branch, knownWorktree))) {
    return {
      ok: false,
      reason:
        `${taskId}: inflight/${taskId}.dispatch.json has a \`resume\` block but its branch ` +
        `'${known.branch}' (field \`branch\`) exists neither locally nor on origin, and the task ` +
        `has no worktree; the task never ran. Remove the \`resume\` block (cli-dispatch dequeue, ` +
        `then enqueue again without it) or correct \`branch\`.`,
    };
  }

  // Step 1 — validate.
  let validation = await validateTask({ taskId, workDir, ...(priorWork ? { resume: true } : {}) });
  if (!validation.ok && priorWork && validation.reason === `no task file for ${taskId}`) {
    // The Done move lives on the branch, not in the parent checkout.
    validation = await validateTask({ taskId, workDir: knownWorktree, resume: true });
  }
  if (!validation.ok || !validation.task) {
    return { ok: false, reason: validation.reason ?? 'validation failed' };
  }
  const task = validation.task;

  // Step 1.5 — dependency pre-flight. Fail-closed: a broken cli-deps aborts too.
  const preflight = await runner(
    'node',
    [join(ctx.cliBinDir, 'cli-deps.mjs'), 'preflight', taskId, '--work-dir', workDir],
    { cwd: workDir, allowFailure: true, timeout: 120_000 },
  );
  if (preflight.code !== 0) {
    return {
      ok: false,
      // AISDLC-1450: the executor's `complete --cause` returns the task to the queue and escalates.
      cause: DEPENDENCY_BLOCKED_CAUSE,
      reason:
        `dependency preflight failed for ${taskId}: ${(preflight.stderr || preflight.stdout).trim()}\n` +
        `To inspect the dispatch-ready frontier: node ${join(ctx.cliBinDir, 'cli-deps.mjs')} frontier --format table`,
    };
  }

  // Steps 2-4.
  const inflightManifest = readInflightManifest(join(workDir, '.ai-sdlc', 'dispatch'), taskId);
  // AISDLC-1717: a task that fixes a PR runs on that PR's head branch, or not at all.
  const fixesPr = inflightManifest?.fixesPr;
  let fixBranch: string | undefined;
  if (fixesPr !== undefined) {
    const target = await resolveFixTarget(ctx, taskId, task, fixesPr);
    if (!target.ok) return target;
    fixBranch = target.branch;
    if (!existsSync(join(knownWorktree, '.git'))) {
      const keep = known?.source === 'manifest';
      const refusal = await readyFixBranch(ctx, taskId, fixBranch, knownWorktree, keep);
      if (refusal) return { ok: false, reason: refusal };
    }
  }

  // AISDLC-762.2: on a resume the branch is read from the manifest, the PR or the
  // worktree; the title-derived name is computed only for a fresh task.
  const recorded = fixBranch ?? known?.branch;
  const branch =
    recorded !== undefined
      ? { branch: recorded, worktreePath: knownWorktree }
      : await computeBranchName({ taskId, task, workDir });
  // The target PR's branch always exists, so only this task's own worktree or manifest
  // resume counts as earlier work on a fix task.
  const resume =
    fixesPr !== undefined
      ? priorWork
      : known
        ? true
        : await hasExistingWork(ctx, branch.branch, branch.worktreePath);
  // Step 3 re-enters an existing branch; Step 4 tolerates an already-completed task file.
  const reenter = resume || fixesPr !== undefined;
  if (fixesPr !== undefined) {
    ctx.logger.info(`[Step 3] fixing PR #${fixesPr} on its branch ${branch.branch}`);
  } else if (known) {
    ctx.logger.info(`[Step 3] resuming ${branch.branch} (source: ${known.source})`);
  } else if (resume) {
    ctx.logger.info(`[Step 3] ${branch.branch} already exists: resuming it (source: recomputed)`);
  }
  await setupWorktree({
    taskId,
    branch: branch.branch,
    worktreePath: branch.worktreePath,
    workDir,
    runner,
    ...(reenter ? { resume: true } : {}),
  });
  if (fixesPr !== undefined) {
    const behind = await syncFixWorktree(ctx, taskId, branch.branch, branch.worktreePath);
    if (behind) return { ok: false, reason: behind };
  }
  // AISDLC-1788: in a conflict round the developer rebases, so the push needs the lease. Pin it
  // to the remote head as it is now, before anything rewrites the branch.
  const resolveConflict =
    resume && fixesPr === undefined && inflightManifest?.resume?.resolveConflict === true;
  let leaseHead: string | undefined;
  if (resolveConflict) {
    const pinned = await pinRemoteHead(ctx, taskId, branch.branch, branch.worktreePath);
    if (!pinned.ok) return pinned;
    leaseHead = pinned.head;
  }
  // AISDLC-1751: main is green again. Rebase here, so the round verifies on the repaired main;
  // the developer of a resumed round does not rebase (AISDLC-1227).
  if (resume && !resolveConflict && inflightManifest?.resume?.rebaseOntoMain === true) {
    const git = (args: string[]) =>
      runner('git', args, { cwd: branch.worktreePath, allowFailure: true, timeout: 120_000 });
    const fetched = await git(['fetch', 'origin', 'main']);
    const rebased =
      fetched.code === 0 ? await git(['rebase', '--autostash', 'origin/main']) : fetched;
    if (rebased.code !== 0) {
      await git(['rebase', '--abort']);
      return {
        ok: false,
        cause: 'rebase-conflict',
        reason: `${taskId}: rebasing ${branch.branch} onto origin/main failed: ${(rebased.stderr || rebased.stdout).trim()}`,
      };
    }
    // `--autostash` exits 0 when re-applying the stash conflicts.
    const unmerged = await git(['diff', '--name-only', '--diff-filter=U']);
    if (unmerged.code !== 0 || unmerged.stdout.trim()) {
      return {
        ok: false,
        cause: 'rebase-conflict',
        reason: `${taskId}: uncommitted changes of ${branch.branch} conflict with origin/main (they are kept in the stash): ${(unmerged.stdout || unmerged.stderr).trim()}`,
      };
    }
    consumeRebaseOntoMain(join(workDir, '.ai-sdlc', 'dispatch'), taskId);
  }
  // The target branch may predate the task file; Step 4 copies it into the worktree then.
  const parentTaskFile = fixesPr !== undefined ? findTaskFile(taskId, workDir) : null;
  await beginTask({
    taskId,
    worktreePath: branch.worktreePath,
    workDir,
    sourceKind: 'backlog',
    ...(reenter ? { resume: true } : {}),
    ...(parentTaskFile ? { taskFilePathOverride: parentTaskFile } : {}),
  });

  const manifestResume = inflightManifest?.resume;
  const developerRound = resume && manifestResume?.developerRound === true;
  // AISDLC-1715: every developer of a resumed task reads the feedback, not only an ordered round.
  // The push-only instruction is for the executor, so a developer never sees it.
  const resumePrompt: ResumePromptOptions | undefined =
    resume && manifestResume
      ? {
          resumeFeedback: formatResumeFeedback({ ...manifestResume, resumeMode: undefined }),
          ...(manifestResume.prNumber !== undefined
            ? { resumePrNumber: manifestResume.prNumber }
            : {}),
          ...(resolveConflict ? { resolveConflict: true as const } : {}),
        }
      : undefined;

  let built: Awaited<ReturnType<typeof buildDeveloperPrompt>>;
  let promptFile: string;
  try {
    // Step 5 — developer prompt, iteration 1.
    built = await buildDeveloperPrompt({
      taskId,
      task,
      branch: branch.branch,
      worktreePath: branch.worktreePath,
      iteration: 1,
      sourceKind: 'backlog',
      ...resumePrompt,
      ...(fixesPr !== undefined ? { fixesPr } : {}),
      ...(!resume && inflightManifest?.note ? { plannerNote: inflightManifest.note } : {}),
    });
    promptFile = writeRunFile(ctx, 'developer-prompt-1.md', built.prompt);
  } catch (err) {
    await rollbackBegun(taskId, task, branch.worktreePath);
    throw err;
  }
  return {
    ok: true,
    branch: branch.branch,
    worktreePath: branch.worktreePath,
    task,
    fromStatus: statusOf(task),
    promptFile,
    ...(resume ? { resumed: true } : {}),
    ...(developerRound ? { developerRound: true } : {}),
    ...(resumePrompt ? { resume: resumePrompt } : {}),
    ...(fixesPr !== undefined ? { fixesPr } : {}),
    ...(leaseHead ? { leaseHead } : {}),
    ...(built.model && built.modelArm !== 'default' ? { model: built.model } : {}),
  };
}

/**
 * AISDLC-1788 — the head of `branch` on origin, for the lease of a conflict round. Refused when
 * it holds work this worktree never had (by patch id, or as an earlier local tip), because the
 * rebased branch would overwrite it. No head when origin has no such branch.
 */
async function pinRemoteHead(
  ctx: NextStepContext,
  taskId: string,
  branch: string,
  worktreePath: string,
): Promise<{ ok: true; head?: string } | InitFailure> {
  const git = (args: string[]) =>
    ctx.runner('git', args, { cwd: worktreePath, allowFailure: true, timeout: 60_000 });
  const unread = (why: string): InitFailure => ({
    ok: false,
    reason: `${taskId}: the remote head of ${branch} could not be read for the push lease: ${why.trim()}`,
  });
  const ls = await git(['ls-remote', '--exit-code', 'origin', `refs/heads/${branch}`]);
  if (ls.code === 2) return { ok: true };
  const head = ls.stdout.split(/\s/)[0] ?? '';
  if (ls.code !== 0 || !head) return unread(ls.stderr || ls.stdout);
  const fetched = await git(['fetch', 'origin', resolveTargetBranch(ctx.workDir), branch]);
  if (fetched.code !== 0) return unread(fetched.stderr || fetched.stdout);
  const target = `origin/${resolveTargetBranch(ctx.workDir)}`;
  const cherry = await git(['cherry', 'HEAD', head, target]);
  if (cherry.code === 0 && !/^\+/m.test(cherry.stdout)) return { ok: true, head };
  const tips = await git(['log', '-g', '--format=%H', `refs/heads/${branch}`, '--']);
  if (tips.code === 0 && tips.stdout.split('\n').includes(head)) return { ok: true, head };
  return {
    ok: false,
    cause: PUSH_NON_FAST_FORWARD_CAUSE,
    reason:
      `${taskId}: origin/${branch} (${head.slice(0, 7)}) holds commits the worktree ${worktreePath} ` +
      `does not have; nothing was rebased or pushed. Bring them into the worktree, then run the task again`,
  };
}

/**
 * AISDLC-762.1 — the task's worktree or branch (local, or pushed to origin)
 * already exists: this is a resume (a dispatch resume, an iterate-needed or
 * failed round, or a zero-commit leftover), so Step 3 re-enters it instead of
 * refusing. A fresh task has none of the three.
 */
async function hasExistingWork(
  ctx: NextStepContext,
  branch: string,
  worktreePath: string,
): Promise<boolean> {
  if (existsSync(join(worktreePath, '.git'))) return true;
  const { workDir, runner } = ctx;
  await runner('git', ['fetch', 'origin', '--', branch], {
    cwd: workDir,
    timeout: 30_000,
    allowFailure: true,
  });
  for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
    const r = await runner('git', ['rev-parse', '--verify', '--quiet', ref], {
      cwd: workDir,
      allowFailure: true,
    });
    if (r.code === 0) return true;
  }
  return false;
}

/** The task began (status flipped, sentinel written) but prompt building threw: undo both. */
async function rollbackBegun(taskId: string, task: TaskSpec, worktreePath: string): Promise<void> {
  try {
    const file = findTaskFile(taskId, worktreePath, { includeCompleted: true });
    if (file) {
      writeFileSync(
        file,
        patchFrontmatterStatus(readFileSync(file, 'utf8'), statusOf(task)),
        'utf8',
      );
    }
  } catch {
    // best effort; the sentinel removal below is the load-bearing part
  }
  try {
    await cleanupTask({ taskId, worktreePath });
  } catch {
    // best effort
  }
}
