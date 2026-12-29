/**
 * Time to land per stage (AISDLC-1847). The life of a task PR (opened to merged) is split into
 * stages that add up to the total: work in progress, waiting for a verify slot, nobody working and
 * ready until merged (CI time is reported inside it). What no record covers is `unknown`, never
 * part of another stage.
 *
 * Records: the draft flag of each PR snapshot the tick reads, the board's session records and
 * roster at that moment, and the local timing log. Nothing here calls GitHub.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { DEFAULT_HEARTBEAT_STALE_MS } from '../dispatch/board.js';
import { LONG_RUNNING, type TimingSpan } from '../telemetry/timings.js';
import { latencyOf } from './pr-throughput.js';

export const STAGES = ['work', 'verify-wait', 'idle', 'ready', 'unknown'] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  work: 'work in progress',
  'verify-wait': 'waiting for a verify slot',
  idle: 'nobody working',
  ready: 'ready until merged',
  unknown: 'unknown',
};

/** Two snapshots further apart than this say nothing about the time between them. */
export const MAX_SAMPLE_GAP_MS = DEFAULT_HEARTBEAT_STALE_MS;

/** `[from, to]` in epoch milliseconds. */
export type Interval = [number, number];

/** What one checkout saw of the stages of one PR. */
export interface StageRecord {
  /** The last snapshot and whether it showed a draft with a session on it. */
  last: { at: number; draft: boolean; working: boolean };
  /** Last snapshot that showed the PR as a draft. */
  draftUntil?: number;
  /** First snapshot of the current ready period. */
  readyAt?: number;
  worked: Interval[];
  idle: Interval[];
  waits: Interval[];
}

export interface StageSample {
  at: number;
  isDraft: boolean | undefined;
  /** A session was on the task at this snapshot. */
  working: boolean;
  /** Timing spans of this task. */
  spans: readonly TimingSpan[];
}

/** Sorted, with overlapping and touching intervals joined. */
export function union(intervals: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const [from, to] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (!(to > from)) continue;
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** Fold one snapshot of one open PR into its record. */
export function foldStage(prev: StageRecord | undefined, s: StageSample): StageRecord {
  const rec: StageRecord = {
    ...(prev ?? { worked: [], idle: [], waits: [] }),
    last: { at: s.at, draft: s.isDraft === true, working: s.working },
  };
  if (s.isDraft === true) {
    delete rec.readyAt;
    rec.draftUntil = s.at;
    if (prev?.last.draft && s.at - prev.last.at <= MAX_SAMPLE_GAP_MS) {
      const seen: Interval[] = [[prev.last.at, s.at]];
      if (prev.last.working) rec.worked = union([...rec.worked, ...seen]);
      else rec.idle = union([...rec.idle, ...seen]);
    }
  } else if (s.isDraft === false) {
    rec.readyAt ??= s.at;
  }
  const waits: Interval[] = [];
  const worked: Interval[] = [];
  for (const span of s.spans) {
    const from = Date.parse(span.startedAt);
    const to = from + span.durationMs;
    if (span.kind === 'wait') {
      if (span.name === 'verify-slot' && span.waitedOn !== 'none') waits.push([from, to]);
    } else if (!LONG_RUNNING.has(`${span.name} ${span.sub ?? ''}`.trim())) {
      worked.push([from, to]);
    }
  }
  rec.waits = union([...rec.waits, ...waits]);
  rec.worked = union([...rec.worked, ...worked]);
  return rec;
}

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/**
 * Whether the board shows a session on the task: a running executor in the roster, or a claim or
 * session record with a heartbeat that is not stale.
 */
export function isTaskWorking(boardDir: string, taskId: string, now: number): boolean {
  const id = taskId.toLowerCase();
  const roster = readJson(path.join(boardDir, 'hierarchy.json'))?.sessions;
  const running =
    Array.isArray(roster) &&
    (roster as { role?: string; name?: string; status?: string }[]).some(
      (x) => x.role === 'executor' && x.status === 'running' && x.name?.endsWith(`-${id}`),
    );
  if (running) return true;
  return [
    path.join(boardDir, 'inflight', `${taskId}.state.json`),
    path.join(boardDir, 'sessions', `${id}.session.json`),
  ].some((file) => {
    const beat = Date.parse(String(readJson(file)?.lastHeartbeat));
    return now - beat <= DEFAULT_HEARTBEAT_STALE_MS;
  });
}

/** Milliseconds of `[from, to]` covered by the intervals. */
function covered(intervals: readonly Interval[], from: number, to: number): number {
  return union(intervals).reduce(
    (n, [a, b]) => n + Math.max(0, Math.min(b, to) - Math.max(a, from)),
    0,
  );
}

export interface PrStages {
  /** Milliseconds per stage; they add up to `totalMs`. */
  ms: Record<Stage, number>;
  totalMs: number;
  /** CI time inside `ready`; not added to the total. */
  ciMs: number;
}

/** Split the life of a merged PR. A verify wait outranks work, work outranks nobody working. */
export function splitStages(
  createdAt: number,
  mergedAt: number,
  rec: StageRecord | undefined,
  ciSeconds = 0,
): PrStages {
  const totalMs = Math.max(0, mergedAt - createdAt);
  const end = createdAt + totalMs;
  const readyFrom =
    rec?.readyAt === undefined ? end : Math.min(end, Math.max(createdAt, rec.readyAt));
  const draftEnd = Math.min(readyFrom, Math.max(createdAt, rec?.draftUntil ?? createdAt));
  const waits = rec?.waits ?? [];
  const worked = [...waits, ...(rec?.worked ?? [])];
  const seen = [...worked, ...(rec?.idle ?? [])];
  const waitMs = covered(waits, createdAt, draftEnd);
  const workedMs = covered(worked, createdAt, draftEnd);
  const seenMs = covered(seen, createdAt, draftEnd);
  const ready = end - readyFrom;
  return {
    ms: {
      work: workedMs - waitMs,
      'verify-wait': waitMs,
      idle: seenMs - workedMs,
      ready,
      unknown: totalMs - seenMs - ready,
    },
    totalMs,
    ciMs: Math.min(ready, ciSeconds * 1000),
  };
}

export interface StageFigures {
  p50Hours: number | null;
  p90Hours: number | null;
  totalHours: number;
  /** Part of the time of all landed PRs, 0 to 1. */
  share: number;
}

export interface StageReport {
  count: number;
  totalHours: number;
  stages: Record<Stage, StageFigures>;
  /** CI time inside ready until merged. */
  ci: StageFigures;
  perCheckout: true;
}

const HOUR_MS = 3_600_000;
const f2 = (n: number): number => Math.round(n * 100) / 100;

export function computeStageReport(prs: readonly PrStages[]): StageReport {
  const total = prs.reduce((n, p) => n + p.totalMs, 0);
  const figures = (values: number[]): StageFigures => {
    const sum = values.reduce((n, v) => n + v, 0);
    const lat = latencyOf(values.map((v) => v / HOUR_MS));
    return {
      p50Hours: lat ? lat.medianHours : null,
      p90Hours: lat ? lat.p90Hours : null,
      totalHours: f2(sum / HOUR_MS),
      share: total ? sum / total : 0,
    };
  };
  return {
    count: prs.length,
    totalHours: f2(total / HOUR_MS),
    stages: Object.fromEntries(STAGES.map((s) => [s, figures(prs.map((p) => p.ms[s]))])) as Record<
      Stage,
      StageFigures
    >,
    ci: figures(prs.map((p) => p.ciMs)),
    perCheckout: true,
  };
}

const pct = (share: number): string => `${Math.round(share * 100)}%`;
const hours = (n: number | null): string => (n === null ? '-' : `${f2(n)}h`);

export function renderStageLines(r: StageReport): string[] {
  const line = (label: string, f: StageFigures): string =>
    `  ${label}: p50 ${hours(f.p50Hours)}, p90 ${hours(f.p90Hours)}, total ${hours(f.totalHours)} (${pct(f.share)})`;
  return [
    `time-to-land stages (7d, n=${r.count}, total ${hours(r.totalHours)}) [per checkout]`,
    ...STAGES.flatMap((s) => [
      line(STAGE_LABELS[s], r.stages[s]),
      ...(s === 'ready' ? [line('  of which CI', r.ci)] : []),
    ]),
  ];
}

/**
 * The measured stage with the largest share, with its value. Unknown time is not a stage: it is
 * named next to it when it is larger.
 */
export function describeLargestStage(r: StageReport): string {
  const measured = STAGES.filter((s) => s !== 'unknown');
  const top = measured.reduce((a, b) => (r.stages[b].totalHours > r.stages[a].totalHours ? b : a));
  const f = r.stages[top];
  const unknown = r.stages.unknown;
  if (f.totalHours === 0) {
    return `Largest stage: unknown, no stage time is measured for ${r.count} landed PRs.`;
  }
  return `Largest stage: ${STAGE_LABELS[top]}, ${pct(f.share)} of the time (${hours(f.totalHours)} in all, p90 ${hours(f.p90Hours)})${
    unknown.totalHours > f.totalHours ? `; unknown time is larger, ${pct(unknown.share)}` : ''
  }.`;
}
