/**
 * The last errors of failed tasks (AISDLC-1695), quoted by the watchdog and by
 * `orient --role planner` through the timeline reader, so both see what `cli-logs` shows.
 * Bounded: only the end of each file is read, and each quote is cut.
 *
 * @module telemetry/task-errors
 */

import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { repoIdFor } from '@ai-sdlc/reference/log';

import { LEVEL_RANK, loadSources, selectTimeline, type TimelineRecord } from './timeline.js';
import { WORK_ITEM_ID_SOURCE } from '../dispatch/work-item-id.js';

/** Characters of one quoted line. */
export const QUOTE_CHARS = 160;
/** How far before a failure its records are looked for. */
const WINDOW_MS = 24 * 3_600_000;
const TAIL_BYTES = 8 * 1024 * 1024;
const TASK_ID = new RegExp(`^${WORK_ITEM_ID_SOURCE}$`, 'i');

export interface TaskErrorOptions {
  boardDir: string;
  repoRoot: string;
  env?: Record<string, string | undefined>;
  /** Records older than a day before this are not read. */
  failedSinceMs: number;
  /** Lines per task. */
  count?: number;
}

const quote = (r: TimelineRecord): string => {
  const line = `${r.ts.slice(0, 19)}Z ${r.source} ${r.msg}`;
  return line.length > QUOTE_CHARS ? `${line.slice(0, QUOTE_CHARS - 3)}...` : line;
};

/** Errors first, then warnings fill the places left; in time order. */
function lastOf(records: readonly TimelineRecord[], count: number): TimelineRecord[] {
  const errors = records.filter((r) => LEVEL_RANK[r.level] >= LEVEL_RANK.error).slice(-count);
  const room = count - errors.length;
  const warns = room > 0 ? records.filter((r) => r.level === 'warn').slice(-room) : [];
  return [...errors, ...warns].sort((a, b) => a.ts.localeCompare(b.ts));
}

/** Quoted lines per task id; a task with none, and any read failure, has no entry. */
export function lastErrors(
  taskIds: readonly string[],
  opts: TaskErrorOptions,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (taskIds.length === 0) return out;
  try {
    const env = opts.env ?? process.env;
    const sinceMs = opts.failedSinceMs - WINDOW_MS;
    const sources = loadSources(
      { task: taskIds[0]! },
      {
        env,
        boardDir: opts.boardDir,
        artifactsDirs: [
          env.ARTIFACTS_DIR ?? path.join(opts.repoRoot, 'artifacts'),
          path.join(path.dirname(path.resolve(opts.boardDir)), 'artifacts'),
        ],
        sinceMs,
        tailBytes: TAIL_BYTES,
      },
    );
    const projectId = repoIdFor(opts.repoRoot);
    for (const id of taskIds) {
      const timeline = selectTimeline(
        sources,
        { task: id },
        { ...(projectId ? { projectId } : {}), sinceMs, minLevel: 'warn' },
      );
      const lines = lastOf(timeline.records, opts.count ?? 2).map(quote);
      if (lines.length > 0) out.set(id, lines);
    }
  } catch {
    // a quote is extra: the caller's report never depends on it
  }
  return out;
}

export interface FailedTaskErrors {
  taskId: string;
  lines: string[];
}

/** The newest failed tasks on the board with their last errors. */
export function failedTaskErrors(
  opts: Omit<TaskErrorOptions, 'failedSinceMs'> & { maxTasks?: number },
): FailedTaskErrors[] {
  const dir = path.join(opts.boardDir, 'failed');
  const failedAt = new Map<string, number>();
  try {
    for (const name of readdirSync(dir)) {
      const id = /^(.+?)\.(verdict|diagnostic)\.json$/.exec(name)?.[1];
      if (!id || !TASK_ID.test(id)) continue;
      const at = statSync(path.join(dir, name)).mtimeMs;
      failedAt.set(id, Math.max(at, failedAt.get(id) ?? 0));
    }
  } catch {
    return [];
  }
  const newest = [...failedAt].sort((a, b) => b[1] - a[1]).slice(0, opts.maxTasks ?? 5);
  if (newest.length === 0) return [];
  const quotes = lastErrors(
    newest.map(([id]) => id),
    { ...opts, failedSinceMs: Math.min(...newest.map(([, at]) => at)) },
  );
  return newest.flatMap(([taskId]) => {
    const lines = quotes.get(taskId);
    return lines ? [{ taskId, lines }] : [];
  });
}
