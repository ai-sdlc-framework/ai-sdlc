/**
 * The permanent run record (RFC-0072, AISDLC-1901): one run is one claim of one task, its id the
 * claim's `traceId`. Append-only JSON lines in `~/.ai-sdlc/runs/runs-YYYY-MM.jsonl`
 * (`AI_SDLC_RUNS_DIR` names another folder). Lines hold ids, times, paths and outcomes, never
 * prompt, reply or tool text. Writing never throws; a failure goes to the shared log.
 * `ai-sdlc-plugin/hooks/lib/run-record.js` is the same writer for the hooks (a test holds them
 * together).
 *
 * @module runs/record
 */

import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { createFileLog, isTraceId } from '@ai-sdlc/reference/log';

import { now as clockNow } from '../clock.js';

export const RUNS_DIR_ENV = 'AI_SDLC_RUNS_DIR';
export const RUN_FILE_RE = /^runs-\d{4}-\d{2}\.jsonl$/;

interface EventBase {
  v: 1;
  ts: string;
  runId: string;
}

export interface OpenedEvent extends EventBase {
  event: 'opened';
  project?: string;
  taskId: string;
  previousRunId?: string;
  worker?: string;
  branch?: string;
}

export interface SessionEvent extends EventBase {
  event: 'session';
  sessionId: string;
  harness: string;
  transcript?: string;
  reason: string;
}

export interface AgentEvent extends EventBase {
  event: 'agent';
  sessionId?: string;
  agentId: string;
  agentType?: string;
}

export interface ClosedEvent extends EventBase {
  event: 'closed';
  outcome: string;
  reason: string;
  prNumber?: number;
}

export type RunEvent = OpenedEvent | SessionEvent | AgentEvent | ClosedEvent;

type DistributiveOmit<T, K extends string> = T extends unknown ? Omit<T, K> : never;
export type NewRunEvent = DistributiveOmit<RunEvent, 'v' | 'ts'>;

/** The events of one run, folded. */
export interface Run {
  runId: string;
  taskId?: string;
  project?: string;
  previousRunId?: string;
  worker?: string;
  branch?: string;
  openedAt?: string;
  sessions: SessionEvent[];
  agents: AgentEvent[];
  closed?: ClosedEvent;
}

const log = createFileLog('pipeline-cli');

/** `AI_SDLC_RUNS_DIR`, else `<home>/.ai-sdlc/runs`. */
export function resolveRunsDir(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  const fromEnv = env[RUNS_DIR_ENV]?.trim();
  return fromEnv ? path.resolve(fromEnv) : path.join(home, '.ai-sdlc', 'runs');
}

/** Month file name, by the timestamp's UTC month. */
export function runFileForTs(ts: string): string {
  return `runs-${new Date(ts).toISOString().slice(0, 7)}.jsonl`;
}

/** Append one event; never throws. */
export function appendRunEvent(
  event: NewRunEvent,
  opts: { env?: NodeJS.ProcessEnv; now?: Date } = {},
): void {
  try {
    const ts = (opts.now ?? clockNow()).toISOString();
    const dir = resolveRunsDir(opts.env);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const file = path.join(dir, runFileForTs(ts));
    const fresh = !existsSync(file);
    appendFileSync(file, `${JSON.stringify({ v: 1, ts, ...event })}\n`, { mode: 0o600 });
    if (fresh) chmodSync(file, 0o600);
  } catch (err) {
    log.warn('run record write failed', { err, attrs: { event: event.event } });
  }
}

/** Every event of the record, oldest month first. Unreadable files and torn lines are skipped. */
export function readRunEvents(dir: string = resolveRunsDir()): RunEvent[] {
  let names: string[];
  try {
    names = readdirSync(dir)
      .filter((n) => RUN_FILE_RE.test(n))
      .sort();
  } catch {
    return [];
  }
  const events: RunEvent[] = [];
  for (const name of names) {
    let text: string;
    try {
      text = readFileSync(path.join(dir, name), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const event = JSON.parse(line) as RunEvent;
        if (typeof event?.runId === 'string') events.push(event);
      } catch {
        // torn line
      }
    }
  }
  return events;
}

/** One run per `runId`, in first-seen order. The first `closed` counts. */
export function foldRuns(events: readonly RunEvent[]): Map<string, Run> {
  const runs = new Map<string, Run>();
  for (const e of events) {
    let run = runs.get(e.runId);
    if (!run) runs.set(e.runId, (run = { runId: e.runId, sessions: [], agents: [] }));
    if (e.event === 'opened') {
      const { taskId, project, previousRunId, worker, branch } = e;
      Object.assign(run, { taskId, project, previousRunId, worker, branch, openedAt: e.ts });
    } else if (e.event === 'session') run.sessions.push(e);
    else if (e.event === 'agent') run.agents.push(e);
    else if (e.event === 'closed') run.closed ??= e;
  }
  return runs;
}

/** The id of the newest run already recorded for this task of this project. */
export function lastRunId(
  taskId: string,
  project: string | undefined,
  dir: string = resolveRunsDir(),
): string | undefined {
  let found: string | undefined;
  for (const e of readRunEvents(dir)) {
    if (e.event === 'opened' && e.taskId === taskId && e.project === project) found = e.runId;
  }
  return found;
}

/** The harness transcript of a session, searched across its project folders. */
export function findTranscript(
  sessionId: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string | undefined {
  if (!/^[A-Za-z0-9-]{1,80}$/.test(sessionId)) return undefined;
  const projects = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects');
  try {
    for (const name of readdirSync(projects)) {
      const file = path.join(projects, name, `${sessionId}.jsonl`);
      if (existsSync(file)) return file;
    }
  } catch {
    // no transcript folder
  }
  return undefined;
}

/** Record the end of a run. `runId` is the claim's trace id; without one there is no run. */
export function closeRun(
  runId: string | undefined,
  end: { outcome: string; reason: string; prNumber?: number },
): void {
  if (!isTraceId(runId)) return;
  appendRunEvent({
    event: 'closed',
    runId,
    outcome: end.outcome,
    reason: end.reason,
    ...(end.prNumber !== undefined ? { prNumber: end.prNumber } : {}),
  });
}
