/**
 * The runs of the record as a person sees them (RFC-0072 Phase 2, AISDLC-1903): attempt numbers,
 * outcome, time window and whether the transcript is still there. Read only.
 *
 * @module runs/view
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { foldRuns, readRunEvents, type Run } from './record.js';
import { resolveSources, STATE_TEXT, type ReaderEnv, type RunWindow } from './transcript.js';

export const NOT_RECORDED = 'ended, reason not recorded';

export interface RunRow {
  runId: string;
  taskId: string;
  attempt: number;
  start: string;
  end?: string;
  outcome: string;
  sessions: string[];
  agents: number;
  transcript: string;
}

export function allRuns(runsDir?: string): Run[] {
  return [...foldRuns(readRunEvents(runsDir)).values()];
}

/** Trace ids of the claims that are inflight on the board. */
export function inflightRunIds(boardDir: string): Set<string> {
  const ids = new Set<string>();
  const dir = path.join(boardDir, 'inflight');
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.dispatch.json'));
  } catch {
    // no board
  }
  for (const name of names) {
    try {
      const { traceId } = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as {
        traceId?: string;
      };
      if (traceId) ids.add(traceId);
    } catch {
      // moved or torn
    }
  }
  return ids;
}

/**
 * From the claim to the end of the run. A run with no `closed` ends where the next run of its
 * task, or of one of its sessions, begins.
 */
export function runWindow(run: Run, runs: readonly Run[]): RunWindow {
  const fromMs = run.openedAt === undefined ? 0 : Date.parse(run.openedAt);
  if (run.closed) return { fromMs, toMs: Date.parse(run.closed.ts) };
  const mine = new Set(run.sessions.map((s) => s.sessionId));
  let toMs = Number.MAX_SAFE_INTEGER;
  for (const other of runs) {
    if (other.runId === run.runId || other.openedAt === undefined) continue;
    const at = Date.parse(other.openedAt);
    const related =
      (other.taskId === run.taskId && other.project === run.project) ||
      other.sessions.some((s) => mine.has(s.sessionId));
    if (related && at > fromMs) toMs = Math.min(toMs, at - 1);
  }
  return { fromMs, toMs };
}

export function toRow(
  run: Run,
  attempt: number,
  inflight: ReadonlySet<string>,
  opts: ReaderEnv = {},
): RunRow {
  const running = !run.closed && inflight.has(run.runId);
  return {
    runId: run.runId,
    taskId: run.taskId ?? '?',
    attempt,
    start: run.openedAt ?? '?',
    ...(run.closed ? { end: run.closed.ts } : {}),
    outcome: run.closed?.outcome ?? (running ? 'running' : NOT_RECORDED),
    sessions: [...new Set(run.sessions.map((s) => s.sessionId))],
    agents: new Set(run.agents.map((a) => a.agentId)).size,
    transcript: STATE_TEXT[resolveSources(run, opts).state],
  };
}

/** The runs of one project, each with its place in its task's list, in order of start. */
export function numberedRuns(
  runs: readonly Run[],
  project: string | undefined,
): Array<{ run: Run; attempt: number }> {
  const attempts = new Map<string, number>();
  return runs
    .filter((r) => r.openedAt !== undefined && r.project === project)
    .sort((a, b) => a.openedAt!.localeCompare(b.openedAt!))
    .map((run) => {
      const attempt = (attempts.get(run.taskId!) ?? 0) + 1;
      attempts.set(run.taskId!, attempt);
      return { run, attempt };
    });
}
