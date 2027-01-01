/**
 * The reads of runs behind both `cli-runs` and the control service (RFC-0072 Phase 3,
 * AISDLC-1905). The `read*` functions answer for one project only: a run of another project is
 * refused the same way as an unknown one. No argument is a path. Read only.
 *
 * @module runs/read
 */

import path from 'node:path';

import { isTraceId, repoIdFor } from '@ai-sdlc/reference/log';

import { mainCheckout, parseSince } from '../cli/logs.js';
import { now as clockNow } from '../clock.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import { loadSources, selectTimeline, type TimelineRecord } from '../telemetry/timeline.js';
import { readRunLive, type LiveSources, type RunLive } from './live.js';
import { resolveRunsDir, type Run } from './record.js';
import {
  clean,
  openToolCall,
  readTranscriptPage,
  REDACTION_NOTE,
  type ReaderEnv,
  type ToolCall,
  type TranscriptPage,
} from './transcript.js';
import { allRuns, inflightRunIds, numberedRuns, runWindow, toRow, type RunRow } from './view.js';

export const DEFAULT_RUN_PAGE = 100;
export const MAX_RUN_PAGE = 200;
/** Most characters of one entry's text, and of one log message. */
export const MAX_ENTRY_CHARS = 64 * 1024;
export const MAX_LOG_MSG_CHARS = 4000;
/** Most characters of one opened call's input, and of its output. */
export const MAX_CALL_CHARS = 256 * 1024;
export const MAX_RUN_AGENTS = 500;

const DAY_MS = 86_400_000;

export interface RunFilter {
  task?: string;
  sinceMs?: number;
  canary?: boolean;
}

/** The runs `cli-runs list` shows for a project, oldest first, and from when it records them. */
export function selectRuns(
  runs: readonly Run[],
  project: string | undefined,
  filter: RunFilter,
): { recordedSince?: string; selected: Array<{ run: Run; attempt: number }> } {
  const task = filter.task?.toUpperCase();
  const canary = (taskId: string): boolean => taskId.startsWith('CANARY-');
  const show = filter.canary === true || (task !== undefined && canary(task));
  const numbered = numberedRuns(runs, project);
  const recordedSince = numbered.find(({ run }) => show || !canary(run.taskId!))?.run.openedAt;
  const selected = numbered.filter(
    ({ run }) =>
      (show || !canary(run.taskId!)) &&
      (task === undefined || run.taskId!.toUpperCase() === task) &&
      Date.parse(run.openedAt!) >= (filter.sinceMs ?? -Infinity),
  );
  return { ...(recordedSince ? { recordedSince } : {}), selected };
}

export interface RunDetail extends RunRow {
  agentList: Array<{ agentId: string; agentType: string }>;
  /** Only while the run is running. */
  live?: RunLive;
}

/** What `cli-runs show` prints for one run. */
export function describeRun(
  run: Run,
  runs: readonly Run[],
  inflight: ReadonlySet<string>,
  reader: ReaderEnv,
  sources: LiveSources,
): RunDetail {
  const found = numberedRuns(runs, run.project).find((n) => n.run.runId === run.runId);
  const row = toRow(run, found?.attempt ?? 1, inflight, reader);
  const agents = [...new Map(run.agents.map((a) => [a.agentId, a])).values()].map((a) => ({
    agentId: a.agentId,
    agentType: a.agentType ?? 'agent',
  }));
  const live =
    row.outcome === 'running'
      ? readRunLive(run, { ...reader, ...sources, window: runWindow(run, runs) })
      : undefined;
  return { ...row, agentList: agents, ...(live ? { live } : {}) };
}

export interface RunsTarget extends ReaderEnv {
  projectRoot: string;
}

export type RunRefusal = {
  ok: false;
  reason: 'not-a-run-id' | 'not-in-record' | 'bad-since' | 'no-such-call';
};

const refusal = (reason: RunRefusal['reason']): RunRefusal => ({ ok: false, reason });

/** As `cli-runs --json` prints a value: JSON leaves C1 control characters as they are. */
const asPrinted = <T>(value: T): T => JSON.parse(clean(JSON.stringify(value))) as T;

const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}... (cut)` : text;

function pageOf<T>(
  all: readonly T[],
  cursor: string | undefined,
  limit: number | undefined,
): { items: T[]; cursor: string | null; total: number } {
  const from = cursor !== undefined && /^\d{1,15}$/.test(cursor) ? Number(cursor) : 0;
  const size = Math.min(Math.max(limit ?? DEFAULT_RUN_PAGE, 1), MAX_RUN_PAGE);
  const end = from + size;
  return {
    items: all.slice(from, end),
    cursor: end < all.length ? String(end) : null,
    total: all.length,
  };
}

function context(target: RunsTarget) {
  const env = target.env ?? process.env;
  const root = mainCheckout(target.projectRoot);
  const project = repoIdFor(root);
  // Without an identity a run cannot be told from another project's, so none is served.
  const runs = project === undefined ? [] : allRuns(resolveRunsDir(env, target.home));
  return {
    env,
    root,
    project,
    runs,
    boardDir: path.join(root, DEFAULT_BOARD_DIR),
    reader: { env, ...(target.home ? { home: target.home } : {}) },
  };
}

function findRun(ctx: ReturnType<typeof context>, runId: string): Run | RunRefusal {
  if (!isTraceId(runId)) return refusal('not-a-run-id');
  const run = ctx.runs.find((r) => r.runId === runId);
  return run && run.project === ctx.project && run.openedAt !== undefined
    ? run
    : refusal('not-in-record');
}

export function readRunList(
  target: RunsTarget,
  query: { task?: string; since?: string; canary?: boolean; cursor?: string; limit?: number } = {},
) {
  const sinceMs = query.since === undefined ? undefined : parseSince(query.since, clockNow());
  if (query.since !== undefined && sinceMs === undefined) return refusal('bad-since');
  const ctx = context(target);
  const { recordedSince, selected } = selectRuns(ctx.runs, ctx.project, {
    task: query.task,
    canary: query.canary,
    sinceMs,
  });
  const page = pageOf(selected, query.cursor, query.limit);
  const inflight = inflightRunIds(ctx.boardDir);
  return asPrinted({
    ok: true as const,
    ...(recordedSince ? { recordedSince } : {}),
    ...page,
    items: page.items.map(({ run, attempt }) => toRow(run, attempt, inflight, ctx.reader)),
  });
}

/** One page of a run's log records, through the reader `cli-logs --trace` uses. */
function logPage(
  ctx: ReturnType<typeof context>,
  run: Run,
  cursor: string | undefined,
  limit: number | undefined,
) {
  const selector = { trace: run.runId };
  const sources = loadSources(selector, {
    env: ctx.env,
    boardDir: ctx.boardDir,
    artifactsDirs: [
      ctx.env['ARTIFACTS_DIR'] ?? path.join(ctx.root, 'artifacts'),
      path.join(ctx.root, '.ai-sdlc', 'artifacts'),
    ],
    // Nothing carries the run's id before its claim; this keeps older day files closed.
    sinceMs: Date.parse(run.openedAt!) - DAY_MS,
  });
  const { records, skipped, noProject } = selectTimeline(sources, selector, {
    projectId: ctx.project,
  });
  const page = pageOf<TimelineRecord>(records, cursor, limit ?? MAX_RUN_PAGE);
  return {
    ...page,
    items: page.items.map((r) => ({ ...r, msg: cut(r.msg, MAX_LOG_MSG_CHARS) })),
    noProject,
    skipped,
  };
}

export function readRunDetail(
  target: RunsTarget,
  query: { runId: string; logCursor?: string; logLimit?: number },
) {
  const ctx = context(target);
  const run = findRun(ctx, query.runId);
  if ('ok' in run) return run;
  const detail = describeRun(run, ctx.runs, inflightRunIds(ctx.boardDir), ctx.reader, {
    root: ctx.root,
    boardDir: ctx.boardDir,
  });
  const logs = logPage(ctx, run, query.logCursor, query.logLimit);
  return {
    ok: true as const,
    run: asPrinted({ ...detail, agentList: detail.agentList.slice(0, MAX_RUN_AGENTS) }),
    logs,
  };
}

function boundPage(page: TranscriptPage): TranscriptPage {
  return {
    ...page,
    entries: page.entries.map((e) => ({ ...e, text: cut(e.text, MAX_ENTRY_CHARS) })),
  };
}

function boundCall(call: ToolCall): ToolCall {
  const input = JSON.stringify(call.input);
  return {
    ...call,
    // An input too large to send is returned as the beginning of its JSON text.
    input: input.length > MAX_CALL_CHARS ? cut(input, MAX_CALL_CHARS) : call.input,
    ...(call.output === undefined ? {} : { output: cut(call.output, MAX_CALL_CHARS) }),
  };
}

/** A page of a run's transcript, or with `entry` one tool call with its full input and output. */
export function readRunTranscript(
  target: RunsTarget,
  query: { runId: string; agentId?: string; page?: string; entry?: string },
) {
  const ctx = context(target);
  const run = findRun(ctx, query.runId);
  if ('ok' in run) return run;
  const options = { ...ctx.reader, window: runWindow(run, ctx.runs) };
  if (query.entry !== undefined) {
    const call = openToolCall(run, query.entry, options);
    return call
      ? asPrinted({ ok: true as const, note: REDACTION_NOTE, call: boundCall(call) })
      : refusal('no-such-call');
  }
  const page = readTranscriptPage(run, {
    ...options,
    ...(query.agentId ? { agent: query.agentId } : {}),
    ...(query.page ? { page: query.page } : {}),
  });
  return asPrinted({ ok: true as const, note: REDACTION_NOTE, ...boundPage(page) });
}
