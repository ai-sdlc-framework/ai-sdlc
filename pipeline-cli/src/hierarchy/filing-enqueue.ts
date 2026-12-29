/**
 * Auto-enqueue of a landed filing (AISDLC-1242). A merged `ai-sdlc/file-<id>` PR whose one-task
 * brief exists (or a batch filing's brief), whose task file on main is dispatchable and unblocked, and whose task is off the
 * board is enqueued from that brief on the tick, so it does not wait for a planner wake.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { isOnBoard } from '../dispatch/board.js';
import type { EnqueueEntry } from '../dispatch/enqueue.js';
import { blockedOnlyLine, blockedOnlyPaths, readDispatchFacts } from './auto-brief.js';
import { parseBrief } from './brief-format.js';
import { briefToEnqueueEntries } from './dispatch-loop.js';
import { FILE_BRANCH_PREFIX, isBatchFilingBranch } from './filing-branches.js';
import type { CommandRunner } from './types.js';
import { WORK_ITEM_ID_SOURCE } from '../dispatch/work-item-id.js';

/** What the enqueue needs from the repository; injected so tests need no git. */
export interface FilingEnqueueDeps {
  /** Raw task file as it is on `origin/main`; undefined when absent. */
  readTaskOnMain: (taskId: string) => string | undefined;
  /** Enqueue the entries on the board (all-or-nothing). */
  enqueue: (entries: EnqueueEntry[]) => void;
  /** AISDLC-1482: `blockedPaths` of the repository's agent-role.yaml; absent means none. */
  blockedPaths?: readonly string[];
  /** AISDLC-1482: where the one skip line for an all-blocked task goes. */
  log?: (line: string) => void;
}

/** Marker directory recording that an all-blocked task's skip was already logged. */
const BLOCKED_SKIP_DIR = 'blocked-only-skips';

/** Log the all-blocked skip of `taskId` once per board; later calls are silent. */
function logBlockedOnce(boardDir: string, taskId: string, line: string, deps: FilingEnqueueDeps) {
  const marker = path.join(boardDir, BLOCKED_SKIP_DIR, taskId.toLowerCase());
  if (existsSync(marker)) return;
  mkdirSync(path.dirname(marker), { recursive: true });
  writeFileSync(marker, `${line}\n`);
  deps.log?.(line);
}

/** Task id named by a `ai-sdlc/file-<id>` branch, or undefined for any other branch. */
export function filedTaskIdFrom(headBranch: string | undefined): string | undefined {
  if (!headBranch?.startsWith(FILE_BRANCH_PREFIX)) return undefined;
  const id = headBranch.slice(FILE_BRANCH_PREFIX.length).toUpperCase();
  return new RegExp(`^${WORK_ITEM_ID_SOURCE}$`).test(id) ? id : undefined;
}

/**
 * Enqueue the task, or the batch of tasks (AISDLC-1800), a landed filing PR created. Returns the
 * one planner line when it enqueued, undefined when it left every task alone (no brief, not
 * eligible, every referenced path blocked, already on the board, or an enqueue refusal).
 */
export function autoEnqueueFiled(
  boardDir: string,
  pr: number,
  headBranch: string | undefined,
  deps: FilingEnqueueDeps,
): string | undefined {
  const single = filedTaskIdFrom(headBranch);
  const batch = headBranch !== undefined && isBatchFilingBranch(headBranch);
  if (!single && !batch) return undefined;
  const slug = single?.toLowerCase() ?? (headBranch as string).slice(FILE_BRANCH_PREFIX.length);
  const briefName = `tasks-${slug}.md`;
  const briefPath = path.join(boardDir, 'briefs', briefName);
  if (!existsSync(briefPath)) return undefined;
  let entries: EnqueueEntry[];
  try {
    entries = briefToEnqueueEntries(parseBrief(readFileSync(briefPath, 'utf8')));
  } catch {
    return undefined;
  }
  if (single) entries = entries.filter((e) => e.taskId === single);
  if (single && entries.length !== 1) return undefined;
  // One enqueue per task, so a refused task does not hold back the rest of its batch.
  const done = entries.filter((e) => enqueueFiledEntry(boardDir, e, deps)).map((e) => e.taskId);
  if (done.length === 0) return undefined;
  return `auto-enqueued ${done.join(', ')} from ${briefName} (filing #${pr} landed)`;
}

/** Enqueue one filed task when its file on main allows it; true when it was enqueued. */
function enqueueFiledEntry(boardDir: string, entry: EnqueueEntry, deps: FilingEnqueueDeps) {
  const { taskId } = entry;
  try {
    const raw = deps.readTaskOnMain(taskId);
    if (raw === undefined || !readDispatchFacts(raw)?.eligible) return false;
    const blocked = blockedOnlyPaths(raw, deps.blockedPaths ?? []);
    if (blocked) {
      logBlockedOnce(boardDir, taskId, blockedOnlyLine(taskId, blocked), deps);
      return false;
    }
    if (isOnBoard(boardDir, taskId)) return false;
    deps.enqueue([entry]);
    return true;
  } catch {
    return false;
  }
}

/** The task file for `taskId` as it is on `origin/main` (what a landed filing put there). */
export function readTaskOnMain(
  run: CommandRunner,
  cwd: string,
  taskId: string,
): string | undefined {
  const ls = run('git', ['ls-tree', '--name-only', 'origin/main', 'backlog/tasks/'], { cwd });
  if (ls.status !== 0) return undefined;
  const prefix = `backlog/tasks/${taskId} - `.toLowerCase();
  const file = ls.stdout.split('\n').find((l) => l.toLowerCase().startsWith(prefix));
  if (!file) return undefined;
  const show = run('git', ['show', `origin/main:${file}`], { cwd });
  return show.status === 0 ? show.stdout : undefined;
}
