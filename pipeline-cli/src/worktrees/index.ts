/**
 * RFC-0066 phase 1: worktree read calls as library functions (`@ai-sdlc/pipeline-cli/worktrees`).
 *
 * Every call takes the project root explicitly, writes no file and starts no `gh` process. The
 * list is read from the repository's own worktree records (`.git/worktrees/<name>/`), so it and the
 * registration check start no process. The diff calls run `git` read-only with a fixed argument
 * list, and the worktree is named by a path the list returned: a path that is not a registered
 * worktree is refused before any `git` process starts.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { DEFAULT_BOARD_DIR } from '../dispatch/board.js';
import { listLanding } from '../hierarchy/reconcile.js';
import { paginate, type Page, type PageOptions } from '../hierarchy/read.js';

export const DEFAULT_MAX_DIFF_FILES = 200;
export const DEFAULT_MAX_FILE_DIFF_BYTES = 64 * 1024;
/** A caller cannot raise either bound past these. */
export const HARD_MAX_DIFF_FILES = 1000;
export const HARD_MAX_FILE_DIFF_BYTES = 1024 * 1024;

export interface WorktreePr {
  number: number;
  /** What the scheduler's landing record says; `gh` is never asked. */
  state: 'open' | 'merged' | 'closed';
}

export interface WorktreeEntry {
  /** Canonical absolute path; pass it back to the diff calls. */
  path: string;
  /** Branch name; null for a detached HEAD. */
  branch: string | null;
  taskId: string | null;
  pr: WorktreePr | null;
  /** True for the main checkout. */
  main: boolean;
}

export interface GitResult {
  status: number | null;
  stdout: Buffer;
  /** Set when the output exceeded `maxBuffer`. */
  overflow?: boolean;
}

/** Runs `git` with a fixed argument list in `cwd`; injectable so a test can count the processes. */
export type GitRun = (args: readonly string[], cwd: string, maxBuffer: number) => GitResult;

const defaultGit: GitRun = (args, cwd, maxBuffer) => {
  const r = spawnSync('git', [...args], {
    cwd,
    maxBuffer,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  });
  const overflow = (r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOBUFS';
  return {
    status: r.status,
    stdout: Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.alloc(0),
    ...(overflow ? { overflow: true } : {}),
  };
};

function canonical(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function readTrim(p: string): string | null {
  try {
    return readFileSync(p, 'utf8').trim();
  } catch {
    return null;
  }
}

function branchOfHead(head: string | null): string | null {
  if (!head) return null;
  const m = head.match(/^ref:\s*refs\/heads\/(.+)$/);
  return m ? m[1]! : null;
}

function taskIdOf(branch: string | null, dir: string): string | null {
  const m = `${branch ?? ''} ${path.basename(dir)}`.match(/aisdlc-\d+(?:\.\d+)*/i);
  return m ? m[0].toUpperCase() : null;
}

function prFor(root: string, branch: string | null, taskId: string | null): WorktreePr | null {
  let records;
  try {
    records = listLanding(path.join(root, DEFAULT_BOARD_DIR));
  } catch {
    return null;
  }
  const hit = records
    .filter(
      (l) =>
        (branch !== null && l.headBranch === branch) ||
        (taskId !== null && l.taskId?.toUpperCase() === taskId),
    )
    .sort((a, b) => b.pr - a.pr)[0];
  if (!hit) return null;
  return { number: hit.pr, state: hit.landed ? 'merged' : hit.closedUnlanded ? 'closed' : 'open' };
}

/** Every worktree the repository at `root` records: the main checkout, then the linked ones. */
function readWorktrees(projectRoot: string): WorktreeEntry[] {
  const root = canonical(projectRoot);
  const gitDir = path.join(root, '.git');
  let isDir = false;
  try {
    isDir = statSync(gitDir).isDirectory();
  } catch {
    // not a repository root
  }
  if (!isDir) return [];
  const entries: WorktreeEntry[] = [];
  const add = (dir: string, headFile: string, main: boolean): void => {
    const branch = branchOfHead(readTrim(headFile));
    const taskId = taskIdOf(branch, dir);
    entries.push({ path: dir, branch, taskId, pr: prFor(root, branch, taskId), main });
  };
  add(root, path.join(gitDir, 'HEAD'), true);
  const linked = path.join(gitDir, 'worktrees');
  let names: string[] = [];
  try {
    names = readdirSync(linked).sort();
  } catch {
    // no linked worktrees
  }
  for (const name of names) {
    const pointer = readTrim(path.join(linked, name, 'gitdir'));
    if (!pointer) continue;
    const dir = path.dirname(pointer);
    if (!existsSync(dir)) continue; // pruned on disk, not yet removed from git's records
    add(canonical(dir), path.join(linked, name, 'HEAD'), false);
  }
  return entries;
}

/** One page of the repository's worktrees with branch, task id and the PR the scheduler tracks. */
export function listWorktrees(projectRoot: string, opts: PageOptions = {}): Page<WorktreeEntry> {
  return paginate(readWorktrees(projectRoot), opts);
}

export type DiffRefusal = 'not-a-registered-worktree' | 'no-base' | 'git-failed' | 'bad-file-path';

export type DiffFile =
  { path: string; binary: false; added: number; removed: number } | { path: string; binary: true };

export interface DiffSummary {
  ok: true;
  base: string;
  /** At most `maxFiles` entries. */
  files: DiffFile[];
  totalFiles: number;
  /** Files beyond `maxFiles` that are not in `files`. */
  omitted: number;
  maxFiles: number;
}

export interface FileDiff {
  ok: true;
  path: string;
  binary: boolean;
  /** Empty for a binary file. */
  diff: string;
  truncated: boolean;
  maxBytes: number;
}

export interface Refused {
  ok: false;
  reason: DiffRefusal;
}

export interface DiffOptions {
  /** Injected in tests. */
  git?: GitRun;
}

const BASE_REFS = ['origin/main', 'main', 'origin/master', 'master'];
const SUMMARY_BUFFER = 32 * 1024 * 1024;

function clamp(n: number | undefined, dflt: number, max: number): number {
  const v = Math.floor(n ?? dflt);
  return Number.isFinite(v) && v >= 1 ? Math.min(v, max) : dflt;
}

function resolveWorktree(projectRoot: string, worktree: string): string | null {
  if (typeof worktree !== 'string' || worktree.includes('\0')) return null;
  const want = canonical(worktree);
  return readWorktrees(projectRoot).some((w) => w.path === want) ? want : null;
}

function mergeBase(git: GitRun, cwd: string): string | null {
  for (const ref of BASE_REFS) {
    const r = git(['merge-base', 'HEAD', ref], cwd, 4096);
    if (r.status === 0) {
      const sha = r.stdout.toString('utf8').trim();
      if (/^[0-9a-f]{40,64}$/.test(sha)) return sha;
    }
  }
  return null;
}

function parseNumstat(out: string): DiffFile[] {
  const files: DiffFile[] = [];
  for (const rec of out.split('\0')) {
    const m = rec.match(/^(\d+|-)\t(\d+|-)\t([\s\S]+)$/);
    if (!m) continue;
    files.push(
      m[1] === '-'
        ? { path: m[3]!, binary: true }
        : { path: m[3]!, binary: false, added: Number(m[1]), removed: Number(m[2]) },
    );
  }
  return files;
}

const DIFF_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'] as const;

/** Files changed in a worktree against its merge base with the default branch, bounded. */
export function worktreeDiffSummary(
  projectRoot: string,
  worktree: string,
  opts: DiffOptions & { maxFiles?: number } = {},
): DiffSummary | Refused {
  const cwd = resolveWorktree(projectRoot, worktree);
  if (!cwd) return { ok: false, reason: 'not-a-registered-worktree' };
  const git = opts.git ?? defaultGit;
  const maxFiles = clamp(opts.maxFiles, DEFAULT_MAX_DIFF_FILES, HARD_MAX_DIFF_FILES);
  const base = mergeBase(git, cwd);
  if (!base) return { ok: false, reason: 'no-base' };
  const r = git(['diff', ...DIFF_FLAGS, '--numstat', '-z', base, '--'], cwd, SUMMARY_BUFFER);
  if (r.status !== 0) return { ok: false, reason: 'git-failed' };
  const all = parseNumstat(r.stdout.toString('utf8'));
  return {
    ok: true,
    base,
    files: all.slice(0, maxFiles),
    totalFiles: all.length,
    omitted: Math.max(0, all.length - maxFiles),
    maxFiles,
  };
}

function safeRelativeFile(file: string): boolean {
  if (typeof file !== 'string' || file === '' || file.includes('\0')) return false;
  if (path.isAbsolute(file) || file.startsWith('-')) return false;
  return !file.split(/[\\/]/).includes('..');
}

/** The diff of one file in a worktree against the merge base, cut at `maxBytes`; binary files give a marker. */
export function worktreeFileDiff(
  projectRoot: string,
  worktree: string,
  file: string,
  opts: DiffOptions & { maxBytes?: number } = {},
): FileDiff | Refused {
  const cwd = resolveWorktree(projectRoot, worktree);
  if (!cwd) return { ok: false, reason: 'not-a-registered-worktree' };
  if (!safeRelativeFile(file)) return { ok: false, reason: 'bad-file-path' };
  const git = opts.git ?? defaultGit;
  const maxBytes = clamp(opts.maxBytes, DEFAULT_MAX_FILE_DIFF_BYTES, HARD_MAX_FILE_DIFF_BYTES);
  const base = mergeBase(git, cwd);
  if (!base) return { ok: false, reason: 'no-base' };
  const stat = git(['diff', ...DIFF_FLAGS, '--numstat', '-z', base, '--', file], cwd, 65536);
  if (stat.status !== 0) return { ok: false, reason: 'git-failed' };
  const row = parseNumstat(stat.stdout.toString('utf8'))[0];
  if (row?.binary)
    return { ok: true, path: file, binary: true, diff: '', truncated: false, maxBytes };
  const r = git(['diff', ...DIFF_FLAGS, base, '--', file], cwd, maxBytes + 1);
  if (r.status !== 0 && !r.overflow) return { ok: false, reason: 'git-failed' };
  const truncated = r.overflow === true || r.stdout.length > maxBytes;
  return {
    ok: true,
    path: file,
    binary: false,
    diff: r.stdout.subarray(0, maxBytes).toString('utf8'),
    truncated,
    maxBytes,
  };
}
