/**
 * Time to land per stage (AISDLC-1847). The life of a task PR (opened to merged) is split into
 * stages that add up to the total: work in progress, waiting for a verify slot, nobody working,
 * waiting for a repair, repair work and ready until merged (CI time is reported inside it). What no record covers is `unknown`, never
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

export const STAGES = [
  'work',
  'verify-wait',
  'idle',
  'repair-wait',
  'repair',
  'ready',
  'unknown',
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  work: 'work in progress',
  'verify-wait': 'waiting for a verify slot',
  idle: 'nobody working',
  'repair-wait': 'waiting for a repair',
  repair: 'repair work',
  ready: 'ready until merged',
  unknown: 'unknown',
};

/** Two snapshots further apart than this say nothing about the time between them. */
export const MAX_SAMPLE_GAP_MS = DEFAULT_HEARTBEAT_STALE_MS;

const ROLLUP_CHECK = 'ai-sdlc/pr-ready';
const FAILED_RE = /^(FAILURE|TIMED_OUT|STARTUP_FAILURE|ERROR)$/;

export type Gate = 'failed' | 'passed';

type RollupRow = {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string;
  state?: string;
  startedAt?: string | null;
  completedAt?: string | null;
};

/** When a row started, else when it completed; undefined without one (`0001-01-01` is unset). */
function rowTime(c: RollupRow): number | undefined {
  return [c.startedAt, c.completedAt].map((v) => Date.parse(v ?? '')).find((t) => t > 0);
}

/** The newest row, or all of them when one carries no time. */
function newest(rows: RollupRow[]): RollupRow[] {
  if (rows.length < 2 || rows.some((c) => rowTime(c) === undefined)) return rows;
  return [rows.reduce((a, b) => (rowTime(b)! > rowTime(a)! ? b : a))];
}

/**
 * The gate of a snapshot's check rollup: the newest `ai-sdlc/pr-ready` row, or every check where
 * there is none. Undefined while a row is still running or nothing was reported.
 */
export function gateOf(rollup: unknown): Gate | undefined {
  const all = Array.isArray(rollup) ? (rollup as RollupRow[]) : [];
  const ready = all.filter((c) => (c.name ?? c.context) === ROLLUP_CHECK);
  const rows = ready.length ? newest(ready) : all;
  const pending = rows.some(
    (c) =>
      (c.status !== undefined && c.status !== 'COMPLETED') ||
      c.state === 'PENDING' ||
      c.state === 'EXPECTED',
  );
  if (pending || rows.length === 0) return undefined;
  return rows.some((c) => FAILED_RE.test(c.conclusion || c.state || '')) ? 'failed' : 'passed';
}

/** `[from, to]` in epoch milliseconds. */
export type Interval = [number, number];

/** What one checkout saw of the stages of one PR. */
export interface StageRecord {
  /** The last snapshot: draft, a session on the task, and a failed gate on a ready PR. */
  last: { at: number; draft: boolean; working: boolean; failed?: boolean };
  /** The gate of the ready PR failed and has not passed since. */
  broken?: boolean;
  /** Ready time with a failed gate and no session. */
  repairWait?: Interval[];
  /** Ready time with a session on a failed gate. */
  repair?: Interval[];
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
  /** The gate of the PR at this snapshot. */
  gate?: Gate;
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
    last: {
      at: s.at,
      draft: s.isDraft === true,
      working: s.working,
      ...(s.isDraft === false && s.gate === 'failed' ? { failed: true } : {}),
    },
  };
  if (s.isDraft === true) {
    delete rec.readyAt;
    delete rec.broken;
    rec.draftUntil = s.at;
    if (prev?.last.draft && s.at - prev.last.at <= MAX_SAMPLE_GAP_MS) {
      const seen: Interval[] = [[prev.last.at, s.at]];
      if (prev.last.working) rec.worked = union([...rec.worked, ...seen]);
      else rec.idle = union([...rec.idle, ...seen]);
    }
  } else if (s.isDraft === false) {
    rec.readyAt ??= s.at;
    // A repair stays open while the checks of the new head run, until the gate passes.
    if (prev?.broken && s.at - prev.last.at <= MAX_SAMPLE_GAP_MS) {
      const seen: Interval[] = [[prev.last.at, s.at]];
      if (prev.last.working) rec.repair = union([...(rec.repair ?? []), ...seen]);
      else if (prev.last.failed) rec.repairWait = union([...(rec.repairWait ?? []), ...seen]);
    }
    if (s.gate === 'failed') rec.broken = true;
    else if (s.gate === 'passed') delete rec.broken;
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
 * Whether the board shows a session on the task: a running executor in the roster, or a claim
 * with a heartbeat that is not stale.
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
  const claim = readJson(path.join(boardDir, 'inflight', `${taskId}.state.json`));
  return now - Date.parse(String(claim?.lastHeartbeat)) <= DEFAULT_HEARTBEAT_STALE_MS;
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
  const repair = rec?.repair ?? [];
  const fix = [...repair, ...(rec?.repairWait ?? [])];
  // Repair time is its own stage wherever it falls, also when the PR returned to draft later.
  const draftMs = (intervals: readonly Interval[]): number =>
    covered([...intervals, ...fix], createdAt, draftEnd) - covered(fix, createdAt, draftEnd);
  const waitMs = draftMs(waits);
  const workedMs = draftMs(worked);
  const seenMs = draftMs(seen);
  const fixMs = covered(fix, createdAt, end);
  const repairMs = covered(repair, createdAt, end);
  const ready = end - readyFrom - covered(fix, readyFrom, end);
  return {
    ms: {
      work: workedMs - waitMs,
      'verify-wait': waitMs,
      idle: seenMs - workedMs,
      'repair-wait': fixMs - repairMs,
      repair: repairMs,
      ready,
      unknown: totalMs - seenMs - fixMs - ready,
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
  /** Landed PRs with a stage record; the figures cover these only. */
  count: number;
  /** Landed PRs with no stage record. */
  noRecord: number;
  totalHours: number;
  stages: Record<Stage, StageFigures>;
  /** CI time inside ready until merged. */
  ci: StageFigures;
  perCheckout: true;
}

const HOUR_MS = 3_600_000;
const f2 = (n: number): number => Math.round(n * 100) / 100;

export function computeStageReport(prs: readonly PrStages[], noRecord = 0): StageReport {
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
    noRecord,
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

export function renderStageLines(r: StageReport, window = '7d'): string[] {
  const line = (label: string, f: StageFigures): string =>
    `  ${label}: p50 ${hours(f.p50Hours)}, p90 ${hours(f.p90Hours)}, total ${hours(f.totalHours)} (${pct(f.share)})`;
  return [
    `time-to-land stages (${window}, n=${r.count}, total ${hours(r.totalHours)}; ${r.noRecord} landed PRs with no stage record left out) [per checkout]`,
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
