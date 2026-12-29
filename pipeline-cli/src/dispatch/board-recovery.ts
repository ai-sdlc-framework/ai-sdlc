/**
 * Dispatch board recovery (AISDLC-1130): rebuild the board from GitHub PR state and
 * `backlog/`, a daily tarball backup of the board, and restore from one.
 *
 * The board (`.ai-sdlc/dispatch/`) is gitignored runtime state. Rebuild derives what it can
 * from open and merged PRs whose titles carry a task id plus `backlog/completed/`; every
 * verdict it writes carries `rebuilt: true` so it is never mistaken for an executor's own.
 */

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { findTaskFileRelative } from '../dor/dispatch-readiness.js';
import type { CommandRunner } from '../hierarchy/types.js';
import { boardStateOf, writeManifest, writeVerdict } from './board.js';
import { DEFAULT_VERIFY_COMMANDS } from './enqueue.js';
import type { DispatchManifest, DispatchVerdict } from './types.js';
import { WORK_ITEM_ID_SOURCE } from './work-item-id.js';

/** Backups kept per repository. */
export const BACKUPS_KEPT = 7;
/** How long `tar` may run; the tick's backup is a detached child, so no host limit applies. */
export const BACKUP_TIMEOUT_MS = 10 * 60_000;
/**
 * AISDLC-1644: logs, append-only call logs and caches. They are telemetry, not board state,
 * and can reach gigabytes.
 */
export const BACKUP_EXCLUDES: readonly string[] = [
  './log',
  './*.log',
  './gh-calls.jsonl*',
  './watchdog.jsonl*',
  './tick-log.jsonl*',
  './gh-cache',
];

/** One pull request as the rebuild reads it from the single `gh pr list` call. */
export interface RebuildPr {
  number: number;
  title: string;
  state: string;
  isDraft?: boolean;
  headRefName?: string;
  mergedAt?: string | null;
  url?: string;
}

export type RebuildAction = 'done' | 'failed' | 'queued';

export interface RebuildItem {
  taskId: string;
  action: RebuildAction;
  prNumber?: number;
  prUrl?: string;
  branch?: string;
  mergedAt?: string;
  source: 'merged-pr' | 'open-pr' | 'completed-task';
}

export interface RebuildPlan {
  items: RebuildItem[];
  counts: { done: number; failed: number; queued: number };
}

const TASK_ID_IN_TITLE = new RegExp(`\\b(${WORK_ITEM_ID_SOURCE})\\b`);

/** The task id a PR title names (`... (AISDLC-123)`), or undefined. */
export function taskIdFromTitle(title: string): string | undefined {
  const tail = title.match(new RegExp(`\\((${WORK_ITEM_ID_SOURCE})\\)\\s*$`));
  return (tail ?? title.match(TASK_ID_IN_TITLE))?.[1];
}

/**
 * Classify PRs and completed tasks into board entries. A merged PR is `done`; an open
 * non-draft PR is `failed` (PR follow-up, the shape `requeue` expects); an open draft PR
 * is `queued`. A task with an open PR is never also marked done. Closed-unmerged PRs are
 * ignored. A completed task with no merged PR is `done` with no PR.
 */
export function classifyRebuild(
  prs: readonly RebuildPr[],
  completedIds: readonly string[],
  activeIds: readonly string[] = [],
): RebuildPlan {
  const byTask = new Map<string, RebuildItem>();
  const open = new Set<string>();
  for (const pr of prs) {
    const taskId = taskIdFromTitle(pr.title);
    if (!taskId) continue;
    const state = pr.state.toUpperCase();
    if (state === 'OPEN') {
      open.add(taskId);
      byTask.set(taskId, {
        taskId,
        action: pr.isDraft ? 'queued' : 'failed',
        prNumber: pr.number,
        ...(pr.url ? { prUrl: pr.url } : {}),
        ...(pr.headRefName ? { branch: pr.headRefName } : {}),
        source: 'open-pr',
      });
    } else if (state === 'MERGED' && !open.has(taskId)) {
      const prior = byTask.get(taskId);
      if (prior?.action === 'done' && (prior.prNumber ?? 0) > pr.number) continue;
      byTask.set(taskId, {
        taskId,
        action: 'done',
        prNumber: pr.number,
        ...(pr.url ? { prUrl: pr.url } : {}),
        ...(pr.headRefName ? { branch: pr.headRefName } : {}),
        ...(pr.mergedAt ? { mergedAt: pr.mergedAt } : {}),
        source: 'merged-pr',
      });
    }
  }
  // An open PR wins over an earlier-seen merged one for the same task.
  for (const id of open) {
    const item = byTask.get(id);
    if (item && item.source !== 'open-pr') byTask.delete(id);
  }
  for (const id of completedIds) {
    if (!byTask.has(id) && !open.has(id))
      byTask.set(id, { taskId: id, action: 'done', source: 'completed-task' });
  }
  for (const id of activeIds) byTask.delete(id);
  const items = [...byTask.values()].sort((a, b) => a.taskId.localeCompare(b.taskId));
  const counts = { done: 0, failed: 0, queued: 0 };
  for (const i of items) counts[i.action]++;
  return { items, counts };
}

/** Task ids of the files in a backlog directory (`aisdlc-12 - title.md` gives `AISDLC-12`). */
export function backlogTaskIds(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const ids: string[] = [];
  for (const f of readdirSync(dir)) {
    const m = f.match(new RegExp(`^(${WORK_ITEM_ID_SOURCE})\\b`, 'i'));
    if (m && f.endsWith('.md')) ids.push(m[1]!.toUpperCase());
  }
  return ids;
}

/** One `gh pr list --state all` call; throws when GitHub cannot be read. */
export function listAllPrs(run: CommandRunner, cwd: string, limit = 1000): RebuildPr[] {
  const r = run(
    'gh',
    [
      'pr',
      'list',
      '--state',
      'all',
      '--limit',
      String(limit),
      '--json',
      'number,title,state,isDraft,headRefName,mergedAt,url',
    ],
    { cwd },
  );
  if (r.status !== 0) throw new Error(`gh pr list failed: ${r.stderr.trim() || r.status}`);
  return JSON.parse(r.stdout) as RebuildPr[];
}

/** True when no manifest or verdict is on the board. */
export function boardIsEmpty(boardDir: string): boolean {
  for (const sub of ['queue', 'inflight', 'done', 'failed', 'blocked']) {
    const dir = path.join(boardDir, sub);
    if (existsSync(dir) && readdirSync(dir).some((f) => f.endsWith('.json'))) return false;
  }
  return true;
}

/** The hint `cli-hierarchy up` prints, or null when the board holds something or nothing is completed. */
export function boardRecoveryHint(boardDir: string, repoRoot: string): string | null {
  if (!boardIsEmpty(boardDir)) return null;
  if (backlogTaskIds(path.join(repoRoot, 'backlog', 'completed')).length === 0) return null;
  return `the dispatch board at ${boardDir} is empty but backlog/completed/ is not; to rebuild it from GitHub run: node pipeline-cli/bin/cli-dispatch.mjs rebuild --from-github --board-dir ${boardDir} (add --dry-run to preview). See docs/operations/board-recovery.md`;
}

export interface ApplyOptions {
  boardDir: string;
  repoRoot: string;
  baseSha: string;
  now: Date;
}

/** Write the plan to the board. Entries already on the board in any state are left alone. */
export function applyRebuild(plan: RebuildPlan, o: ApplyOptions): RebuildPlan['counts'] {
  const written = { done: 0, failed: 0, queued: 0 };
  const at = o.now.toISOString();
  for (const item of plan.items) {
    if (boardStateOf(o.boardDir, item.taskId) !== undefined) continue;
    if (item.action === 'queued') {
      const manifest: DispatchManifest = {
        schemaVersion: 'v1',
        taskId: item.taskId,
        branch: item.branch ?? `ai-sdlc/${item.taskId.toLowerCase()}`,
        worktree: path.join(o.repoRoot, '.worktrees', item.taskId.toLowerCase()),
        baseSha: o.baseSha,
        workerKind: 'any',
        dispatchedAt: at,
        dispatchedBy: 'board-rebuild',
        spec: {
          taskFile:
            findTaskFileRelative(item.taskId, o.repoRoot) ??
            `backlog/tasks/${item.taskId.toLowerCase()}.md`,
          verifyCommands: [...DEFAULT_VERIFY_COMMANDS],
        },
      };
      writeManifest(o.boardDir, manifest);
    } else {
      const verdict: DispatchVerdict = {
        schemaVersion: 'v1',
        taskId: item.taskId,
        outcome: item.action === 'done' ? 'success' : 'failed',
        ...(item.prNumber === undefined ? {} : { prNumber: item.prNumber }),
        ...(item.prUrl ? { prUrl: item.prUrl } : {}),
        ...(item.branch ? { pushedBranch: item.branch } : {}),
        ...(item.action === 'failed' ? { cause: 'rebuilt-open-pr' } : {}),
        ...(item.action === 'done' ? { landed: item.mergedAt ?? at } : {}),
        notes: `rebuilt from ${item.source}`,
        completedAt: item.mergedAt ?? at,
        workerId: 'board-rebuild',
        rebuilt: true,
      };
      writeVerdict(o.boardDir, verdict);
    }
    written[item.action]++;
  }
  return written;
}

// ---------------------------------------------------------------------------
// Backup and restore
// ---------------------------------------------------------------------------

/** Stable id of a repository checkout: its directory name plus a short path hash. */
export function repoId(repoRoot: string): string {
  const abs = path.resolve(repoRoot);
  const hash = createHash('sha1').update(abs).digest('hex').slice(0, 8);
  return `${path.basename(abs).replace(/[^A-Za-z0-9._-]/g, '_')}-${hash}`;
}

export function backupDirFor(repoRoot: string, home: string = os.homedir()): string {
  return path.join(home, '.ai-sdlc', 'board-backups', repoId(repoRoot));
}

export interface BackupResult {
  status: 'written' | 'skipped-today' | 'skipped-empty';
  file?: string;
  pruned: string[];
}

/** The last backup attempt, in `<backupDir>/state.json`. */
export interface BackupState {
  day: string;
  /** Pid of the attempting process; absent between the launch and the child's start. */
  pid?: number;
  /** Failed attempts in a row before this state. */
  failures: number;
  /** Absent while the attempt runs, or when its process was killed. */
  outcome?: 'ok' | 'failed';
  error?: string;
}

const backupStateFile = (backupDir: string): string => path.join(backupDir, 'state.json');
const dayOf = (now: Date): string => now.toISOString().slice(0, 10);
const backupFileFor = (backupDir: string, now: Date): string =>
  path.join(backupDir, `${dayOf(now)}.tar.gz`);

function pidRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function readBackupState(backupDir: string): BackupState | undefined {
  try {
    const s = JSON.parse(readFileSync(backupStateFile(backupDir), 'utf-8')) as BackupState;
    return typeof s.day === 'string' && typeof s.failures === 'number' ? s : undefined;
  } catch {
    return undefined;
  }
}

function writeBackupState(backupDir: string, state: BackupState): void {
  const file = backupStateFile(backupDir);
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(state) + '\n');
  renameSync(tmp, file);
}

/** Failures in a row, counting an earlier attempt that never recorded an outcome. */
function failuresOf(s: BackupState | undefined): number {
  if (s === undefined || s.outcome === 'ok') return 0;
  return s.outcome === 'failed' ? s.failures : s.failures + 1;
}

/** Remove `<date>.tar.gz.tmp-<pid>` files left by a killed backup; returns the removed names. */
export function sweepStaleBackupTmp(
  backupDir: string,
  isAlive: (pid: number) => boolean = pidRunning,
): string[] {
  if (!existsSync(backupDir)) return [];
  const stale = readdirSync(backupDir).filter((f) => {
    const m = f.match(/^\d{4}-\d{2}-\d{2}\.tar\.gz\.tmp-(\d+)$/);
    return m !== null && !isAlive(Number(m[1]));
  });
  for (const f of stale) rmSync(path.join(backupDir, f), { force: true });
  return stale;
}

/**
 * Copy the board to `<backupDir>/<YYYY-MM-DD>.tar.gz` once a day and keep the newest
 * {@link BACKUPS_KEPT}. An empty board is not backed up, so a wiped board never replaces
 * a good copy. The outcome is recorded in `<backupDir>/state.json`.
 */
export function backupBoard(
  boardDir: string,
  backupDir: string,
  now: Date,
  keep: number = BACKUPS_KEPT,
): BackupResult {
  sweepStaleBackupTmp(backupDir);
  if (boardIsEmpty(boardDir)) return { status: 'skipped-empty', pruned: [] };
  const file = backupFileFor(backupDir, now);
  if (existsSync(file)) return { status: 'skipped-today', file, pruned: [] };
  mkdirSync(backupDir, { recursive: true });
  const prior = readBackupState(backupDir);
  // A launch of today has not started yet: its failure count already covers earlier attempts.
  const failures =
    prior?.day === dayOf(now) && prior.outcome === undefined ? prior.failures : failuresOf(prior);
  const attempt = { day: dayOf(now), pid: process.pid, failures };
  writeBackupState(backupDir, attempt);
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    // tar writes to stdout: opening the archive by name calls creat(2) on x64, which the
    // fork PR sandbox's seccomp profile refuses (AISDLC-1760).
    const fd = openSync(tmp, 'w');
    try {
      execFileSync(
        'tar',
        ['-czf', '-', ...BACKUP_EXCLUDES.map((p) => `--exclude=${p}`), '-C', boardDir, '.'],
        { stdio: ['ignore', fd, 'pipe'], timeout: BACKUP_TIMEOUT_MS },
      );
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    writeBackupState(backupDir, {
      ...attempt,
      failures: failures + 1,
      outcome: 'failed',
      error: (err as Error).message,
    });
    throw err;
  }
  writeBackupState(backupDir, { ...attempt, failures: 0, outcome: 'ok' });
  return { status: 'written', file, pruned: rotateBackups(backupDir, keep) };
}

export interface LaunchBackupOptions {
  /** Script run as the backup child; defaults to this package's `cli-dispatch.mjs`. */
  binPath?: string;
  isAlive?: (pid: number) => boolean;
}

/**
 * AISDLC-1644: the tick's backup. Starts `cli-dispatch backup` detached and never waits.
 * At most one attempt a day, so a failing backup is not retried every tick. Returns the
 * child's pid, or undefined when nothing was started.
 */
export function launchBoardBackupDetached(
  boardDir: string,
  repoRoot: string,
  backupDir: string,
  now: Date,
  opts: LaunchBackupOptions = {},
): number | undefined {
  if (boardIsEmpty(boardDir) || existsSync(backupFileFor(backupDir, now))) return undefined;
  const prior = readBackupState(backupDir);
  if (prior?.day === dayOf(now)) return undefined;
  const running = prior?.outcome === undefined && prior?.pid !== undefined;
  if (running && (opts.isAlive ?? pidRunning)(prior.pid!)) return undefined;
  const bin = opts.binPath ?? fileURLToPath(new URL('../../bin/cli-dispatch.mjs', import.meta.url));
  if (!existsSync(bin)) return undefined;
  mkdirSync(backupDir, { recursive: true });
  // Written before the spawn: the child records its own pid and outcome.
  writeBackupState(backupDir, { day: dayOf(now), failures: failuresOf(prior) });
  const child = spawn(
    process.execPath,
    [bin, 'backup', '--board-dir', boardDir, '--backup-dir', backupDir],
    { cwd: repoRoot, detached: true, stdio: 'ignore' },
  );
  child.on('error', () => {});
  child.unref();
  return child.pid;
}

/** One status line while the backup keeps failing, else nothing. */
export function formatBoardBackupStatus(
  backupDir: string,
  now: Date,
  isAlive: (pid: number) => boolean = pidRunning,
): string[] {
  const s = readBackupState(backupDir);
  if (s === undefined || s.outcome === 'ok') return [];
  const pending =
    s.outcome === undefined && (s.pid === undefined ? s.day === dayOf(now) : isAlive(s.pid));
  const failures = pending ? s.failures : failuresOf(s);
  if (failures === 0) return [];
  const why = s.error?.split('\n')[0] ?? 'the last attempt did not finish';
  return [
    `board backup: failing (${failures} in a row, last attempt ${s.day}): ${why}; retried once a day`,
  ];
}

/** Delete all but the newest `keep` dated backups; returns the deleted file names. */
export function rotateBackups(backupDir: string, keep: number = BACKUPS_KEPT): string[] {
  if (!existsSync(backupDir)) return [];
  const dated = readdirSync(backupDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.tar\.gz$/.test(f))
    .sort();
  const doomed = dated.slice(0, Math.max(0, dated.length - keep));
  for (const f of doomed) rmSync(path.join(backupDir, f), { force: true });
  return doomed;
}

/** Restore a backup into the board directory; refuses a non-empty board unless `force`. */
export function restoreBoard(backupFile: string, boardDir: string, force = false): void {
  if (!existsSync(backupFile)) throw new Error(`backup not found: ${backupFile}`);
  if (!force && !boardIsEmpty(boardDir)) {
    throw new Error(`the board at ${boardDir} is not empty; pass --force to extract over it`);
  }
  mkdirSync(boardDir, { recursive: true });
  execFileSync('tar', ['-xzf', backupFile, '-C', boardDir], { stdio: 'ignore', timeout: 60_000 });
}
