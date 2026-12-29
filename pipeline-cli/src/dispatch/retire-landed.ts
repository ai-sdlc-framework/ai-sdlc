/**
 * Landing retires a failed verdict (AISDLC-1158).
 *
 * The verdict an executor wrote is a step record; landing is the only trigger for done. When a PR
 * lands for a task whose last verdict sits in `failed/` (a hand repair, a landing-lane merge), the
 * verdict and its manifest move to `done/` so the board never counts a landed task as failed. The
 * original failed verdict is kept inside the done record.
 */

import { traceFields } from '@ai-sdlc/reference/log';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { TASK_ID_RE } from './board.js';
import { listLanding } from '../hierarchy/reconcile.js';
import { isFilingBranch } from '../hierarchy/filing-branches.js';
import { UNLAND_LOG } from './unland.js';
import { BOARD_ID_SOURCE } from './work-item-id.js';

const VERDICT_SUFFIX = '.verdict.json';
const MANIFEST_SUFFIX = '.manifest.json';

export interface RetireLandedInput {
  taskId: string;
  /** ISO-8601 time the PR landed. */
  landedAt: string;
  /** Commit that landed, when known. */
  landedSha?: string;
  prNumber?: number;
  /** Head branch of the landed PR, when known (AISDLC-1177). */
  headBranch?: string;
  /** Landing-record kind of the landed PR, when known; anything but `task` is not a code PR. */
  kind?: string;
  /**
   * Task ids under `backlog/completed/` on `origin/main` ({@link completedTaskIdsOnMain}); undefined
   * when main cannot be read. When given, a task not in it has not landed (AISDLC-1428).
   */
  completedOnMain?: ReadonlyMap<string, string>;
}

/**
 * True when main is readable and the task's file is not under `backlog/completed/` (AISDLC-1381,
 * AISDLC-1428): the task has not landed, whatever the landing record says. A filing PR record that
 * lost its kind and branch reads as a `task` PR, so no retire path trusts the record alone.
 */
function openOnMain(input: RetireLandedInput): boolean {
  return input.completedOnMain !== undefined && !input.completedOnMain.has(input.taskId);
}

/**
 * True when a landed PR is the task's own code PR (AISDLC-1297). A verdict that names its PR is
 * retired only by that PR; otherwise the landing must be of kind `task` (or unstated) and not
 * from a filing/docs branch. Shared by every retire path.
 */
export function isOwnCodePr(input: RetireLandedInput, verdictPr?: unknown): boolean {
  if (typeof verdictPr === 'number') {
    return input.prNumber === undefined || input.prNumber === verdictPr;
  }
  return (input.kind === undefined || input.kind === 'task') && !isFilingBranch(input.headBranch);
}

/**
 * Move the failed verdict and manifest of a landed task to `done/`.
 * @returns true when a failed verdict was retired; false when there was nothing to do
 *   (no failed verdict, or a verdict already in `done/`). Idempotent.
 */
export function retireFailedVerdict(boardDir: string, input: RetireLandedInput): boolean {
  if (!TASK_ID_RE.test(input.taskId)) return false;
  const failedVerdict = path.join(boardDir, 'failed', `${input.taskId}${VERDICT_SUFFIX}`);
  const doneVerdict = path.join(boardDir, 'done', `${input.taskId}${VERDICT_SUFFIX}`);
  if (!existsSync(failedVerdict) || existsSync(doneVerdict)) return false;
  let original: Record<string, unknown>;
  try {
    original = JSON.parse(readFileSync(failedVerdict, 'utf-8')) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (original['outcome'] === 'success') return false;
  // AISDLC-1177: only the task's own code PR retires its verdict.
  if (!isOwnCodePr(input, original['prNumber'])) return false;
  if (openOnMain(input)) return false;
  const record: Record<string, unknown> = {
    ...original,
    outcome: 'success',
    landed: input.landedAt,
    landedAt: input.landedAt,
    ...(input.landedSha === undefined ? {} : { landedSha: input.landedSha }),
    ...(input.prNumber === undefined || original['prNumber'] !== undefined
      ? {}
      : { prNumber: input.prNumber }),
    supersededCause: original['cause'] ?? original['outcome'] ?? 'failed',
    supersededVerdict: original,
  };
  delete record['cause'];
  const tmp = `${doneVerdict}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', 'utf-8');
    renameSync(tmp, doneVerdict);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  rmSync(failedVerdict, { force: true });
  const failedManifest = path.join(boardDir, 'failed', `${input.taskId}${MANIFEST_SUFFIX}`);
  const doneManifest = path.join(boardDir, 'done', `${input.taskId}${MANIFEST_SUFFIX}`);
  if (existsSync(failedManifest)) {
    if (existsSync(doneManifest)) rmSync(failedManifest, { force: true });
    else renameSync(failedManifest, doneManifest);
  }
  return true;
}

/**
 * Move the parked manifest of a landed task from `blocked/` to `done/` (AISDLC-1204), recording the
 * landing in a success verdict so the task is never requeued. Idempotent; same PR and kind guards
 * as {@link retireFailedVerdict}.
 * @returns true when a blocked manifest was retired.
 */
export function retireBlockedManifest(boardDir: string, input: RetireLandedInput): boolean {
  if (!TASK_ID_RE.test(input.taskId)) return false;
  const blocked = path.join(boardDir, 'blocked', `${input.taskId}${MANIFEST_SUFFIX}`);
  const doneVerdict = path.join(boardDir, 'done', `${input.taskId}${VERDICT_SUFFIX}`);
  if (!existsSync(blocked) || existsSync(doneVerdict)) return false;
  if (!isOwnCodePr(input) || openOnMain(input)) return false;
  const record: Record<string, unknown> = {
    schemaVersion: 'v1',
    taskId: input.taskId,
    outcome: 'success',
    completedAt: input.landedAt,
    landed: input.landedAt,
    landedAt: input.landedAt,
    ...(input.landedSha === undefined ? {} : { landedSha: input.landedSha }),
    ...(input.prNumber === undefined ? {} : { prNumber: input.prNumber }),
    notes: 'retired from blocked/ because its PR landed',
  };
  const tmp = `${doneVerdict}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', 'utf-8');
    renameSync(tmp, doneVerdict);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  const doneManifest = path.join(boardDir, 'done', `${input.taskId}${MANIFEST_SUFFIX}`);
  if (existsSync(doneManifest)) rmSync(blocked, { force: true });
  else renameSync(blocked, doneManifest);
  return true;
}

/** The fields of a landing record the sweep reads. */
export interface LandedRecordLike {
  pr: number;
  taskId?: string;
  kind?: string;
  headBranch?: string;
  landed?: string;
  landedSha?: string;
  headSha?: string;
}

export interface RetireLandedReport {
  moved: { taskId: string; pr: number }[];
}

/**
 * Apply `retireFailedVerdict` to every landed record on the board (the one-off sweep).
 * @param completedOnMain task ids completed on `origin/main`; undefined when main is unreadable.
 */
export function retireLandedSweep(
  boardDir: string,
  records: readonly LandedRecordLike[],
  completedOnMain?: ReadonlyMap<string, string>,
): RetireLandedReport {
  const moved: RetireLandedReport['moved'] = [];
  for (const r of records) {
    if (!r.landed || !r.taskId) continue;
    const did = retireFailedVerdict(boardDir, {
      taskId: r.taskId,
      landedAt: r.landed,
      ...(r.landedSha ? { landedSha: r.landedSha } : r.headSha ? { landedSha: r.headSha } : {}),
      prNumber: r.pr,
      ...(r.kind ? { kind: r.kind } : {}),
      ...(r.headBranch ? { headBranch: r.headBranch } : {}),
      ...(completedOnMain ? { completedOnMain } : {}),
    });
    const sha = r.landedSha ?? r.headSha;
    const didBlocked = retireBlockedManifest(boardDir, {
      taskId: r.taskId,
      landedAt: r.landed,
      ...(sha ? { landedSha: sha } : {}),
      prNumber: r.pr,
      ...(r.kind ? { kind: r.kind } : {}),
      ...(r.headBranch ? { headBranch: r.headBranch } : {}),
      ...(completedOnMain ? { completedOnMain } : {}),
    });
    if (did || didBlocked) moved.push({ taskId: r.taskId, pr: r.pr });
  }
  return { moved };
}

export interface RetireFailedLandedDeps {
  /**
   * Task ids whose file sits under `backlog/completed/` on `origin/main`, with the sha they landed
   * at; undefined when it cannot be read. Called only when `failed/` holds a verdict.
   */
  completedOnMain: () => ReadonlyMap<string, string> | undefined;
  now: () => Date;
}

/**
 * Tick step (AISDLC-1243): move the `failed/` verdict (and manifest) of a task that landed anyway,
 * through a later round, a re-filed task or a hand-finished PR, to `retired/`. A task has landed
 * when its file is in `backlog/completed/` on `origin/main` or a merged task PR is on record. A
 * verdict for a task still open is untouched; nothing is deleted. One audit line per move.
 * @returns the task ids retired.
 */
export function retireFailedLanded(boardDir: string, deps: RetireFailedLandedDeps): string[] {
  const failedDir = path.join(boardDir, 'failed');
  let names: string[];
  try {
    names = readdirSync(failedDir).filter((n) => n.endsWith(VERDICT_SUFFIX));
  } catch {
    return [];
  }
  if (names.length === 0) return [];
  const completedRead = deps.completedOnMain();
  const completed = completedRead ?? new Map<string, string>();
  const merged = new Map<
    string,
    { pr: number; sha: string; kind?: string; headBranch?: string }[]
  >();
  for (const r of listLanding(boardDir)) {
    if (r.landed && r.taskId) {
      const list = merged.get(r.taskId) ?? [];
      list.push({
        pr: r.pr,
        sha: r.landedSha ?? r.headSha ?? r.landed,
        ...(r.kind ? { kind: r.kind } : {}),
        ...(r.headBranch ? { headBranch: r.headBranch } : {}),
      });
      merged.set(r.taskId, list);
    }
  }
  const retired: string[] = [];
  for (const n of names) {
    const taskId = n.slice(0, -VERDICT_SUFFIX.length);
    if (!TASK_ID_RE.test(taskId)) continue;
    let original: Record<string, unknown>;
    try {
      original = JSON.parse(readFileSync(path.join(failedDir, n), 'utf-8')) as Record<
        string,
        unknown
      >;
    } catch {
      continue;
    }
    // AISDLC-1297: only the task's own code PR retires a verdict; a filing PR never does.
    // AISDLC-1381: when main is readable, a task whose file is not in backlog/completed/ has not
    // landed, whatever a landing record says (a filing PR record can lack kind and branch).
    if (completedRead !== undefined && !completedRead.has(taskId)) continue;
    const sha =
      completed.get(taskId) ??
      (merged.get(taskId) ?? []).find((m) =>
        isOwnCodePr(
          {
            taskId,
            landedAt: '',
            prNumber: m.pr,
            ...(m.kind ? { kind: m.kind } : {}),
            ...(m.headBranch ? { headBranch: m.headBranch } : {}),
          },
          original['prNumber'],
        ),
      )?.sha;
    if (sha === undefined) continue;
    const at = deps.now().toISOString();
    const reason = `task landed ${sha}`;
    const retiredDir = path.join(boardDir, 'retired');
    mkdirSync(retiredDir, { recursive: true });
    const dst = path.join(retiredDir, n);
    const tmp = `${dst}.tmp-${process.pid}`;
    writeFileSync(
      tmp,
      JSON.stringify({ ...original, retiredAt: at, retiredReason: reason }, null, 2) + '\n',
      'utf-8',
    );
    renameSync(tmp, dst);
    rmSync(path.join(failedDir, n), { force: true });
    const manifest = `${taskId}${MANIFEST_SUFFIX}`;
    if (existsSync(path.join(failedDir, manifest))) {
      renameSync(path.join(failedDir, manifest), path.join(retiredDir, manifest));
    }
    appendFileSync(
      path.join(boardDir, UNLAND_LOG),
      JSON.stringify({ event: 'retire-failed-landed', taskId, reason, at, ...traceFields() }) +
        '\n',
      'utf-8',
    );
    retired.push(taskId);
  }
  return retired;
}

/**
 * True when `retired/` records the task as landed (AISDLC-1836): a failed verdict retired by
 * {@link retireFailedLanded}, or a queued manifest retired as already landed. The record says
 * nothing about a task that has since been queued again, so callers ask only about a task with
 * no other board state.
 */
export function isRetiredLanded(boardDir: string, taskId: string): boolean {
  if (!TASK_ID_RE.test(taskId)) return false;
  // `retireQueued` keeps the queue's `.dispatch.json` name.
  return [VERDICT_SUFFIX, '.dispatch.json'].some((suffix) => {
    try {
      const raw = readFileSync(path.join(boardDir, 'retired', `${taskId}${suffix}`), 'utf-8');
      const { retiredReason } = JSON.parse(raw) as { retiredReason?: unknown };
      return typeof retiredReason === 'string' && /^(task|already) landed\b/.test(retiredReason);
    } catch {
      return false;
    }
  });
}

/** Task ids under `backlog/completed/` on `origin/main`, each mapped to that commit (AISDLC-1243). */
export function completedTaskIdsOnMain(workDir: string): ReadonlyMap<string, string> | undefined {
  const git = (args: string[]) => spawnSync('git', args, { cwd: workDir, encoding: 'utf-8' });
  const head = git(['rev-parse', 'origin/main']);
  const ls = git(['ls-tree', '--name-only', 'origin/main', 'backlog/completed/']);
  if (head.status !== 0 || ls.status !== 0) return undefined;
  const sha = head.stdout.trim().slice(0, 12);
  const ids = new Map<string, string>();
  for (const line of ls.stdout.split('\n')) {
    const m = new RegExp(`^backlog/completed/(${BOARD_ID_SOURCE})\\b`, 'i').exec(line);
    if (m?.[1]) ids.set(m[1].toUpperCase(), sha);
  }
  return ids;
}

/**
 * {@link completedTaskIdsOnMain} after a best-effort `git fetch origin main` (AISDLC-1428), so the
 * code PR that just merged reads as completed. A failed fetch reads the ref as it stands.
 */
export function fetchedCompletedOnMain(workDir: string): ReadonlyMap<string, string> | undefined {
  spawnSync('git', ['fetch', '--quiet', 'origin', 'main'], {
    cwd: workDir,
    encoding: 'utf-8',
    timeout: 60_000,
    stdio: 'ignore',
  });
  return completedTaskIdsOnMain(workDir);
}
