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

/** The newest run of one task, as the recovery of a killed subagent reads it (AISDLC-1902). */
export interface RunSession {
  taskId: string;
  runId: string;
  /** The newest developer subagent of the run. */
  agentId?: string;
  open: boolean;
  /** From the claim manifest or its snapshot; absent once the board dropped both. */
  worktree?: string;
  resume?: string;
}

const DEVELOPER_AGENT_RE = /(^|:)developer$/;

function boardWorktree(boardDir: string, taskId: string): string | undefined {
  for (const [sub, suffix] of [
    ['inflight', '.dispatch.json'],
    ['done', '.manifest.json'],
    ['failed', '.manifest.json'],
  ]) {
    try {
      const file = path.join(boardDir, sub, `${taskId}${suffix}`);
      const { worktree } = JSON.parse(readFileSync(file, 'utf8')) as { worktree?: string };
      if (worktree) return worktree;
    } catch {
      // no file in this state
    }
  }
  return undefined;
}

/** One row per task of the project, for its newest run, in task order. */
export function runSessions(
  boardDir: string,
  project: string | undefined,
  runsDir?: string,
): RunSession[] {
  const newest = new Map<string, Run>();
  for (const { run } of numberedRuns(allRuns(runsDir), project)) newest.set(run.taskId!, run);
  return [...newest.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([taskId, run]) => {
      const agentId = run.agents
        .filter((a) => DEVELOPER_AGENT_RE.test(a.agentType ?? ''))
        .at(-1)?.agentId;
      const open = !run.closed;
      const worktree = boardWorktree(boardDir, taskId);
      return {
        taskId,
        runId: run.runId,
        ...(agentId ? { agentId } : {}),
        open,
        ...(worktree ? { worktree } : {}),
        ...(open && agentId ? { resume: `SendMessage ${agentId}` } : {}),
      };
    });
}

/** One-line operator view: which run, which agent, which worktree. */
export function formatRunSessionLine(s: RunSession): string {
  return [
    s.taskId.padEnd(14),
    (s.open ? 'open' : 'closed').padEnd(6),
    `run=${s.runId}`,
    `agent=${s.agentId ?? '-'}`,
    ...(s.worktree ? [`worktree=${s.worktree}`] : []),
    ...(s.resume ? [`resume: ${s.resume}`] : []),
  ].join('  ');
}
