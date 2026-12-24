/**
 * AISDLC-1717 — a task with `fixesPr` runs on the target PR's head branch. This resolves that
 * branch and readies it for the task's worktree. Every refusal is final: no fallback to a new branch.
 *
 * @module next-step/fixes-pr
 */

import { existsSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { loadOperationalPolicy } from '../hierarchy/operational.js';
import { isProtectedBranch } from '../hierarchy/lease-policy.js';
import { computeBranchName } from '../steps/02-compute-branch.js';
import type { TaskSpec } from '../types.js';
import type { NextStepContext } from './types.js';

export type FixTarget = { ok: true; branch: string } | { ok: false; reason: string };

/** The target PR's head branch. A fork head and a protected head are refused. */
export async function resolveFixTarget(
  ctx: NextStepContext,
  taskId: string,
  task: TaskSpec,
  fixesPr: number,
): Promise<FixTarget> {
  let branch: string;
  try {
    // No `prHeadRef`: the manifest's copy says nothing about forks, so GitHub is asked.
    ({ branch } = await computeBranchName({
      taskId,
      task,
      workDir: ctx.workDir,
      fixesPr,
      runner: ctx.runner,
    }));
  } catch (err) {
    return { ok: false, reason: (err as Error).message };
  }
  const { protectedBranches } = loadOperationalPolicy(ctx.workDir, ctx.workDir);
  if (isProtectedBranch(branch, protectedBranches)) {
    return {
      ok: false,
      reason: `${taskId}: fixesPr #${fixesPr} refused: head branch '${branch}' is protected`,
    };
  }
  return { ok: true, branch };
}

const real = (p: string): string => (existsSync(p) ? realpathSync(p) : p);

/**
 * Make the local `branch` equal to the current head of origin's, and free it from the retained
 * worktree of an earlier task on the same PR (detached, never removed). Returns the refusal, or
 * null when Step 3 can check the branch out. With `keepLocal` (a manifest resume) local commits
 * that origin lacks are kept.
 */
export async function readyFixBranch(
  ctx: NextStepContext,
  taskId: string,
  branch: string,
  ownWorktree: string,
  keepLocal: boolean,
): Promise<string | null> {
  const git = (args: string[], cwd = ctx.workDir) =>
    ctx.runner('git', args, { cwd, allowFailure: true, timeout: 30_000 });
  const refused = (why: string): string => `${taskId}: target branch '${branch}' ${why}`;

  if ((await git(['fetch', 'origin', '--', branch])).code !== 0) {
    return refused('could not be fetched from origin');
  }
  const local = `refs/heads/${branch}`;
  const remote = `refs/remotes/origin/${branch}`;
  const hasLocal = (await git(['rev-parse', '--verify', '--quiet', local])).code === 0;
  if (hasLocal && (await git(['merge-base', '--is-ancestor', local, remote])).code !== 0) {
    if (!keepLocal) return refused('has local commits that origin does not hold');
  }

  const list = await git(['worktree', 'list', '--porcelain']);
  const holder = list.stdout
    .split(/\n\s*\n/)
    .find((block) => block.split('\n').includes(`branch ${local}`));
  const path = holder ? /^worktree (.+)$/m.exec(holder)?.[1] : undefined;
  if (path !== undefined && real(path) !== real(ownWorktree)) {
    const status = await git(['status', '--porcelain', '--untracked-files=no'], path);
    const finished =
      real(path).startsWith(real(join(ctx.workDir, '.worktrees')) + sep) &&
      !existsSync(join(path, '.active-task')) &&
      status.code === 0 &&
      status.stdout.trim() === '';
    if (!finished) return refused(`is checked out at ${path}, which is still in use`);
    if ((await git(['checkout', '--detach'], path)).code !== 0) {
      return refused(`is checked out at ${path} and could not be detached there`);
    }
  }

  if (hasLocal && !keepLocal && (await git(['update-ref', local, remote])).code !== 0) {
    return refused('could not be moved to the head on origin');
  }
  return null;
}

/**
 * Require the worktree to hold the current head of origin's `branch`: a clean tree that is only
 * behind is fast-forwarded, a diverged one is refused. Ship then needs a plain push only.
 */
export async function syncFixWorktree(
  ctx: NextStepContext,
  taskId: string,
  branch: string,
  worktree: string,
): Promise<string | null> {
  const git = (args: string[]) =>
    ctx.runner('git', args, { cwd: worktree, allowFailure: true, timeout: 30_000 });
  const refused = (why: string): string => `${taskId}: target branch '${branch}' ${why}`;
  if ((await git(['fetch', 'origin', '--', branch])).code !== 0) {
    return refused('could not be fetched from origin');
  }
  const remote = `refs/remotes/origin/${branch}`;
  if ((await git(['merge-base', '--is-ancestor', remote, 'HEAD'])).code === 0) return null;
  if ((await git(['merge-base', '--is-ancestor', 'HEAD', remote])).code !== 0) {
    return refused(`has diverged from origin in ${worktree}; rebase the local commits there`);
  }
  if ((await git(['merge', '--ff-only', remote])).code !== 0) {
    return refused(`could not be fast-forwarded in ${worktree}`);
  }
  return null;
}
