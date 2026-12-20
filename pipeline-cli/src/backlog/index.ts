/**
 * RFC-0066 phase 1: the backlog read calls as library functions (`@ai-sdlc/pipeline-cli/backlog`).
 *
 * Every call takes the project root explicitly, writes no file and starts no process. A list is
 * paged and the page size is clamped in code.
 */

import { readFileSync } from 'node:fs';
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

export interface TaskCriterion {
  number: number;
  checked: boolean;
  text: string;
}

export interface TaskSection {
  heading: string;
  markdown: string;
  criteria?: TaskCriterion[];
}

export interface BacklogTaskDetail extends BacklogTask {
  assignee?: string[];
  references?: string[];
  created_date?: string;
  updated_date?: string;
  completed_date?: string;
  milestone?: string;
  parent_task_id?: string;
  parentTaskId?: string;
  dispatchable?: boolean;
  dispatchableReason?: string;
  blocked?: { reason?: string };
  permittedExternalPaths?: string[];
  drift_status?: string;
  sections?: TaskSection[];
  sectionsTruncated?: boolean;
}

/** Size bounds of the body in one answer. */
export const MAX_SECTIONS = 32;
export const MAX_SECTION_CHARS = 16 * 1024;
export const MAX_BODY_CHARS = 48 * 1024;
const MAX_CRITERIA = 100;
const MAX_LIST = 50;

const str = (v: unknown): string | undefined => {
  if (v instanceof Date)
    return Number.isNaN(v.getTime()) ? undefined : v.toISOString().slice(0, 10);
  if (typeof v === 'number') return String(v);
  return typeof v === 'string' && v.trim() ? v : undefined;
};

const strList = (v: unknown): string[] | undefined => {
  const items = (Array.isArray(v) ? v : typeof v === 'string' ? [v] : [])
    .map((x) => str(x))
    .filter((x): x is string => x !== undefined)
    .slice(0, MAX_LIST);
  return Array.isArray(v) || typeof v === 'string' ? items : undefined;
};

/** A line that is one HTML comment; a comment closes with `-->` or `--!>`. */
function isCommentLine(line: string): boolean {
  const t = line.trim();
  if (!t.startsWith('<!--')) return false;
  const rest = t.slice(4);
  return rest.endsWith('-->') || rest.endsWith('--!>');
}

/** The `##` sections of a task body, in file order, bounded. */
export function parseTaskSections(raw: string): { sections: TaskSection[]; truncated: boolean } {
  const m = raw.match(/^---\n[\s\S]*?\n---\n?/);
  const body = (m ? raw.slice(m[0].length) : raw).replace(/\r\n/g, '\n');
  const lines = body.split('\n').filter((l) => !isCommentLine(l));
  const found: { heading: string; lines: string[] }[] = [];
  let fence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = !fence ? /^##\s+(.+?)\s*$/.exec(line) : null;
    if (h) found.push({ heading: h[1]!, lines: [] });
    else found.at(-1)?.lines.push(line);
  }
  let truncated = found.length > MAX_SECTIONS;
  let budget = MAX_BODY_CHARS;
  const sections: TaskSection[] = [];
  for (const f of found.slice(0, MAX_SECTIONS)) {
    let markdown = f.lines.join('\n').trim();
    const limit = Math.min(MAX_SECTION_CHARS, budget);
    if (markdown.length > limit) {
      markdown = markdown.slice(0, limit);
      truncated = true;
    }
    budget -= markdown.length;
    const section: TaskSection = { heading: f.heading, markdown };
    if (/^acceptance criteria$/i.test(f.heading)) {
      const criteria: TaskCriterion[] = [];
      for (const line of markdown.split('\n')) {
        const c = /^\s*-\s*\[( |x|X)\]\s*(?:#(\d+)\s+)?(.*)$/.exec(line);
        if (c && criteria.length < MAX_CRITERIA) {
          criteria.push({
            number: c[2] ? Number(c[2]) : criteria.length + 1,
            checked: c[1] !== ' ',
            text: c[3]!.trim(),
          });
        }
      }
      section.criteria = criteria;
    }
    sections.push(section);
  }
  return { sections, truncated };
}

/** The typed frontmatter keys and ordered body sections of one task; a key the file lacks is absent. */
export function toTaskDetail(task: BacklogTask, raw: string | null): BacklogTaskDetail {
  const x = task.extras;
  const detail: BacklogTaskDetail = { ...task };
  const put = <K extends keyof BacklogTaskDetail>(k: K, v: BacklogTaskDetail[K] | undefined) => {
    if (v !== undefined) detail[k] = v;
  };
  put('assignee', strList(x.assignee));
  put('references', strList(x.references));
  put('created_date', str(x.created_date));
  put('updated_date', str(x.updated_date));
  put('completed_date', str(x.completed_date));
  put('milestone', str(x.milestone));
  put('parent_task_id', str(x.parent_task_id));
  put('parentTaskId', str(x.parentTaskId));
  put('dispatchable', typeof x.dispatchable === 'boolean' ? x.dispatchable : undefined);
  put('dispatchableReason', str(x.dispatchableReason));
  const reason =
    x.blocked && typeof x.blocked === 'object'
      ? str((x.blocked as Record<string, unknown>).reason)
      : undefined;
  put('blocked', reason !== undefined ? { reason } : undefined);
  put('permittedExternalPaths', strList(x.permittedExternalPaths));
  put('drift_status', str(x.drift_status));
  if (raw !== null) {
    const { sections, truncated } = parseTaskSections(raw);
    detail.sections = sections;
    if (truncated) detail.sectionsTruncated = true;
  }
  return detail;
}

/** One task by id (case-insensitive), or null when no file carries it. */
export function showBacklogTask(projectRoot: string, taskId: string): BacklogTaskDetail | null {
  const want = taskId.trim().toLowerCase();
  if (!want) return null;
  const { tasks } = readBacklogTasks({ workDir: path.resolve(projectRoot) });
  const task = tasks.find((t) => t.id.toLowerCase() === want);
  if (!task) return null;
  let raw: string | null = null;
  try {
    raw = readFileSync(task.filePath, 'utf8');
  } catch {
    // best-effort: the typed fields still answer
  }
  return toTaskDetail(task, raw);
}
