/**
 * One timeline of a task run (RFC-0071 phase 4, AISDLC-1695): the shared log folder,
 * `timings.jsonl`, the orchestrator events and this checkout's board files, merged by timestamp.
 *
 * Read only. A missing file, a malformed line and a half-written last line are skipped and counted.
 * Every free text passes {@link redactText} on the way out, and only known fields are carried.
 *
 * The machine-wide files (shared log, timings) hold every repository, so only records naming this
 * one are kept unless all projects are asked for. The board files and events live in the checkout.
 * The desktop log belongs to the app, not to a repository.
 *
 * @module telemetry/timeline
 */

import { closeSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import path from 'node:path';

import { redactText, resolveLogDir, sanitizeAttrs } from '@ai-sdlc/reference/log';

import { redactArgv } from '../hierarchy/gh-calls.js';
import { DESKTOP_LOG_FILE, desktopLogDir, parseDesktopLog } from './desktop-log.js';
import { sanitizeSpan, spanKey, timingsFiles } from './timings.js';
import { WORK_ITEM_ID_SOURCE } from '../dispatch/work-item-id.js';

export type TimelineLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';
export const LEVEL_RANK: Record<TimelineLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  fatal: 4,
};

export const COMPONENTS = [
  'orchestrator',
  'pipeline-cli',
  'control-service',
  'hierarchy',
  'desktop',
  'desktop-rust',
  'desktop-web',
] as const;
export type TimelineComponent = (typeof COMPONENTS)[number];

export type Selector = { task: string } | { trace: string } | { component: TimelineComponent };

export interface TimelineRecord {
  ts: string;
  level: TimelineLevel;
  /** Which file the record came from: `log/pipeline-cli`, `timings`, `gh-calls`, ... */
  source: string;
  component: string;
  msg: string;
  taskId?: string;
  traceId?: string;
  /** The repository the record names; absent when it names none. */
  project?: string;
}

interface Loaded extends TimelineRecord {
  /** `machine` files hold every repository; the others are selected by their place. */
  scope: 'machine' | 'checkout' | 'desktop';
}

export interface SkippedCounts {
  /** Sources with no readable file. */
  missing: string[];
  malformed: number;
  partial: number;
}

export interface Sources {
  records: Loaded[];
  skipped: SkippedCounts;
}

export interface SourceOptions {
  env?: Record<string, string | undefined>;
  /** The checkout's dispatch board. */
  boardDir: string;
  /** Folders holding `_orchestrator/events-*.jsonl`. */
  artifactsDirs: readonly string[];
  /** Records before this time are not needed. */
  sinceMs?: number;
  /** Read only the end of each file. */
  tailBytes?: number;
}

export interface SelectOptions {
  /** The identity of the current repository (`repoIdFor`). */
  projectId?: string;
  allProjects?: boolean;
  sinceMs?: number;
  minLevel?: TimelineLevel;
}

export interface Timeline {
  records: TimelineRecord[];
  skipped: SkippedCounts;
  /** Matching records left out because they name no project. */
  noProject: number;
}

const TASK_ID = new RegExp(`^${WORK_ITEM_ID_SOURCE}$`, 'i');
const TRACE_ID = /^[0-9a-f]{32}$/;
const PROJECT = /^[A-Za-z0-9._~:/%-]{1,250}#[0-9a-f]{40,64}$/;
const COMPONENT_NAME = /^[a-z][a-z-]{0,39}$/;
const LOG_DAY_FILE = /^([a-z][a-z-]*)-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const EVENT_FILE = /^events-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const LOG_COMPONENTS = ['orchestrator', 'pipeline-cli', 'control-service'];

const oneLine = (v: unknown): string => redactText(String(v ?? '').replace(/\s+/g, ' '));
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const matching = (v: unknown, re: RegExp): string | undefined =>
  typeof v === 'string' && re.test(v) ? v : undefined;
const isoOf = (v: unknown): string | undefined => {
  const t = typeof v === 'string' ? Date.parse(v) : Number.NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
};
const levelOf = (v: unknown): TimelineLevel =>
  typeof v === 'string' && Object.hasOwn(LEVEL_RANK, v) ? (v as TimelineLevel) : 'info';

const ids = (r: Record<string, unknown>): Pick<TimelineRecord, 'taskId' | 'traceId'> => {
  const taskId = matching(r.taskId, TASK_ID);
  const traceId = matching(r.traceId, TRACE_ID);
  return { ...(taskId ? { taskId } : {}), ...(traceId ? { traceId } : {}) };
};

const fields = (pairs: ReadonlyArray<[string, unknown]>): string =>
  pairs
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    .map(([k, v]) => `${k}: ${v as string}`)
    .join(', ');

/** The complete lines of `file` and its unterminated last one; undefined when it cannot be read. */
function readText(file: string, tailBytes?: number): { lines: string[]; last: string } | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const start = tailBytes === undefined ? 0 : Math.max(0, size - tailBytes);
    const buf = Buffer.alloc(size - start);
    const n = readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8', 0, n).split('\n');
    // A tail starts inside a line, which is not a damaged one.
    if (start > 0) lines.shift();
    const last = lines.pop() ?? '';
    return { lines, last };
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const listDir = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};

/** A record from one parsed JSON line, or null when it has no usable time. */
type Mapper = (r: Record<string, unknown>) => Loaded | null;

const logRecord: Mapper = (r) => {
  const ts = isoOf(r.ts);
  const component = matching(r.component, COMPONENT_NAME);
  if (!ts || !component) return null;
  const attrs = sanitizeAttrs(isRecord(r.attrs) ? r.attrs : {});
  const extra = fields(Object.entries(attrs));
  const err = isRecord(r.err) ? oneLine(`${r.err.name}: ${r.err.message}`) : '';
  const project = matching(r.project, PROJECT);
  return {
    ts,
    level: levelOf(r.level),
    source: `log/${component}`,
    component,
    msg: oneLine([r.msg, extra ? `(${extra})` : '', err].filter(Boolean).join(' ')),
    ...ids(r),
    ...(project ? { project } : {}),
    scope: 'machine',
  };
};

const timingRecord: Mapper = (r) => {
  const span = sanitizeSpan(r);
  if (!span || typeof r.startedAt !== 'string' || !isoOf(r.startedAt)) return null;
  const failed = (span.exitCode !== null && span.exitCode !== 0) || span.signal !== undefined;
  const parts = [
    spanKey(span),
    span.waitedOn ? `waited on ${span.waitedOn}` : '',
    `exit ${span.exitCode ?? 'unknown'}`,
    `${span.durationMs}ms`,
    span.signal ?? '',
  ];
  return {
    ts: span.startedAt,
    level: failed ? 'warn' : 'info',
    source: 'timings',
    component: 'pipeline-cli',
    msg: oneLine(parts.filter(Boolean).join(', ')),
    ...(span.taskId ? { taskId: span.taskId } : {}),
    ...(span.traceId ? { traceId: span.traceId } : {}),
    ...(span.project ? { project: span.project } : {}),
    scope: 'machine',
  };
};

const checkout = (
  source: string,
  component: string,
  ts: string,
  level: TimelineLevel,
  msg: string,
  r: Record<string, unknown>,
): Loaded => ({
  ts,
  level,
  source,
  component,
  msg: oneLine(msg),
  ...ids(r),
  scope: 'checkout',
});

const eventRecord: Mapper = (r) => {
  const ts = isoOf(r.ts);
  if (!ts || typeof r.type !== 'string') return null;
  const level = /fail|error|escalat|crash/i.test(r.type)
    ? 'error'
    : /warn|stuck|block|reject|stall|exhaust/i.test(r.type)
      ? 'warn'
      : 'info';
  const extra = fields(
    ['reason', 'detail', 'message', 'error', 'outcome', 'status', 'step'].map((k) => [k, r[k]]),
  );
  return checkout('events', 'orchestrator', ts, level, extra ? `${r.type} (${extra})` : r.type, r);
};

const boardRecord: Mapper = (r) => {
  const ts = isoOf(r.at);
  if (!ts || typeof r.event !== 'string') return null;
  const level = /stall|fail|error/i.test(r.event) ? 'warn' : 'info';
  const extra = fields(['reason', 'pid', 'ageSec'].map((k) => [k, r[k]]));
  return checkout(
    'board-events',
    'hierarchy',
    ts,
    level,
    extra ? `${r.event} (${extra})` : r.event,
    r,
  );
};

const tickRecord: Mapper = (r) => {
  const ts = isoOf(r.startedAt);
  if (!ts || typeof r.event !== 'string') return null;
  const failed = r.event === 'aborted' || (typeof r.exitCode === 'number' && r.exitCode !== 0);
  const extra = fields(['exitCode', 'durationMs', 'failedStep', 'msg'].map((k) => [k, r[k]]));
  return checkout(
    'tick-log',
    'hierarchy',
    ts,
    failed ? 'error' : 'info',
    extra ? `${r.event} (${extra})` : r.event,
    r,
  );
};

const ghRecord: Mapper = (r) => {
  const ts = isoOf(r.at);
  if (!ts || !Array.isArray(r.argv)) return null;
  const argv = redactArgv(r.argv.map(String)).join(' ');
  const level = r.rateLimited === true ? 'error' : r.exit === 0 ? 'info' : 'warn';
  const error = typeof r.error === 'string' ? `, ${r.error}` : '';
  // The outcome comes first so that cutting a long command never loses it.
  return checkout(
    'gh-calls',
    'hierarchy',
    ts,
    level,
    `gh exit ${String(r.exit)}${error}: ${argv}`,
    r,
  );
};

/** Which sources a selector can draw from. */
function wanted(selector: Selector): {
  logs: string[];
  timings: boolean;
  events: boolean;
  board: boolean;
  desktop: boolean;
} {
  if (!('component' in selector)) {
    return { logs: LOG_COMPONENTS, timings: true, events: true, board: true, desktop: false };
  }
  const c = selector.component;
  return {
    logs: LOG_COMPONENTS.filter((l) => l === c),
    timings: c === 'pipeline-cli',
    events: c === 'orchestrator',
    board: c === 'hierarchy',
    desktop: c.startsWith('desktop'),
  };
}

/** True when the record could ever be selected, so the rest is not kept in memory. */
function couldMatch(r: Loaded, selector: Selector): boolean {
  if ('trace' in selector) return r.traceId === selector.trace;
  if ('task' in selector) return r.taskId !== undefined || r.traceId !== undefined;
  return true;
}

/** Read every source the selector can draw from. */
export function loadSources(selector: Selector, opts: SourceOptions): Sources {
  const env = opts.env ?? process.env;
  const want = wanted(selector);
  const records: Loaded[] = [];
  const skipped: SkippedCounts = { missing: [], malformed: 0, partial: 0 };
  const sinceDay =
    opts.sinceMs === undefined ? '' : new Date(opts.sinceMs).toISOString().slice(0, 10);

  const keep = (r: Loaded): void => {
    if (couldMatch(r, selector)) records.push(r);
  };

  function jsonLine(line: string, map: Mapper): boolean {
    try {
      const v = JSON.parse(line) as unknown;
      const rec = isRecord(v) ? map(v) : null;
      if (rec) keep(rec);
      return rec !== null;
    } catch {
      return false;
    }
  }

  /** Read the files of one source; `files` lists those that exist, whatever their age. */
  function read(source: string, files: readonly string[], map: Mapper): void {
    let found = false;
    for (const file of files) {
      const text = readText(file, opts.tailBytes);
      if (!text) continue;
      found = true;
      for (const line of text.lines) {
        if (line.trim() && !jsonLine(line, map)) skipped.malformed++;
      }
      if (text.last.trim() && !jsonLine(text.last, map)) skipped.partial++;
    }
    if (!found) skipped.missing.push(source);
  }

  /** Day-named files of a folder: the ones from `sinceDay` on, or one that marks the source present. */
  function dayFiles(dir: string, day: (name: string) => string | undefined): string[] {
    const all = listDir(dir).filter((n) => day(n) !== undefined);
    const recent = all.filter((n) => day(n)! >= sinceDay);
    return (recent.length > 0 ? recent : all.slice(-1)).map((n) => path.join(dir, n));
  }

  const logDir = resolveLogDir(env as NodeJS.ProcessEnv);
  for (const component of want.logs) {
    const files = logDir
      ? dayFiles(logDir, (n) => {
          const m = LOG_DAY_FILE.exec(n);
          return m?.[1] === component ? m[2] : undefined;
        })
      : [];
    read(`log/${component}`, files, logRecord);
  }
  if (want.timings) {
    read(
      'timings',
      timingsFiles(env as NodeJS.ProcessEnv).flatMap((f) => (f ? [f] : [])),
      timingRecord,
    );
  }
  if (want.events) {
    const files = [...new Set(opts.artifactsDirs.map((d) => path.resolve(d)))].flatMap((d) =>
      dayFiles(path.join(d, '_orchestrator'), (n) => EVENT_FILE.exec(n)?.[1]),
    );
    read('events', files, eventRecord);
  }
  if (want.board) {
    read('board-events', [path.join(opts.boardDir, 'board-events.jsonl')], boardRecord);
    read('tick-log', [path.join(opts.boardDir, 'tick-log.jsonl')], tickRecord);
    read('gh-calls', [path.join(opts.boardDir, 'gh-calls.jsonl')], ghRecord);
  }
  if (want.desktop) {
    const dir = desktopLogDir(env);
    let found = false;
    for (const name of listDir(dir).filter((n) => DESKTOP_LOG_FILE.test(n))) {
      const text = readText(path.join(dir, name), opts.tailBytes);
      if (!text) continue;
      found = true;
      const parsed = parseDesktopLog(text.lines);
      skipped.malformed += parsed.malformed;
      if (text.last.trim()) skipped.partial++;
      for (const d of parsed.records) {
        keep({
          ...d,
          source: d.component.replace('desktop-', 'desktop/'),
          msg: oneLine(d.msg),
          scope: 'desktop',
        });
      }
    }
    if (!found) skipped.missing.push('desktop');
  }
  return { records, skipped };
}

/** The records of one selector, filtered and ordered by time. */
export function selectTimeline(
  sources: Sources,
  selector: Selector,
  opts: SelectOptions = {},
): Timeline {
  const current = (r: Loaded): boolean =>
    r.scope !== 'machine' || (r.project !== undefined && r.project === opts.projectId);
  const eligible = (r: Loaded): boolean => opts.allProjects === true || current(r);

  let matches: (r: Loaded) => boolean;
  if ('trace' in selector) {
    matches = (r) => r.traceId === selector.trace;
  } else if ('task' in selector) {
    const task = selector.task.toUpperCase();
    const own = (r: Loaded): boolean => r.taskId?.toUpperCase() === task;
    // A record with no task id of its own (a gh call) joins through the run's trace id.
    const traces = new Set(
      sources.records.filter((r) => own(r) && eligible(r) && r.traceId).map((r) => r.traceId),
    );
    matches = (r) =>
      own(r) || (r.taskId === undefined && r.traceId !== undefined && traces.has(r.traceId));
  } else {
    const c = selector.component;
    matches = (r) =>
      c === 'desktop'
        ? r.scope === 'desktop'
        : // A record from the log folder or a file of that part.
          r.component === c;
  }

  const minRank = LEVEL_RANK[opts.minLevel ?? 'debug'];
  const picked = sources.records.filter(
    (r) =>
      matches(r) &&
      LEVEL_RANK[r.level] >= minRank &&
      (opts.sinceMs === undefined || Date.parse(r.ts) >= opts.sinceMs),
  );
  const noProject = opts.allProjects
    ? 0
    : picked.filter((r) => r.scope === 'machine' && r.project === undefined).length;
  const records = picked
    .filter(eligible)
    .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
    .map((r) => {
      const { scope, ...record } = r;
      void scope;
      return record;
    });
  return { records, skipped: sources.skipped, noProject };
}

/** One record as printed: time, level, source, task and message. */
export function formatRecord(r: TimelineRecord, withProject = false): string {
  const project = withProject && r.project ? ` [${redactText(r.project.split('#')[0])}]` : '';
  const task = r.taskId ? ` ${r.taskId}` : '';
  return `${r.ts} ${r.level.padEnd(5)} ${r.source}${project}${task} ${r.msg}`;
}
