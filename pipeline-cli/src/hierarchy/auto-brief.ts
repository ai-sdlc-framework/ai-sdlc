/**
 * Auto-brief (AISDLC-930): a task filed with `cli-file task --pr` gets a one-entry
 * dispatch brief, so the board sees it without the planner remembering to write one.
 * A hand-written brief is still needed for dependencies, sequence groups and holds.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { load as loadYaml } from 'js-yaml';

import {
  boardStateOf,
  DEFAULT_BOARD_DIR,
  loadEligibilityContext,
  memoGraphSource,
  type GraphSource,
} from '../dispatch/board.js';
import { matchesAnyGlob } from '../pipeline/ast-gate.js';
import { parseSimpleYaml } from '../steps/01-validate.js';
import { parseBrief, renderBriefBlock } from './brief-format.js';
import { PRIORITY_RANK } from './brief.js';
import { isValidTaskId } from './validate.js';

/** What a task file says about dispatching it. */
export interface TaskDispatchFacts {
  id: string;
  /** False for `dispatchable: false`, a `blocked.reason`, or a finished status. */
  eligible: boolean;
  priority?: number;
}

/** Read the dispatch facts out of a task file's frontmatter; undefined when it has none. */
export function readDispatchFacts(raw: string): TaskDispatchFacts | undefined {
  const text = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  if (text === undefined) return undefined;
  let fm: Record<string, unknown>;
  try {
    fm = parseSimpleYaml(text);
  } catch {
    return undefined;
  }
  const id = typeof fm.id === 'string' ? fm.id.toUpperCase() : '';
  if (!isValidTaskId(id)) return undefined;
  const blocked = fm.blocked as { reason?: unknown } | undefined;
  const hasBlock = typeof blocked === 'object' && blocked !== null && Boolean(blocked.reason);
  const flag = fm.dispatchable;
  const dispatchable = !(flag === false || String(flag).toLowerCase() === 'false');
  const status = String(fm.status ?? '').toLowerCase();
  const finished = status === 'done' || status === 'superseded';
  const rank = PRIORITY_RANK[String(fm.priority ?? '').toLowerCase()];
  return {
    id,
    eligible: dispatchable && !hasBlock && !finished,
    ...(rank !== undefined ? { priority: rank } : {}),
  };
}

/** Strings of a YAML list value; anything else is empty. */
function strings(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim())
    : [];
}

/**
 * `spec.constraints.blockedPaths` of `<repo>/.ai-sdlc/agent-role.yaml` (AISDLC-1482); empty
 * when the file is absent or unreadable.
 */
export function readBlockedPaths(repo: string): string[] {
  try {
    const doc = loadYaml(readFileSync(path.join(repo, '.ai-sdlc', 'agent-role.yaml'), 'utf8')) as {
      spec?: { constraints?: { blockedPaths?: unknown } };
    };
    return strings(doc?.spec?.constraints?.blockedPaths);
  } catch {
    return [];
  }
}

/**
 * AISDLC-1482: the task's `references` plus `creates` when the list is non-empty and every entry
 * matches a blockedPaths glob, else undefined. Such a task has no part an executor may edit, so it
 * is never briefed or enqueued. Globs match as the `enforce-blocked-actions` hook does: `**`
 * crosses directories, `*` stays within a segment, case-insensitive. Command patterns such as
 * `gh pr merge*` never match a file path.
 */
export function blockedOnlyPaths(
  raw: string,
  blockedPaths: readonly string[],
): string[] | undefined {
  if (blockedPaths.length === 0) return undefined;
  const text = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  if (text === undefined) return undefined;
  let fm: Record<string, unknown>;
  try {
    fm = parseSimpleYaml(text);
  } catch {
    return undefined;
  }
  const paths = [...strings(fm.references), ...strings(fm.creates)];
  if (paths.length === 0) return undefined;
  const globs = blockedPaths.map((g) => g.toLowerCase());
  const norm = (p: string) => p.replace(/^\.\//, '').toLowerCase();
  return paths.every((p) => matchesAnyGlob(norm(p), globs)) ? paths : undefined;
}

/** The one line naming an all-blocked task, its paths and the next step. */
export function blockedOnlyLine(taskId: string, paths: readonly string[]): string {
  return `${taskId} not briefed or enqueued: every referenced path is in blockedPaths (${paths.join(', ')}); add dispatchable: false, or route the change to the operator (AISDLC-1482)`;
}

/** Briefs directory of a board. */
function briefsDir(boardDir: string): string {
  return path.join(boardDir, 'briefs');
}

/**
 * Write `briefs/tasks-<id>.md` for a task file. Returns the path written, or undefined
 * when the task is not dispatchable, every path it references is blocked (AISDLC-1482), or a
 * brief of that name already exists.
 */
export function writeAutoBrief(
  repo: string,
  taskFile: string,
  boardDir: string = path.join(repo, DEFAULT_BOARD_DIR),
  fixes?: { fixesPr: number; prHeadRef: string },
): string | undefined {
  const raw = readFileSync(taskFile, 'utf8');
  const facts = readDispatchFacts(raw);
  if (!facts?.eligible) return undefined;
  if (blockedOnlyPaths(raw, readBlockedPaths(repo))) return undefined;
  const dest = path.join(briefsDir(boardDir), `tasks-${facts.id.toLowerCase()}.md`);
  if (existsSync(dest)) return undefined;
  mkdirSync(path.dirname(dest), { recursive: true });
  const block = renderBriefBlock([
    {
      task: facts.id,
      after: [],
      wave: 1,
      ...(facts.priority !== undefined ? { priority: facts.priority } : {}),
      ...(fixes ? { fixesPr: fixes.fixesPr, prHeadRef: fixes.prHeadRef } : {}),
    },
  ]);
  writeFileSync(
    dest,
    `# Dispatch brief: ${facts.id}\n\nWritten by \`cli-file task --pr\` (AISDLC-930). One independent task; no dependencies, sequence group or hold.\n\n${block}\n`,
  );
  return dest;
}

/**
 * AISDLC-1800: write `briefs/<name>.md` with one entry for each dispatchable task of a batch
 * filing; a task whose every path is blocked gets no entry (the caller prints why). Returns the
 * path written, or undefined when no task has an entry or a brief of that name already exists.
 */
export function writeBatchBrief(
  repo: string,
  taskFiles: readonly string[],
  name: string,
  boardDir: string = path.join(repo, DEFAULT_BOARD_DIR),
): string | undefined {
  const blocked = readBlockedPaths(repo);
  const entries = taskFiles.flatMap((file) => {
    const raw = readFileSync(file, 'utf8');
    const facts = readDispatchFacts(raw);
    if (!facts?.eligible || blockedOnlyPaths(raw, blocked)) return [];
    const priority = facts.priority !== undefined ? { priority: facts.priority } : {};
    return [{ task: facts.id, after: [], wave: 1, ...priority }];
  });
  const dest = path.join(briefsDir(boardDir), `${name}.md`);
  if (entries.length === 0 || existsSync(dest)) return undefined;
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(
    dest,
    `# Dispatch brief: ${name}\n\nWritten by \`cli-file task <path>... --pr\` (AISDLC-1800). Independent tasks; no sequence group or hold.\n\n${renderBriefBlock(entries)}\n`,
  );
  return dest;
}

/**
 * AISDLC-1994: why {@link writeAutoBrief} or {@link writeBatchBrief} wrote nothing for `taskFiles`
 * at `boardDir` under the brief name `name` (without `.md`).
 */
export function noBriefReason(
  repo: string,
  taskFiles: readonly string[],
  name: string,
  boardDir: string,
): string {
  const blocked = readBlockedPaths(repo);
  const briefable = taskFiles.some((file) => {
    const raw = readFileSync(file, 'utf8');
    return readDispatchFacts(raw)?.eligible && !blockedOnlyPaths(raw, blocked);
  });
  if (briefable) return `${path.join(briefsDir(boardDir), `${name}.md`)} already exists`;
  return 'no task is dispatchable (dispatchable: false, blocked.reason, finished status, no task id in the frontmatter, or only blockedPaths referenced)';
}

/** A dependency an unbriefed task waits on; `missing` when no task file has that id. */
export interface WaitingDependency {
  id: string;
  missing: boolean;
}

/** Unbriefed tasks split by whether a brief would make them claimable now (AISDLC-1475). */
export interface UnbriefedScan {
  /** No unmet dependency: a brief queues them claimable. */
  ready: string[];
  /** At least one dependency not done: a brief would queue them held. */
  waiting: { taskId: string; waitsOn: WaitingDependency[] }[];
}

/**
 * Dispatchable open tasks under `<workDir>/backlog/tasks` that are on no brief and not on
 * the board: nothing would ever queue them. A task whose `dependencies` are not all done goes
 * to `waiting` with the unmet ids, using the claim rule (AISDLC-1475): done when the board has a
 * landed marker or the task file is completed on main; an id with no task file is unmet.
 */
export function scanUnbriefed(
  workDir: string,
  boardDir: string,
  graphOf: GraphSource = memoGraphSource(),
): UnbriefedScan {
  const tasksDir = path.join(workDir, 'backlog', 'tasks');
  if (!existsSync(tasksDir)) return { ready: [], waiting: [] };
  const briefed = new Set<string>();
  const bdir = briefsDir(boardDir);
  if (existsSync(bdir)) {
    for (const f of readdirSync(bdir)) {
      if (!f.endsWith('.md')) continue;
      try {
        for (const e of parseBrief(readFileSync(path.join(bdir, f), 'utf8')).entries) {
          briefed.add(e.task);
        }
      } catch {
        /* an unparsable brief names no task */
      }
    }
  }
  let landed: ReadonlySet<string> | undefined;
  const unmetOf = (raw: string): WaitingDependency[] => {
    const text = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
    const deps = strings(parseSimpleYaml(text).dependencies).map((d) => d.toUpperCase());
    if (deps.length === 0) return [];
    const graph = graphOf(workDir);
    landed ??= loadEligibilityContext(boardDir, workDir, graphOf).doneTaskIds;
    const out: WaitingDependency[] = [];
    for (const id of deps) {
      if (landed.has(id)) continue;
      const node = graph.nodes.get(id.toLowerCase());
      if (node?.status === 'completed') continue;
      out.push({ id, missing: node === undefined });
    }
    return out;
  };
  const scan: UnbriefedScan = { ready: [], waiting: [] };
  for (const f of readdirSync(tasksDir).sort()) {
    if (!f.endsWith('.md')) continue;
    const raw = readFileSync(path.join(tasksDir, f), 'utf8');
    const facts = readDispatchFacts(raw);
    if (!facts?.eligible || briefed.has(facts.id) || boardStateOf(boardDir, facts.id)) continue;
    const waitsOn = unmetOf(raw);
    if (waitsOn.length > 0) scan.waiting.push({ taskId: facts.id, waitsOn });
    else scan.ready.push(facts.id);
  }
  return scan;
}

/** One `unbriefed, waiting` line entry: `<id> waits on <dep>[ (no task file)], ...`. */
export function formatWaiting(w: { taskId: string; waitsOn: WaitingDependency[] }): string {
  const deps = w.waitsOn.map((d) => (d.missing ? `${d.id} (no task file)` : d.id)).join(', ');
  return `${w.taskId} waits on ${deps}`;
}
