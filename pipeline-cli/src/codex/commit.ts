/**
 * The commit step of a Codex run (RFC-0074, AISDLC-1920). The developer cannot
 * commit inside its sandbox, so the pipeline commits its files, with the git
 * hooks on, from outside it.
 *
 * The hooks run files the developer could have changed. Claude Code has the
 * same limit.
 *
 * @module codex/commit
 */

import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

import { readBlockedPaths } from '../hierarchy/auto-brief.js';
import { matchesAnyGlob } from '../pipeline/ast-gate.js';
import type { Runner } from '../runtime/exec.js';
import { buildCommitMessage, loadCommitSettings } from '../steps/commit-message.js';

export interface CommitInput {
  runner: Runner;
  env: NodeJS.ProcessEnv;
  /** Main checkout. */
  workDir: string;
  worktreePath: string;
  taskId: string;
  title: string;
  /** Files the developer says it changed. */
  claimed: readonly string[];
  /** Content of `<worktree>/.git` before the developer ran. */
  gitPointer: string;
  /** Branch point of the work; a HEAD past it already holds a commit of this task. */
  runBase?: string;
  /** {@link blockedChanges} from before the developer ran. */
  blockedBefore?: ReadonlyMap<string, string>;
  messageFile: string;
  writeMessage: (path: string, text: string) => void;
}

export type CommitResult =
  | { ok: true; sha: string; files: string[] }
  /** `refusedCommit`: `git commit` itself failed, most likely a hook; the developer can fix that. */
  | { ok: false; reason: string; refusedCommit?: boolean };

/** The `.git` pointer file of a linked worktree; empty when unreadable. */
export function readGitPointer(worktreePath: string): string {
  try {
    return readFileSync(join(worktreePath, '.git'), 'utf-8');
  } catch {
    return '';
  }
}

/** realpath of the deepest existing ancestor of `p`, with the missing tail re-joined. */
function realish(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    const up = dirname(p);
    return up === p ? p : join(realish(up), basename(p));
  }
}

const within = (root: string, p: string): boolean => p === root || p.startsWith(root + sep);

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Paths that leave the worktree, by their name or through a symlink. */
export function outsidePaths(worktreePath: string, paths: readonly string[]): string[] {
  const root = realish(resolve(worktreePath));
  return paths.filter((p) => {
    const abs = resolve(root, p);
    let isLink = false;
    try {
      isLink = lstatSync(abs).isSymbolicLink();
    } catch {
      // deleted or never there
    }
    if (!within(root, abs)) return !within(root, realish(abs));
    return !within(root, isLink ? realish(abs) : join(realish(dirname(abs)), basename(abs)));
  });
}

/** `git status --porcelain -z`: every changed path, both sides of a rename. */
function changedPaths(porcelain: string): string[] {
  const fields = porcelain.split('\0').filter(Boolean);
  const paths: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]!;
    paths.push(field.slice(3));
    if (/[RC]/.test(field.slice(0, 2))) paths.push(fields[++i]!);
  }
  return paths;
}

/** A digest of what is at `path` now: a file, a link or nothing. */
function digest(path: string): string {
  try {
    if (lstatSync(path).isSymbolicLink()) return `link:${readlinkSync(path)}`;
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return 'gone';
  }
}

/** Matches paths of the worktree against `blockedPaths` of the main checkout. */
function blockedMatcher(workDir: string): (path: string) => boolean {
  const globs = readBlockedPaths(workDir).map((g) => g.toLowerCase());
  return (path) => matchesAnyGlob(path.toLowerCase(), globs);
}

const STATUS = ['status', '--porcelain', '-z', '--untracked-files=all'];

/** The changed paths of `blockedPaths`, each with a digest of its content. */
export async function blockedChanges(
  runner: Runner,
  env: NodeJS.ProcessEnv,
  workDir: string,
  worktreePath: string,
): Promise<Map<string, string>> {
  const status = await runner('git', STATUS, { cwd: worktreePath, env, allowFailure: true });
  const paths = status.code === 0 ? changedPaths(status.stdout) : [];
  return new Map(
    paths.filter(blockedMatcher(workDir)).map((p) => [p, digest(join(worktreePath, p))]),
  );
}

export async function commitDeveloperWork(input: CommitInput): Promise<CommitResult> {
  const { runner, env, worktreePath: wt } = input;
  const git = (args: string[], cwd = wt, timeout = 60_000) =>
    runner('git', args, { cwd, env, allowFailure: true, timeout });
  const refuse = (reason: string): CommitResult => ({ ok: false, reason: `commit: ${reason}` });

  if (!input.gitPointer || readGitPointer(wt) !== input.gitPointer) {
    return refuse(`the .git file of ${wt} changed while the developer ran`);
  }
  const claimedOutside = outsidePaths(wt, input.claimed);
  if (claimedOutside.length > 0) {
    return refuse(`path outside the worktree: ${claimedOutside.join(', ')}`);
  }

  const preCommit = async (dir: string): Promise<boolean> => {
    const r = await git(['rev-parse', '--git-path', 'hooks'], dir);
    return r.code === 0 && isExecutable(join(resolve(dir, r.stdout.trim()), 'pre-commit'));
  };
  if ((await preCommit(input.workDir)) && !(await preCommit(wt))) {
    return refuse('the worktree has no pre-commit hook, though the main checkout has one');
  }

  const status = await git(STATUS);
  if (status.code !== 0) return refuse(`git status failed: ${status.stderr.trim()}`);
  // The task file carries the pipeline's own status flip; the finalize step commits it.
  const own = new RegExp(`^backlog/tasks/${input.taskId}[ -]`, 'i');
  const changed = changedPaths(status.stdout).filter((p) => p !== '.active-task' && !own.test(p));
  const isBlocked = blockedMatcher(input.workDir);
  const touched = changed.filter(
    (p) => isBlocked(p) && input.blockedBefore?.get(p) !== digest(join(wt, p)),
  );
  if (touched.length > 0) return refuse(`path in blockedPaths: ${touched.join(', ')}`);
  // An unchanged blocked path is the pipeline's own file: it is not the developer's to commit.
  const files = changed.filter((p) => !isBlocked(p));
  if (files.length === 0) {
    // A later round may leave the tree unchanged: the work of this run is already committed.
    const head = await git(['rev-parse', 'HEAD']);
    const sha = head.stdout.trim();
    if (input.runBase && head.code === 0 && sha !== input.runBase) return { ok: true, sha, files };
    return refuse('the change is empty');
  }
  const outside = outsidePaths(wt, files);
  if (outside.length > 0) return refuse(`path outside the worktree: ${outside.join(', ')}`);

  const added = await git(['--literal-pathspecs', 'add', '-A', '--', ...files]);
  if (added.code !== 0) return refuse(`git add failed: ${added.stderr.trim()}`);
  const subject = /^\w+(\([^)]*\))?!?: /.test(input.title) ? input.title : `feat: ${input.title}`;
  // commitlint refuses a header over 100 characters.
  const suffix = ` (${input.taskId})`;
  const header = `${subject.slice(0, 100 - suffix.length).trimEnd()}${suffix}`;
  input.writeMessage(
    input.messageFile,
    buildCommitMessage(loadCommitSettings(input.workDir), header),
  );
  const commit = await git(['commit', '-F', input.messageFile], wt, 15 * 60_000);
  if (commit.code !== 0) {
    // Unstage, or the next round cannot add a removed path or the source of a rename again.
    await git(['--literal-pathspecs', 'reset', '-q', '--', ...files]);
    const tail = `${commit.stdout}\n${commit.stderr}`.trim().split('\n').slice(-40).join('\n');
    return { ok: false, refusedCommit: true, reason: `commit: git commit failed:\n${tail}` };
  }
  const head = await git(['rev-parse', 'HEAD']);
  if (head.code !== 0) return refuse('the commit id cannot be read');
  return { ok: true, sha: head.stdout.trim(), files };
}
