/**
 * RFC-0066 phase 1: the backlog read calls as library functions (`@ai-sdlc/pipeline-cli/backlog`).
 *
 * Every call takes the project root explicitly, writes no file and starts no process. A list is
 * paged and the page size is clamped in code.
 */

import path from 'node:path';

import { paginate, type Page, type PageOptions } from '../hierarchy/read.js';
import { readBacklogTasks, type BacklogTask } from './reader.js';

export { parseTaskFrontmatter, readBacklogTasks } from './reader.js';
export type { BacklogTask, ReadBacklogTasksOpts, ReadBacklogTasksResult } from './reader.js';

export type BacklogState = 'open' | 'completed';

export interface BacklogListResult extends Page<BacklogTask> {
  /** Set when `backlog/` is missing or unreadable; the page is then empty. */
  error: string | null;
}

/** One page of the tasks in a state, ordered by id. */
export function listBacklogTasks(
  projectRoot: string,
  state: BacklogState,
  opts: PageOptions = {},
): BacklogListResult {
  const { tasks, error } = readBacklogTasks({ workDir: path.resolve(projectRoot) });
  const page = paginate(
    tasks.filter((t) => t.fileLocation === state),
    opts,
  );
  return { ...page, error };
}

/** One task by id (case-insensitive), or null when no file carries it. */
export function showBacklogTask(projectRoot: string, taskId: string): BacklogTask | null {
  const want = taskId.trim().toLowerCase();
  if (!want) return null;
  const { tasks } = readBacklogTasks({ workDir: path.resolve(projectRoot) });
  return tasks.find((t) => t.id.toLowerCase() === want) ?? null;
}
