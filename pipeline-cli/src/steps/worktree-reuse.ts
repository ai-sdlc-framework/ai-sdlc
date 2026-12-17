/**
 * Ready a kept worktree for another round (AISDLC-1646). The sweep removes
 * `node_modules` and build output from delivered worktrees, so every path that
 * runs in an existing one (rebase, conflict resolution, playbook repair) puts
 * them back first, and refreshes `.active-task` so the sweep leaves the worktree
 * alone while the round runs.
 *
 * @module steps/worktree-reuse
 */

import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { now } from '../clock.js';
import type { Runner } from '../runtime/exec.js';
import { ensureWorkspaceBuilt } from './ensure-workspace-built.js';
import { restoreWorktreeDependencies } from './hooks-check.js';

export interface PrepareWorktreeResult {
  /** True when `pnpm install` ran. */
  installed: boolean;
  /** Why the build failed; absent when it passed or was not needed. */
  buildFailure?: string;
}

function refreshSentinel(worktreePath: string, taskId: string): void {
  const path = join(worktreePath, '.active-task');
  if (existsSync(path) && readFileSync(path, 'utf-8').trim() !== '') {
    const at = now();
    utimesSync(path, at, at);
  } else {
    writeFileSync(path, `${taskId.toLowerCase()}\n`);
  }
}

/**
 * The sentinel is refreshed before the install so a concurrent sweep cannot
 * remove what is being restored.
 * @throws when the worktree is missing or the install fails.
 */
export async function prepareWorktreeForReuse(
  runner: Runner,
  worktreePath: string,
  taskId: string,
): Promise<PrepareWorktreeResult> {
  refreshSentinel(worktreePath, taskId);
  const installed = await restoreWorktreeDependencies(runner, worktreePath);
  if (!existsSync(join(worktreePath, 'node_modules'))) return { installed };
  const build = await ensureWorkspaceBuilt(worktreePath, { runner });
  return { installed, ...(build.ok ? {} : { buildFailure: build.reason }) };
}
