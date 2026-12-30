/**
 * The record against the board (RFC-0072 Phase 1, AISDLC-1901): finished verdicts with no run, runs
 * with no session, and how many finished runs still have a transcript. Read only.
 *
 * @module runs/check
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { repoIdFor } from '@ai-sdlc/reference/log';

import { foldRuns, readRunEvents, type Run } from './record.js';

const VERDICT_FILE = /\.(verdict|diagnostic)\.json$/;

/** How far a run's `closed` may be from the `completedAt` of a verdict that names no run. */
const CLOSE_MATCH_MS = 10 * 60_000;

interface FinishedVerdict {
  taskId: string;
  completedAt: string;
  runId?: string;
}

export interface RunCheck {
  /** When the first run of this project was recorded. */
  recordedSince?: string;
  verdicts: number;
  verdictsWithoutRun: FinishedVerdict[];
  runs: number;
  runsWithoutSession: Array<{ runId: string; taskId: string }>;
  finishedRuns: number;
  finishedWithTranscript: number;
}

function finishedVerdicts(boardDir: string): FinishedVerdict[] {
  const found: FinishedVerdict[] = [];
  for (const sub of ['done', 'failed', path.join('failed', 'history')]) {
    let names: string[];
    try {
      names = readdirSync(path.join(boardDir, sub));
    } catch {
      continue;
    }
    for (const name of names) {
      // Loop-canary claims (AISDLC-1102) are synthetic.
      if (!VERDICT_FILE.test(name) || name.startsWith('CANARY-')) continue;
      try {
        const v = JSON.parse(
          readFileSync(path.join(boardDir, sub, name), 'utf8'),
        ) as FinishedVerdict & { outcome?: string };
        // `iterate-needed` has not ended its run.
        if (v.outcome === 'iterate-needed' || typeof v.taskId !== 'string') continue;
        found.push({
          taskId: v.taskId,
          completedAt: v.completedAt,
          ...(v.runId ? { runId: v.runId } : {}),
        });
      } catch {
        // unreadable or torn
      }
    }
  }
  return found;
}

export function checkRuns(opts: {
  boardDir: string;
  projectRoot: string;
  sinceMs: number;
  runsDir?: string;
}): RunCheck {
  const project = repoIdFor(opts.projectRoot);
  const all: Run[] = [...foldRuns(readRunEvents(opts.runsDir)).values()].filter(
    (r) => r.openedAt !== undefined && r.project === project && !r.taskId!.startsWith('CANARY-'),
  );
  const recordedSince = all.map((r) => r.openedAt!).sort()[0];
  const firstMs = recordedSince ? Date.parse(recordedSince) : -Infinity;

  // Verdicts from before the first recorded run could not have one.
  const verdicts = finishedVerdicts(opts.boardDir).filter((v) => {
    const at = Date.parse(v.completedAt);
    return at >= opts.sinceMs && at >= firstMs;
  });
  const hasRun = (v: FinishedVerdict): boolean =>
    v.runId
      ? all.some((r) => r.runId === v.runId)
      : all.some((r) => {
          const at = Date.parse(v.completedAt);
          return (
            r.taskId === v.taskId &&
            Date.parse(r.openedAt!) <= at &&
            // An earlier run that ended long before is not this verdict's run.
            (!r.closed || Math.abs(Date.parse(r.closed.ts) - at) <= CLOSE_MATCH_MS)
          );
        });

  const runs = all.filter((r) => Date.parse(r.openedAt!) >= opts.sinceMs);
  const finished = runs.filter((r) => r.closed);
  return {
    ...(recordedSince ? { recordedSince } : {}),
    verdicts: verdicts.length,
    verdictsWithoutRun: verdicts.filter((v) => !hasRun(v)),
    runs: runs.length,
    runsWithoutSession: runs
      .filter((r) => r.sessions.length === 0)
      .map((r) => ({ runId: r.runId, taskId: r.taskId! })),
    finishedRuns: finished.length,
    finishedWithTranscript: finished.filter((r) =>
      r.sessions.some((s) => s.transcript !== undefined && existsSync(s.transcript)),
    ).length,
  };
}
