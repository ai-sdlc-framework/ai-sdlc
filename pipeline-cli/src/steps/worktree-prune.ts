/**
 * Remove the reinstallable part of a kept worktree (AISDLC-1646): `node_modules`
 * and git-ignored build output. Only paths git itself reports as ignored, whose
 * last segment names a dependency or build output, and that hold no tracked file,
 * are removed. Tracked, modified and untracked (not ignored) files are never
 * listed, so they are never touched. The caller's `mayRemove` is asked once there
 * is something to remove, right before removing it (AISDLC-1796).
 *
 * @module steps/worktree-prune
 */

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Runner } from '../runtime/exec.js';

const PRUNABLE_DIRS = [
  'node_modules',
  '.next',
  '.turbo',
  '.nuxt',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
  '__pycache__',
  '.pytest_cache',
];

/** True when an ignored path (as `git ls-files --directory` prints it) is reinstallable. */
export function isPrunablePath(path: string): boolean {
  const isDir = path.endsWith('/');
  const name = path.replace(/\/+$/, '').split('/').pop() ?? '';
  if (name === 'node_modules') return true;
  return isDir ? PRUNABLE_DIRS.includes(name) : name.endsWith('.tsbuildinfo');
}

/** Returns the worktree-relative paths removed; removes nothing when git cannot say. */
export async function pruneWorktreeOutput(
  wt: string,
  runner: Runner,
  mayRemove: () => Promise<boolean> = async () => true,
): Promise<string[]> {
  const listed = await runner(
    'git',
    ['-C', wt, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    { allowFailure: true },
  );
  if (listed.code !== 0) return [];
  const prunable: string[] = [];
  for (const path of listed.stdout.split('\0').filter((p) => p !== '' && isPrunablePath(p))) {
    const tracked = await runner('git', ['-C', wt, 'ls-files', '-z', '--', path], {
      allowFailure: true,
    });
    if (tracked.code === 0 && tracked.stdout === '') prunable.push(path);
  }
  if (prunable.length === 0 || !(await mayRemove())) return [];
  const removed: string[] = [];
  for (const path of prunable) {
    try {
      rmSync(join(wt, path), { recursive: true, force: true });
      removed.push(path);
    } catch {
      // best-effort: the next sweep retries
    }
  }
  return removed;
}
