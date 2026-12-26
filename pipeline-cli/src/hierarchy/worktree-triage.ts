/**
 * Triage of worktrees the sweep keeps for unsaved files (AISDLC-1645).
 *
 * {@link dispatchTriageIfDue} runs after each sweep and starts ONE detached run when the
 * kept count reaches the threshold, or when a closed or landed worktree is still there one
 * sweep later. {@link runWorktreeTriage} archives and removes residue-only worktrees (the
 * branch stays), files one fix for missing ignore patterns and routes real work to the
 * planner once. It is rule-based code, not a model session: anything the rules do not
 * recognise is real work, and the planner is the agent that judges it.
 *
 * The sweep owns `state.json` and drops stale `routed/` records; a run writes `routed/`,
 * `gitignore-filed.json` and `gitignore-pending.json`.
 *
 * @module hierarchy/worktree-triage
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  gitCheckIgnoreArgs,
  interpretCheckIgnoreExit,
} from '../config-manifest/runtime-gitignore.js';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import {
  classifyResiduePath,
  parseStatusZ,
  realWork,
  type StatusEntry,
} from './worktree-residue.js';
import { WORKTREE_SWEEP_DEFAULTS } from '../steps/00-worktree-disposition.js';
import type { KeptWorktree } from '../types.js';
import { listInflight } from './inflight.js';

/** A dispatched entry with no outcome is dispatched again after this long. */
export const TRIAGE_RETRY_MS = 3_600_000;

interface TrackedKept extends KeptWorktree {
  /** Consecutive sweeps that kept it. */
  sweeps: number;
  dispatchedAt?: string;
}
type TriageState = Record<string, TrackedKept>;
interface PendingFix {
  patterns?: string[];
  attemptedAt?: string;
}

export const triageDir = (boardDir: string): string => join(boardDir, 'worktree-triage');
const statePath = (boardDir: string): string => join(triageDir(boardDir), 'state.json');
const routePath = (boardDir: string, taskId: string): string =>
  join(triageDir(boardDir), 'routed', `${taskId}.json`);
const filedPath = (boardDir: string): string => join(triageDir(boardDir), 'gitignore-filed.json');
/** Patterns found but not filed yet; survives the removal of the worktrees that showed them. */
const pendingPath = (boardDir: string): string =>
  join(triageDir(boardDir), 'gitignore-pending.json');
const lockPath = (boardDir: string): string => join(triageDir(boardDir), 'running.lock');

function readJson<T>(file: string, fallback: T): T {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return v !== null && typeof v === 'object' ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(join(file, '..'), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function runInProgress(boardDir: string): boolean {
  try {
    const pid = Number(readFileSync(lockPath(boardDir), 'utf8'));
    return Number.isInteger(pid) && pid > 0 && pidAlive(pid);
  } catch {
    return false;
  }
}

/** The worktrees routed to the planner for real work; `status` lists them. */
export function routedWorktrees(boardDir: string): string[] {
  try {
    return readdirSync(join(triageDir(boardDir), 'routed'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -'.json'.length))
      .sort();
  } catch {
    return [];
  }
}

/** Start `cli-hierarchy triage-worktrees` detached; its output goes to `run.log`. */
export function launchTriageDetached(boardDir: string, repoRoot: string): boolean {
  const bin = fileURLToPath(new URL('../../bin/cli-hierarchy.mjs', import.meta.url));
  if (!existsSync(bin)) return false;
  let fd: number | undefined;
  try {
    fd = openSync(join(triageDir(boardDir), 'run.log'), 'a');
    const child = spawn(process.execPath, [bin, 'triage-worktrees', '--board-dir', boardDir], {
      cwd: repoRoot,
      detached: true,
      stdio: ['ignore', fd, fd],
    });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export interface DispatchTriageOptions {
  boardDir: string;
  repoRoot: string;
  /** What the sweep that just ran kept for unsaved work. */
  kept: readonly KeptWorktree[];
  threshold?: number;
  now?: () => number;
  launch?: (boardDir: string, repoRoot: string) => boolean;
  log?: (line: string) => void;
}

/**
 * A route record lasts while its worktree exists on the same branch. Missing from `kept` is
 * not enough: a sweep leaves out what it could not evaluate (gh or git failure, a claim).
 */
function pruneRoutes(boardDir: string, kept: readonly KeptWorktree[]): void {
  for (const id of routedWorktrees(boardDir)) {
    const file = routePath(boardDir, id);
    const rec = readJson<{ branch?: string; path?: string }>(file, {});
    const now = kept.find((k) => k.taskId === id);
    const gone = now ? now.branch !== rec.branch : !rec.path || !existsSync(rec.path);
    if (gone) rmSync(file, { force: true });
  }
}

/** True when a fix is still unfiled and its last attempt is older than the retry delay. */
function fixRetryDue(boardDir: string, nowMs: number): boolean {
  const { patterns, attemptedAt } = readJson<PendingFix>(pendingPath(boardDir), {});
  if (!patterns?.length) return false;
  return !attemptedAt || nowMs - Date.parse(attemptedAt) >= TRIAGE_RETRY_MS;
}

/** Record this sweep's kept worktrees and start one triage run when a trigger holds. */
export function dispatchTriageIfDue(opts: DispatchTriageOptions): boolean {
  const { boardDir, kept } = opts;
  const prior = readJson<TriageState>(statePath(boardDir), {});
  const nowMs = (opts.now ?? Date.now)();
  pruneRoutes(boardDir, kept);
  const retryFix = fixRetryDue(boardDir, nowMs);
  if (kept.length === 0 && Object.keys(prior).length === 0 && !retryFix) return false;
  const threshold = opts.threshold ?? WORKTREE_SWEEP_DEFAULTS.triageThreshold;

  const state: TriageState = {};
  for (const k of kept) {
    const old = prior[k.taskId]?.branch === k.branch ? prior[k.taskId] : undefined;
    state[k.taskId] = {
      ...k,
      sweeps: (old?.sweeps ?? 0) + 1,
      ...(old?.dispatchedAt ? { dispatchedAt: old.dispatchedAt } : {}),
    };
  }
  const pending = Object.values(state).filter(
    (k) =>
      !existsSync(routePath(boardDir, k.taskId)) &&
      (!k.dispatchedAt || nowMs - Date.parse(k.dispatchedAt) >= TRIAGE_RETRY_MS),
  );
  const entriesDue =
    pending.length > 0 &&
    (kept.length >= threshold || pending.some((k) => k.closedOrLanded && k.sweeps >= 2));
  if ((!entriesDue && !retryFix) || runInProgress(boardDir)) {
    writeJson(statePath(boardDir), state);
    return false;
  }

  const stamped = entriesDue ? pending.map((k) => k.taskId) : [];
  for (const id of stamped) state[id]!.dispatchedAt = new Date(nowMs).toISOString();
  writeJson(statePath(boardDir), state);
  const started = (opts.launch ?? launchTriageDetached)(boardDir, opts.repoRoot);
  if (!started) {
    for (const id of stamped) delete state[id]!.dispatchedAt;
    writeJson(statePath(boardDir), state);
  }
  opts.log?.(
    started
      ? `worktree triage dispatched for ${stamped.join(', ') || 'the unfiled .gitignore fix'}`
      : 'warning: worktree triage could not be started; the next sweep retries',
  );
  return started;
}

export interface TriageRunOptions {
  boardDir: string;
  repoRoot: string;
  runner?: Runner;
  /** Planner line; throws when it cannot be delivered. */
  notifyPlanner: (text: string) => void | Promise<void>;
  /** File one fix adding these .gitignore lines; throws when it cannot. */
  fileFix: (patterns: string[]) => void | Promise<void>;
  /** Default `~/.ai-sdlc/worktree-residue`. */
  archiveRoot?: string;
  sentinelMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

export interface TriageReport {
  removed: string[];
  routed: string[];
  skipped: string[];
  filedPatterns: string[];
}

interface Inspection {
  entries: StatusEntry[];
  unpushed: number;
}

async function inspect(wt: string, runner: Runner): Promise<Inspection | null> {
  const st = await runner(
    'git',
    ['-C', wt, 'status', '--porcelain', '-z', '--untracked-files=all'],
    { allowFailure: true },
  );
  const rev = await runner(
    'git',
    ['-C', wt, 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin'],
    { allowFailure: true },
  );
  const unpushed = Number(rev.stdout.trim());
  if (st.code !== 0 || rev.code !== 0 || !Number.isFinite(unpushed)) return null;
  return { entries: parseStatusZ(st.stdout), unpushed };
}

/**
 * Tar the residue to `<archiveRoot>/<repo>/<worktree>.tar.gz`. Files inside a real
 * dependency directory are listed beside the archive instead: a reinstall restores them.
 */
async function archive(
  wt: string,
  entries: readonly StatusEntry[],
  dest: string,
  runner: Runner,
): Promise<boolean> {
  const files = entries
    .map((e) => e.path)
    .filter((p) => {
      if (classifyResiduePath(p).kind !== 'dependency') return true;
      try {
        return lstatSync(join(wt, p)).isSymbolicLink();
      } catch {
        return false;
      }
    });
  const list = `${dest}.list`;
  try {
    mkdirSync(join(dest, '..'), { recursive: true });
    writeFileSync(`${dest}.files.txt`, entries.map((e) => e.path).join('\n') + '\n');
    writeFileSync(list, files.map((f) => `${f}\0`).join(''));
    // tar writes to stdout and the shell opens the archive (AISDLC-1760, see backupBoard).
    const script = 'tar -czf - -C "$1" --null -T "$2" > "$3"';
    const r = await runner('sh', ['-c', script, 'sh', wt, list, dest], { allowFailure: true });
    rmSync(list, { force: true });
    return r.code === 0 && existsSync(dest);
  } catch {
    return false;
  }
}

function canonical(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** True while the worktree is still registered on its branch and nobody is working in it. */
async function stillKept(
  k: TrackedKept,
  opts: TriageRunOptions,
  runner: Runner,
  nowMs: number,
): Promise<boolean> {
  const list = await runner('git', ['worktree', 'list', '--porcelain'], {
    cwd: opts.repoRoot,
    allowFailure: true,
  });
  const wanted = canonical(k.path);
  const registered = list.stdout
    .split('\n')
    .some((l) => l.startsWith('worktree ') && canonical(l.slice('worktree '.length)) === wanted);
  if (list.code !== 0 || !registered) return false;
  const head = await runner('git', ['-C', k.path, 'rev-parse', '--abbrev-ref', 'HEAD'], {
    allowFailure: true,
  });
  if (head.code !== 0 || head.stdout.trim() !== k.branch) return false;
  if (listInflight(opts.boardDir).some((i) => i.taskId.toLowerCase() === k.taskId.toLowerCase())) {
    return false;
  }
  try {
    const age = nowMs - statSync(join(k.path, '.active-task')).mtimeMs;
    return age >= (opts.sentinelMs ?? WORKTREE_SWEEP_DEFAULTS.sentinelMs);
  } catch {
    return true;
  }
}

function plannerLine(k: TrackedKept, found: Inspection | null): string {
  const files = found ? realWork(found.entries) : [];
  const what = !found
    ? 'git could not read it'
    : [
        files.length > 0
          ? `files: ${files.slice(0, 20).join(', ')}${files.length > 20 ? ` (+${files.length - 20} more)` : ''}`
          : '',
        found.unpushed > 0 ? `${found.unpushed} commit(s) not on origin` : '',
      ]
        .filter((p) => p !== '')
        .join('; ');
  return (
    `Kept worktree with real work: ${k.path} (branch ${k.branch}, PR ${k.prState ?? 'none'}, ` +
    `age ${Math.floor(k.ageMs / 86_400_000)}d); ${what}. It is not removed: finish, commit or discard the work.`
  ).replace(/\s*\n\s*/g, ' ');
}

/** Patterns for residue the main checkout does not already ignore. */
async function gapPatterns(
  entries: readonly StatusEntry[],
  repoRoot: string,
  runner: Runner,
): Promise<string[]> {
  const byPattern = new Map<string, string>();
  for (const e of entries) {
    const { pattern } = classifyResiduePath(e.path);
    if (pattern && !byPattern.has(pattern)) byPattern.set(pattern, e.path);
  }
  const gaps: string[] = [];
  for (const [pattern, sample] of byPattern) {
    const r = await runner('git', gitCheckIgnoreArgs(repoRoot, sample), { allowFailure: true });
    if (interpretCheckIgnoreExit(r.code) === false) gaps.push(pattern);
  }
  return gaps;
}

/** Triage every dispatched worktree once. Returns null when another run holds the lock. */
export async function runWorktreeTriage(opts: TriageRunOptions): Promise<TriageReport | null> {
  const { boardDir } = opts;
  const runner = opts.runner ?? defaultRunner;
  const now = opts.now ?? Date.now;
  const log = opts.log ?? (() => {});
  mkdirSync(triageDir(boardDir), { recursive: true });
  if (runInProgress(boardDir)) return null;
  rmSync(lockPath(boardDir), { force: true });
  try {
    writeFileSync(lockPath(boardDir), String(process.pid), { flag: 'wx' });
  } catch {
    return null;
  }

  const report: TriageReport = { removed: [], routed: [], skipped: [], filedPatterns: [] };
  try {
    const state = readJson<TriageState>(statePath(boardDir), {});
    const archiveDir = join(
      opts.archiveRoot ?? join(homedir(), '.ai-sdlc', 'worktree-residue'),
      basename(resolve(opts.repoRoot)),
    );
    for (const k of Object.values(state)) {
      if (!k.dispatchedAt || existsSync(routePath(boardDir, k.taskId))) continue;
      const nowMs = now();
      if (!(await stillKept(k, opts, runner, nowMs))) {
        report.skipped.push(k.taskId);
        continue;
      }
      const found = await inspect(k.path, runner);
      if (!found || found.unpushed > 0 || realWork(found.entries).length > 0) {
        try {
          await opts.notifyPlanner(plannerLine(k, found));
        } catch (err) {
          log(`${k.taskId}: planner not told (${(err as Error).message}); retried later`);
          report.skipped.push(k.taskId);
          continue;
        }
        writeJson(routePath(boardDir, k.taskId), {
          branch: k.branch,
          path: k.path,
          at: new Date(nowMs).toISOString(),
          files: found ? realWork(found.entries) : [],
        });
        report.routed.push(k.taskId);
        continue;
      }

      let dest = join(archiveDir, `${k.taskId}.tar.gz`);
      if (existsSync(dest)) dest = join(archiveDir, `${k.taskId}-${nowMs}.tar.gz`);
      const missing = await gapPatterns(found.entries, opts.repoRoot, runner);
      if (!(await archive(k.path, found.entries, dest, runner))) {
        log(`${k.taskId}: archive failed; worktree kept`);
        report.skipped.push(k.taskId);
        continue;
      }
      const removal = await runner('git', ['worktree', 'remove', '--force', k.path], {
        cwd: opts.repoRoot,
        allowFailure: true,
      });
      if (removal.code !== 0) {
        log(`${k.taskId}: removal failed: ${removal.stderr.trim()}`);
        report.skipped.push(k.taskId);
        continue;
      }
      if (missing.length > 0) {
        // Written per removal: the evidence is gone, so the patterns must outlive this run.
        const held = readJson<PendingFix>(pendingPath(boardDir), {}).patterns ?? [];
        writeJson(pendingPath(boardDir), { patterns: [...new Set([...held, ...missing])] });
      }
      report.removed.push(k.taskId);
      log(`${k.taskId}: residue archived to ${dest}; worktree removed, branch ${k.branch} kept`);
    }

    const filed = readJson<string[]>(filedPath(boardDir), []);
    const held = readJson<PendingFix>(pendingPath(boardDir), {}).patterns ?? [];
    const fresh = held.filter((p) => !filed.includes(p)).sort();
    if (fresh.length > 0) {
      try {
        await opts.fileFix(fresh);
        writeJson(filedPath(boardDir), [...filed, ...fresh]);
        report.filedPatterns = fresh;
        rmSync(pendingPath(boardDir), { force: true });
      } catch (err) {
        writeJson(pendingPath(boardDir), {
          patterns: fresh,
          attemptedAt: new Date(now()).toISOString(),
        });
        log(`gitignore fix not filed (${fresh.join(', ')}): ${(err as Error).message}`);
      }
    } else {
      rmSync(pendingPath(boardDir), { force: true });
    }
  } finally {
    rmSync(lockPath(boardDir), { force: true });
  }
  return report;
}

/** The one filing that adds the missing ignore lines; the id is a function of the patterns. */
export function gitignoreFixTask(patterns: readonly string[]): {
  id: string;
  fileName: string;
  markdown: string;
} {
  const hash = createHash('sha256').update(patterns.join('\n')).digest('hex').slice(0, 7);
  const id = `GITIGNORE-${Number.parseInt(hash, 16)}`;
  const markdown = [
    '---',
    `id: ${id}`,
    'title: Add missing .gitignore patterns for worktree residue',
    'status: To Do',
    'priority: medium',
    'references:',
    '  - .gitignore',
    '---',
    '',
    '## Description',
    '',
    'The worktree triage of `@ai-sdlc/pipeline-cli` (`cli-hierarchy triage-worktrees`) found generated files that git does not ignore, so their worktrees were kept for unsaved files. Add these lines to the repository .gitignore:',
    '',
    '```',
    ...patterns,
    '```',
    '',
    '## Acceptance Criteria',
    '',
    `- [ ] #1 .gitignore contains: ${patterns.map((p) => `\`${p}\``).join(', ')}`,
    '',
  ].join('\n');
  return { id, fileName: `${id.toLowerCase()} - gitignore worktree residue.md`, markdown };
}
