/**
 * Step 0 — Sweep leftover worktrees (AISDLC-1108).
 *
 * Mirrors `ai-sdlc-plugin/commands/execute.md` Step 0. Walks
 * `<workDir>/.worktrees/` and removes every worktree that
 * {@link worktreeDisposition} classes as `remove-*`: merged, closed-unmerged,
 * no PR past the grace window, or an open PR whose branch head has not moved
 * for the stale window. Inflight tasks (board claim or a fresh `.active-task`
 * sentinel) are never removed. Branches are never deleted: only the directory
 * goes, and a resume recreates it from the branch.
 *
 * Pure with respect to its inputs — accepts a `Runner` so tests can stub
 * `git` / `gh` invocations without any side effects.
 *
 * ## PR state is looked up per branch
 *
 * `gh pr list --head <branch> --state all` (AISDLC-204: `--state all` keeps
 * squash-merged PRs whose source branch was deleted visible). A single
 * `--limit 200` list silently lost every PR older than the 200 most recent,
 * which left those worktrees "no PR" forever. A failed lookup leaves the
 * worktree alone; it is never treated as "no PR".
 *
 * ## Unsaved work is never removed (AISDLC-1519)
 *
 * A removed worktree must lose nothing. Only `remove-merged` (the work is on
 * `main`) removes a tree with uncommitted or untracked files or with commits not
 * on origin. For every other removal such a worktree is `keep-unsaved`: the sweep
 * never deletes it by age or cap, and `cli-hierarchy status` lists it. When git
 * cannot say, the tree counts as unsaved. Every removal attempt appends one line
 * to `<boardDir>/worktree-sweep.jsonl` (append-only; time, path, task id, branch,
 * disposition, unsaved, result).
 *
 * Removal uses `git worktree remove --force`, checks the exit code and falls back
 * to `rm -rf` plus `git worktree prune`. A failed removal is reported, never counted
 * as swept.
 *
 * ## Kept worktrees of delivered work hold source only (AISDLC-1646)
 *
 * A worktree the sweep keeps, whose task is delivered or landed and which no
 * executor holds, has `node_modules` and git-ignored build output removed. A
 * worktree still in use keeps them (AISDLC-1796, {@link inUseReason}): unsaved
 * work, a rebase or merge in progress, or a process whose working directory is
 * inside it. A check that cannot answer counts as in use.
 *
 * ## Only registered worktrees are touched (AISDLC-1412)
 *
 * `git worktree list --porcelain` in the repository is the single source of
 * truth for "is a worktree". An entry under `.worktrees/` it does not list (a
 * symlink, a plain folder, a separate clone) gets no branch read, no PR lookup,
 * does not count toward the cap and is never removed, so the `rm -rf` fallback
 * only ever runs on a registered worktree. When the list itself fails, the
 * sweep removes nothing and logs a warning.
 *
 * @module steps/00-sweep
 */

import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import type { KeptWorktree, SweepResult } from '../types.js';
import { isFilingBranch } from '../hierarchy/filing-branches.js';
import { listInflight } from '../hierarchy/inflight.js';
import { listLanding } from '../hierarchy/reconcile.js';
import { pruneWorktreeOutput } from './worktree-prune.js';
import {
  WORKTREE_SWEEP_DEFAULTS,
  isRemoval,
  worktreeDisposition,
  type WorktreeDisposition,
  type WorktreeFacts,
  type WorktreeSweepConfig,
} from './00-worktree-disposition.js';

export interface SweepOptions {
  workDir: string;
  runner?: Runner;
  /**
   * AISDLC-493 — override the board directory for dispatch verdicts.
   * Defaults to `<workDir>/.ai-sdlc/dispatch`. Tests inject a tmp path.
   */
  boardDir?: string;
  /**
   * AISDLC-981 — branches already known to have an OPEN PR (the dispatch tick's
   * reconciler snapshot). They are resolved as OPEN without a gh call, so a sweep
   * whose worktrees are all in flight makes none.
   */
  knownOpenBranches?: ReadonlySet<string>;
  /** Windows and ceiling; defaults to {@link WORKTREE_SWEEP_DEFAULTS}. */
  config?: WorktreeSweepConfig;
  /** Clock for the age rules (tests). */
  now?: () => number;
  /** Classify only: report what would go, remove nothing and write no status file. */
  dryRun?: boolean;
  logger?: { info: (msg: string) => void; warn: (msg: string) => void };
}

/** Last-sweep summary read by `cli-hierarchy status`. */
export const SWEEP_STATUS_FILE = join('.git', 'ai-sdlc-sweep-status.json');

export interface SweepStatusRecord {
  at: string;
  /** Worktree directories left after the sweep. */
  count: number;
  /** Registered worktrees still classed `remove-*` after the sweep (their removal failed). */
  eligible: number;
  /** Removals that failed in this sweep. */
  failed: number;
  /** Task ids (directory names) of worktrees kept because they hold unsaved work. */
  keptUnsaved: string[];
  /** Age of the oldest of them (AISDLC-1645); absent when none is kept. */
  oldestKeptAgeMs?: number;
}

/** True when the task file for `entry` is in `backlog/completed/`. */
function taskLanded(workDir: string, entry: string): boolean {
  const id = entry.toLowerCase();
  try {
    return readdirSync(join(workDir, 'backlog', 'completed')).some((f) => {
      const name = f.toLowerCase();
      return name.startsWith(`${id} `) || name === `${id}.md`;
    });
  } catch {
    return false;
  }
}

/**
 * Lowercase ids of tasks whose landing record says delivered or landed. Filing,
 * update and close PRs carry the task id but do not deliver the task.
 */
function deliveredTasks(boardDir: string): Set<string> {
  try {
    return new Set(
      listLanding(boardDir)
        .filter((r) => r.taskId && (r.delivered || r.landed))
        .filter((r) => r.kind === 'task' && !isFilingBranch(r.headBranch))
        .map((r) => r.taskId!.toLowerCase()),
    );
  } catch {
    return new Set();
  }
}

/** Age of a worktree directory: since creation where the filesystem records it. */
function keptAgeMs(wt: string, nowMs: number): number {
  try {
    const st = statSync(wt);
    const born = st.birthtimeMs > 0 ? Math.min(st.birthtimeMs, st.mtimeMs) : st.mtimeMs;
    return Math.max(0, nowMs - born);
  } catch {
    return 0;
  }
}

/** Append-only removal log, relative to the board directory (AISDLC-1519). */
export const SWEEP_LOG_FILE = 'worktree-sweep.jsonl';

export interface SweepLogLine {
  at: string;
  path: string;
  taskId: string;
  branch: string;
  disposition: string;
  unsaved: boolean;
  result: string;
}

function appendSweepLog(boardDir: string, line: SweepLogLine): void {
  try {
    mkdirSync(boardDir, { recursive: true });
    appendFileSync(join(boardDir, SWEEP_LOG_FILE), JSON.stringify(line) + '\n');
  } catch {
    // best-effort: a log failure never blocks the sweep
  }
}

// ── AISDLC-493 profiling helpers ──────────────────────────────────────────

/**
 * Try to read `dispatchedAt` from the dispatch verdict JSON for a given
 * task. Checks both `done/` and `failed/` subdirectories of the board.
 * Returns `undefined` when no verdict file exists or the field is absent.
 * Best-effort — parse errors are silently swallowed.
 */
export function readDispatchedAtFromVerdict(
  boardDir: string,
  taskIdLower: string,
): string | undefined {
  for (const sub of ['done', 'failed'] as const) {
    const p = join(boardDir, sub, `${taskIdLower}.verdict.json`);
    if (!existsSync(p)) continue;
    try {
      const raw = readFileSync(p, 'utf8');
      const v = JSON.parse(raw) as Record<string, unknown>;
      if (typeof v.dispatchedAt === 'string' && v.dispatchedAt.length > 0) {
        return v.dispatchedAt;
      }
    } catch {
      // skip malformed file
    }
  }
  return undefined;
}

/**
 * Derive a best-effort CI-wait duration from `gh run list` for the given
 * branch. Looks for the most-recent CI run that completed around the PR
 * merge time. Returns `null` when no matching run is found or the runner
 * returns a non-zero exit.
 *
 * This is the "retroactive, no blocking poll, no webhook" CI-wait derivation
 * described in AISDLC-493 §Scope item 4.
 */
export async function deriveCiWaitMs(
  branch: string,
  workDir: string,
  runner: Runner,
): Promise<number | null> {
  try {
    const r = await runner(
      'gh',
      [
        'run',
        'list',
        '--branch',
        branch,
        '--json',
        'conclusion,startedAt,completedAt',
        '--limit',
        '5',
      ],
      { allowFailure: true, cwd: workDir },
    );
    if (r.code !== 0) return null;
    const raw = r.stdout.trim();
    if (!raw || raw === 'null' || raw === '[]') return null;
    const runs = JSON.parse(raw) as Array<{
      conclusion?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
    }>;
    // Find the most recent completed run (success or failure — both count
    // as "CI waited").
    for (const run of runs) {
      if (!run.startedAt || !run.completedAt) continue;
      const start = Date.parse(run.startedAt);
      const end = Date.parse(run.completedAt);
      if (Number.isNaN(start) || Number.isNaN(end) || end < start) continue;
      return end - start;
    }
    return null;
  } catch {
    return null;
  }
}

export interface PrInfo {
  state: string | null;
  mergedAt: string | null;
}

const NO_PR: PrInfo = { state: null, mergedAt: null };

/** On-disk cache of branches whose PR is permanently landed or closed. */
export const SWEEP_CACHE_FILE = join('.ai-sdlc', 'sweep-landed-cache.json');

interface CacheEntry {
  state: 'MERGED' | 'CLOSED';
  mergedAt: string | null;
  /** Worktree HEAD sha when cached; a different sha means new work, so re-query. */
  headSha: string;
}
type SweepCache = Record<string, CacheEntry>;

function readCache(path: string): SweepCache {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as SweepCache;
    }
  } catch {
    // missing or corrupt cache: start empty
  }
  return {};
}

function writeCache(path: string, cache: SweepCache): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(cache, null, 2) + '\n');
  } catch {
    // best-effort
  }
}

/**
 * Resolve one branch's PR with `gh pr list --head <branch> --state all`. When
 * the branch has several PRs, an OPEN one wins (the branch is back in flight),
 * otherwise the newest. Returns `null` on any gh/parse failure so the caller
 * keeps the worktree instead of guessing "no PR".
 */
export async function lookupPrForBranch(
  workDir: string,
  branch: string,
  runner: Runner,
): Promise<PrInfo | null> {
  try {
    const r = await runner(
      'gh',
      [
        'pr',
        'list',
        '--head',
        branch,
        '--state',
        'all',
        '--limit',
        '10',
        '--json',
        'number,state,mergedAt,closedAt',
      ],
      { allowFailure: true, cwd: workDir },
    );
    if (r.code !== 0) return null;
    const raw = r.stdout.trim();
    if (!raw || raw === 'null') return NO_PR;
    const prs = JSON.parse(raw) as Array<{
      number?: number;
      state?: string;
      mergedAt?: string | null;
    }>;
    let best: { number?: number; state?: string; mergedAt?: string | null } | undefined;
    for (const pr of prs) {
      if (!pr.state) continue;
      if (!best) {
        best = pr;
        continue;
      }
      const bestOpen = best.state === 'OPEN';
      const open = pr.state === 'OPEN';
      if (bestOpen !== open ? open : (pr.number ?? 0) > (best.number ?? 0)) best = pr;
    }
    return best ? { state: best.state ?? null, mergedAt: best.mergedAt ?? null } : NO_PR;
  } catch {
    return null;
  }
}

/** Untracked and modified paths of a worktree, for the info log; empty on any failure. */
async function dirtyPaths(wt: string, runner: Runner): Promise<string[]> {
  try {
    const r = await runner('git', ['-C', wt, 'status', '--porcelain', '--untracked-files=all'], {
      allowFailure: true,
    });
    if (r.code !== 0) return [];
    return r.stdout
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
  } catch {
    return [];
  }
}

/**
 * The worktree holds work that exists nowhere else: uncommitted or untracked paths,
 * or commits not reachable from any origin ref. Any git failure reads as unsaved.
 */
async function hasUnsaved(wt: string, runner: Runner): Promise<boolean> {
  try {
    const st = await runner('git', ['-C', wt, 'status', '--porcelain', '--untracked-files=all'], {
      allowFailure: true,
    });
    if (st.code !== 0 || st.stdout.trim().length > 0) return true;
    const r = await runner(
      'git',
      ['-C', wt, 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin'],
      {
        allowFailure: true,
      },
    );
    if (r.code !== 0) return true;
    const n = Number(r.stdout.trim());
    return !Number.isFinite(n) || n > 0;
  } catch {
    return true;
  }
}

/** Whether a rebase or merge is in progress; true when git cannot say. */
async function rebaseOrMergeInProgress(wt: string, runner: Runner): Promise<boolean> {
  const names = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD'];
  try {
    const r = await runner(
      'git',
      ['-C', wt, 'rev-parse', ...names.flatMap((n) => ['--git-path', n])],
      { allowFailure: true },
    );
    const paths = r.stdout.split('\n').filter((l) => l !== '');
    if (r.code !== 0 || paths.length !== names.length) return true;
    return paths.some((p) => existsSync(resolve(wt, p)));
  } catch {
    return true;
  }
}

/**
 * Whether a process has its working directory inside `wt`, from `lsof`; `unknown`
 * when lsof fails or lists no directory at all (it always has its own to list).
 */
async function processInside(
  wt: string,
  workDir: string,
  runner: Runner,
): Promise<boolean | 'unknown'> {
  try {
    const r = await runner('lsof', ['-w', '-d', 'cwd', '-Fn'], {
      cwd: workDir,
      allowFailure: true,
    });
    const dirs = r.stdout.split('\n').filter((l) => l.startsWith('n/'));
    if (r.code !== 0 || dirs.length === 0) return 'unknown';
    const root = canonical(wt);
    return dirs.some((l) => {
      const dir = l.slice(1);
      return dir === root || dir.startsWith(root + sep);
    });
  } catch {
    return 'unknown';
  }
}

/** Why a kept worktree counts as in use (AISDLC-1796); null when it is idle. */
async function inUseReason(wt: string, workDir: string, runner: Runner): Promise<string | null> {
  if (await rebaseOrMergeInProgress(wt, runner)) return 'a rebase or merge may be in progress';
  if (await hasUnsaved(wt, runner)) return 'it may hold uncommitted or unpushed work';
  const running = await processInside(wt, workDir, runner);
  if (running === 'unknown') return 'the process check failed';
  return running ? 'a process is running inside it' : null;
}

/** Age in ms of the branch head commit; null when git cannot say. */
async function headAgeMs(wt: string, runner: Runner, nowMs: number): Promise<number | null> {
  try {
    const r = await runner('git', ['-C', wt, 'log', '-1', '--format=%ct'], { allowFailure: true });
    if (r.code !== 0) return null;
    const sec = Number(r.stdout.trim());
    return Number.isFinite(sec) && sec > 0 ? nowMs - sec * 1000 : null;
  } catch {
    return null;
  }
}

/** Canonical path for comparison: realpath when it exists, else the resolved path. */
function canonical(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** What `git worktree list --porcelain` says of one worktree. */
interface ListedWorktree {
  head?: string;
  /** Short branch name; `HEAD` when detached. */
  branch?: string;
  /** Git cannot find the worktree's files, so the listed values are not its own. */
  prunable?: boolean;
}

/**
 * The repository's registered worktrees by canonical path, from
 * `git worktree list --porcelain`; null when git fails.
 */
async function registeredWorktrees(
  workDir: string,
  runner: Runner,
): Promise<Map<string, ListedWorktree> | null> {
  try {
    const r = await runner('git', ['worktree', 'list', '--porcelain'], {
      cwd: workDir,
      allowFailure: true,
    });
    if (r.code !== 0) return null;
    const listed = new Map<string, ListedWorktree>();
    let current: ListedWorktree = {};
    for (const line of r.stdout.split('\n')) {
      if (line.startsWith('worktree ')) {
        current = {};
        listed.set(canonical(line.slice('worktree '.length)), current);
      } else if (line.startsWith('HEAD ')) current.head = line.slice('HEAD '.length).trim();
      else if (line.startsWith('branch refs/heads/')) {
        current.branch = line.slice('branch refs/heads/'.length).trim();
      } else if (line === 'detached') current.branch = 'HEAD';
      else if (line.startsWith('prunable')) current.prunable = true;
    }
    return listed;
  } catch {
    return null;
  }
}

type Removal = { ok: true; fallback: boolean } | { ok: false; reason: string };

/** `git worktree remove --force`, checked; on refusal `rm -rf` plus `git worktree prune`. */
async function removeWorktree(wt: string, workDir: string, runner: Runner): Promise<Removal> {
  let refusal: string;
  try {
    const r = await runner('git', ['worktree', 'remove', '--force', wt], {
      cwd: workDir,
      allowFailure: true,
    });
    if (r.code === 0) return { ok: true, fallback: false };
    refusal = (r.stderr || r.stdout).trim() || `exit ${r.code}`;
  } catch (err) {
    refusal = (err as Error).message;
  }
  try {
    rmSync(wt, { recursive: true, force: true });
    await runner('git', ['worktree', 'prune'], { cwd: workDir, allowFailure: true });
  } catch (err) {
    return {
      ok: false,
      reason: `git refused (${refusal}); rm -rf failed: ${(err as Error).message}`,
    };
  }
  if (existsSync(wt)) return { ok: false, reason: `git refused (${refusal}); directory remains` };
  return { ok: true, fallback: true };
}

export async function sweepMergedWorktrees(opts: SweepOptions): Promise<SweepResult> {
  const runner = opts.runner ?? defaultRunner;
  const config = opts.config ?? WORKTREE_SWEEP_DEFAULTS;
  const nowMs = (opts.now ?? Date.now)();
  const log = opts.logger ?? {
    info: (m: string) => console.info(m),
    warn: (m: string) => console.warn(m),
  };
  const worktreesDir = join(opts.workDir, '.worktrees');
  const boardDir = opts.boardDir ?? join(opts.workDir, '.ai-sdlc', 'dispatch');

  if (!existsSync(worktreesDir)) {
    return { swept: [] };
  }

  const swept: SweepResult['swept'] = [];
  const failed: NonNullable<SweepResult['failed']> = [];
  const kept: KeptWorktree[] = [];
  const keep = (
    f: { entry: string; wt: string; branch: string },
    prState: KeptWorktree['prState'],
  ): void => {
    kept.push({
      taskId: f.entry,
      path: f.wt,
      branch: f.branch,
      prState,
      closedOrLanded: prState === 'CLOSED' || taskLanded(opts.workDir, f.entry),
      ageMs: keptAgeMs(f.wt, nowMs),
    });
  };

  let entries: string[];
  try {
    entries = readdirSync(worktreesDir);
  } catch {
    return { swept: [] };
  }

  const registered = await registeredWorktrees(opts.workDir, runner);
  if (registered === null) {
    log.warn(
      `[step-0-sweep] git worktree list --porcelain failed in ${opts.workDir}; removing nothing this sweep`,
    );
    return { swept: [] };
  }

  let inflight: Set<string>;
  try {
    inflight = new Set(listInflight(boardDir).map((i) => i.taskId.toLowerCase()));
  } catch {
    inflight = new Set();
  }

  // Pass 1 (local only): branch, HEAD sha, sentinel and directory ages per worktree.
  const found: Array<{
    entry: string;
    wt: string;
    branch: string;
    headSha: string;
    inflight: boolean;
    sentinelAgeMs: number | null;
    dirAgeMs: number;
  }> = [];
  let count = 0;
  for (const entry of entries) {
    const wt = join(worktreesDir, entry);
    let st;
    try {
      // lstat: a symlink is never a worktree directory, whatever it points to.
      st = lstatSync(wt);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    // Not listed by git (plain folder, separate clone): not ours, never touched.
    const listed = registered.get(canonical(wt));
    if (!listed) continue;
    count++;

    // AISDLC-1738: branch and sha come from the list above; git is asked per worktree only when
    // the list does not give them.
    let branch = listed.prunable ? undefined : listed.branch;
    if (branch === undefined) {
      try {
        const r = await runner('git', ['-C', wt, 'rev-parse', '--abbrev-ref', 'HEAD'], {
          allowFailure: true,
        });
        if (r.code !== 0) continue;
        branch = r.stdout.trim();
      } catch {
        continue;
      }
    }

    if (!branch || branch === 'HEAD') continue; // detached, skip

    let headSha = listed.prunable ? '' : (listed.head ?? '');
    if (headSha === '') {
      try {
        const r = await runner('git', ['-C', wt, 'rev-parse', 'HEAD'], { allowFailure: true });
        if (r.code === 0) headSha = r.stdout.trim();
      } catch {
        // no sha: entry is never served from cache
      }
    }
    let sentinelAgeMs: number | null = null;
    try {
      sentinelAgeMs = nowMs - statSync(join(wt, '.active-task')).mtimeMs;
    } catch {
      // no sentinel
    }
    found.push({
      entry,
      wt,
      branch,
      headSha,
      inflight: inflight.has(entry.toLowerCase()),
      sentinelAgeMs,
      dirAgeMs: nowMs - st.mtimeMs,
    });
  }

  // Cache: drop entries for branches with no worktree any more, serve
  // landed/closed branches without a GitHub call (AISDLC-958). Inflight
  // worktrees need no PR state at all.
  const cachePath = join(opts.workDir, SWEEP_CACHE_FILE);
  const oldCache = readCache(cachePath);
  const cache: SweepCache = {};
  const resolved = new Map<string, PrInfo | null>();
  const isProtected = (f: { inflight: boolean; sentinelAgeMs: number | null }): boolean =>
    f.inflight || (f.sentinelAgeMs !== null && f.sentinelAgeMs < config.sentinelMs);
  for (const f of found) {
    if (resolved.has(f.branch) || isProtected(f)) continue;
    const hit = oldCache[f.branch];
    if (opts.knownOpenBranches?.has(f.branch)) {
      resolved.set(f.branch, { state: 'OPEN', mergedAt: null });
    } else if (hit && f.headSha !== '' && hit.headSha === f.headSha) {
      cache[f.branch] = hit;
      resolved.set(f.branch, { state: hit.state, mergedAt: hit.mergedAt });
    } else {
      const info = await lookupPrForBranch(opts.workDir, f.branch, runner);
      resolved.set(f.branch, info);
      if (info && (info.state === 'MERGED' || info.state === 'CLOSED') && f.headSha !== '') {
        cache[f.branch] = { state: info.state, mergedAt: info.mergedAt, headSha: f.headSha };
      }
    }
  }

  // Open-PR worktrees kept this pass, with branch-head age: the cap evicts oldest first.
  const keptOpen: Array<{ f: (typeof found)[number]; headAge: number }> = [];

  /** Log the untracked paths, remove, append one removal-log line; warns on failure or fallback. */
  const attempt = async (
    f: (typeof found)[number],
    disposition: WorktreeDisposition,
    unsaved: boolean,
  ): Promise<Removal> => {
    const { entry, wt, branch } = f;
    const dirty = await dirtyPaths(wt, runner);
    if (dirty.length > 0) {
      log.info(
        `[step-0-sweep] ${branch}: removing ${disposition} worktree with ${dirty.length} untracked or modified path(s) at ${wt}: ${dirty.slice(0, 20).join(', ')}${dirty.length > 20 ? ', ...' : ''}`,
      );
    }
    const removal = await removeWorktree(wt, opts.workDir, runner);
    appendSweepLog(boardDir, {
      at: new Date(nowMs).toISOString(),
      path: wt,
      taskId: entry,
      branch,
      disposition,
      unsaved,
      result: removal.ok
        ? removal.fallback
          ? 'removed (rm -rf fallback)'
          : 'removed'
        : `failed: ${removal.reason}`,
    });
    if (!removal.ok) {
      log.warn(`[step-0-sweep] ${branch}: removal FAILED at ${wt}: ${removal.reason}`);
    } else if (removal.fallback) {
      log.warn(
        `[step-0-sweep] ${branch}: git refused the removal; fell back to rm -rf + git worktree prune at ${wt}`,
      );
    }
    return removal;
  };

  const sweepOne = async (
    f: (typeof found)[number],
    disposition: WorktreeDisposition,
    mergedAt: string | null,
  ): Promise<void> => {
    const { entry, wt, branch } = f;
    // Cap eviction never takes unsaved work (AISDLC-1519).
    if (await hasUnsaved(wt, runner)) {
      log.info(`[step-0-sweep] ${branch}: keep-unsaved at ${wt}; not evicted by the cap`);
      keep(f, 'OPEN');
      return;
    }
    if (opts.dryRun) {
      swept.push({
        worktreePath: wt,
        branch,
        mergedAt: mergedAt ?? 'unknown',
        taskId: entry,
        disposition,
      });
      return;
    }
    const removal = await attempt(f, disposition, false);
    if (!removal.ok) {
      failed.push({ worktreePath: wt, branch, reason: removal.reason });
      return;
    }
    count--;
    swept.push({
      worktreePath: wt,
      branch,
      mergedAt: mergedAt ?? 'unknown',
      taskId: entry,
      disposition,
    });
  };

  for (const f of found) {
    const { entry, wt, branch } = f;
    if (isProtected(f)) continue;
    const info = resolved.get(branch);
    // A failed lookup is unknown, not "no PR": keep the worktree.
    if (info === null || info === undefined) continue;
    const prState =
      info.state === 'OPEN' || info.state === 'MERGED' || info.state === 'CLOSED'
        ? info.state
        : null;
    const mergedAt = info.mergedAt;
    const headAge = prState === 'OPEN' ? await headAgeMs(wt, runner, nowMs) : null;
    const facts: WorktreeFacts = {
      onBoardInflight: f.inflight,
      sentinelAgeMs: f.sentinelAgeMs,
      dirAgeMs: f.dirAgeMs,
      prState,
      headAgeMs: headAge,
    };
    let disposition: WorktreeDisposition = worktreeDisposition(facts, config);
    // Only a non-merged removal can lose work, so only it reads the unsaved fact.
    let unsaved = false;
    if (isRemoval(disposition) && disposition !== 'remove-merged') {
      unsaved = await hasUnsaved(wt, runner);
      if (unsaved) {
        disposition = worktreeDisposition({ ...facts, unsaved }, config);
        log.info(`[step-0-sweep] ${branch}: ${disposition} at ${wt}; not removed`);
        keep(f, prState);
      }
    }
    if (disposition === 'keep-open-pr') keptOpen.push({ f, headAge: headAge ?? 0 });
    if (!isRemoval(disposition)) continue;
    if (opts.dryRun) {
      swept.push({
        worktreePath: wt,
        branch,
        mergedAt: mergedAt ?? 'unknown',
        taskId: entry,
        disposition,
      });
      continue;
    }

    const removal = await attempt(f, disposition, unsaved);
    if (!removal.ok) {
      failed.push({ worktreePath: wt, branch, reason: removal.reason });
      continue;
    }
    count--;

    // AISDLC-493 — populate dispatch→merge profiling fields (merged only, best-effort).
    const taskIdLower = entry.toLowerCase();
    let dispatchedAt: string | undefined;
    let totalLifecycleMs: number | undefined;
    let ciWaitMs: number | null | undefined;
    if (disposition === 'remove-merged') {
      dispatchedAt = readDispatchedAtFromVerdict(boardDir, taskIdLower);
      if (dispatchedAt && mergedAt) {
        const dispMs = Date.parse(dispatchedAt);
        const mergedMs = Date.parse(mergedAt);
        if (!Number.isNaN(dispMs) && !Number.isNaN(mergedMs) && mergedMs >= dispMs) {
          totalLifecycleMs = mergedMs - dispMs;
        }
      }
      ciWaitMs = await deriveCiWaitMs(branch, opts.workDir, runner);
    }

    swept.push({
      worktreePath: wt,
      branch,
      mergedAt: mergedAt ?? 'unknown',
      taskId: entry, // entry is the directory name = task-id-lower
      disposition,
      ...(dispatchedAt !== undefined ? { dispatchedAt } : {}),
      ...(totalLifecycleMs !== undefined ? { totalLifecycleMs } : {}),
      ...(ciWaitMs !== undefined ? { ciWaitMs } : {}),
    });
  }

  // Cap (RFC-0062): above the ceiling, evict open-PR worktrees oldest branch head
  // first until the count is back at the ceiling. Below it nothing changes.
  if (!opts.dryRun && count > config.ceiling) {
    keptOpen.sort((a, b) => b.headAge - a.headAge);
    for (const { f, headAge } of keptOpen) {
      if (count <= config.ceiling) break;
      log.info(
        `[step-0-sweep] ${f.branch}: worktree count ${count} is above the ceiling ${config.ceiling}; evicting oldest open-PR worktree (branch head ${Math.round(headAge / 3_600_000)}h old)`,
      );
      await sweepOne(f, 'remove-cap', resolved.get(f.branch)?.mergedAt ?? null);
    }
  }

  if (!opts.dryRun) {
    const delivered = deliveredTasks(boardDir);
    for (const f of found) {
      if (isProtected(f) || !existsSync(f.wt) || swept.some((s) => s.worktreePath === f.wt)) {
        continue;
      }
      const done =
        delivered.has(f.entry.toLowerCase()) ||
        resolved.get(f.branch)?.state === 'MERGED' ||
        taskLanded(opts.workDir, f.entry);
      if (!done) continue;
      const pruned = await pruneWorktreeOutput(f.wt, runner, async () => {
        const reason = await inUseReason(f.wt, opts.workDir, runner);
        if (reason !== null) {
          log.info(`[step-0-sweep] ${f.branch}: output kept at ${f.wt}: ${reason}`);
        }
        return reason === null;
      });
      if (pruned.length > 0) {
        log.info(
          `[step-0-sweep] ${f.branch}: removed reinstallable output from kept worktree ${f.wt}: ${pruned.join(', ')}`,
        );
      }
    }

    // Removed worktrees drop out of the cache immediately.
    for (const s of swept) delete cache[s.branch];
    if (JSON.stringify(cache) !== JSON.stringify(oldCache)) writeCache(cachePath, cache);
    try {
      const record: SweepStatusRecord = {
        at: new Date(nowMs).toISOString(),
        count,
        eligible: failed.length,
        failed: failed.length,
        keptUnsaved: kept.map((k) => k.taskId),
        ...(kept.length > 0 ? { oldestKeptAgeMs: Math.max(...kept.map((k) => k.ageMs)) } : {}),
      };
      // Under .git so it is never an untracked file in the parent (Step 0.5 would stop on it).
      const p = join(opts.workDir, SWEEP_STATUS_FILE);
      writeFileSync(p, JSON.stringify(record) + '\n');
    } catch {
      // best-effort
    }
  }

  return {
    swept,
    ...(failed.length > 0 ? { failed } : {}),
    ...(kept.length > 0 ? { keptUnsaved: kept.map((k) => k.taskId), kept } : {}),
  };
}

/** Tick counter for `hierarchy.worktrees.sweepEveryTicks`; each tick is its own process. */
export const SWEEP_TICK_FILE = join('.git', 'ai-sdlc-sweep-tick-counter');

/** Count this tick and say whether the sweep runs on it (the first tick, then every N-th). */
export function sweepDue(workDir: string, everyTicks: number): boolean {
  if (everyTicks <= 1) return true;
  const p = join(workDir, SWEEP_TICK_FILE);
  let n = 0;
  try {
    n = Number.parseInt(readFileSync(p, 'utf8'), 10) || 0;
  } catch {
    // first tick
  }
  try {
    writeFileSync(p, String((n + 1) % everyTicks) + '\n');
  } catch {
    return true; // no .git directory to hold the counter: sweep every tick
  }
  return n % everyTicks === 0;
}
