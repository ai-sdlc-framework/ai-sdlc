/**
 * Flow KPI computation (RFC-0063 phase 1, AISDLC-1531). Pure functions over a PR list read from
 * GitHub, plus a small per-checkout observation file for the two numbers GitHub cannot give
 * (mergeability has no timeline event). No gh call is made here; the dispatch tick feeds in the
 * PR lists it already reads, so the reads show in the `gh calls last hour` line.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { repoIdFor } from '@ai-sdlc/reference/log';

import { readSpans, timingsFiles, type TimingSpan } from '../telemetry/timings.js';
import { CLOSED_LIST_LIMIT } from './closed-unmerged.js';
import { taskIdOfBranch } from './late-pr-events.js';
import {
  computeStageReport,
  foldStage,
  gateOf,
  isTaskWorking,
  renderStageLines,
  splitStages,
  type StageRecord,
  type StageReport,
  type StageSample,
} from './stages.js';
import { classifyPr, latencyOf, percentile } from './pr-throughput.js';

const DAY_MS = 86_400_000;
export const HISTORY_FILENAME = 'open-task-pr-history.jsonl';
export const OBSERVATIONS_FILENAME = 'kpi-observations.json';
export const FLOW_FILENAME = 'kpi-flow.json';
/** History samples older than this are pruned. */
export const HISTORY_RETENTION_MS = 30 * DAY_MS;

/** A PR from `gh pr list --state all`. */
export interface FlowPr {
  number?: number;
  headRefName: string;
  state?: string;
  createdAt: string;
  mergedAt?: string | null;
  closedAt?: string | null;
  isDraft?: boolean;
  mergeStateStatus?: string;
  headRefOid?: string;
  statusCheckRollup?: unknown;
}

export type BlockedState = 'DIRTY' | 'BEHIND' | 'CI' | 'REVIEW';
export const BLOCKED_STATES: readonly BlockedState[] = ['DIRTY', 'BEHIND', 'CI', 'REVIEW'];

export interface PrObservation {
  head: string;
  rounds: number;
  state: BlockedState | null;
  at: string;
  seconds: Record<BlockedState, number>;
  /** Last snapshot time this PR was seen open. */
  lastSeen: string;
  /** Set once the PR left the open list and its last interval was credited (AISDLC-1594). */
  left?: boolean;
  /** What the time to land per stage is computed from (AISDLC-1847). */
  stages?: StageRecord;
}

export interface Observations {
  /** Snapshot time last folded in; a refresh with the same time is not counted twice. */
  snapshotAt: string;
  prs: Record<string, PrObservation>;
}

export interface OpenSample {
  at: string;
  count: number;
  oldestAgeMs: number;
}

export interface FlowReport {
  generatedAt: string;
  timeToLand: {
    windowDays: 7;
    /** Set when the PR list was cut: only PRs opened from this time on are all counted. */
    since?: string;
    count: number;
    p50Hours: number | null;
    p90Hours: number | null;
    stages?: StageReport;
  };
  openTaskPrs: { count: number; oldestAgeHours: number | null };
  landingRatio: { windowDays: 3; opened: number; landed: number; perDay: (number | null)[] };
  reworkRounds: { windowDays: 7; count: number; p90: number | null; perCheckout: true };
  timeBlocked: {
    perCheckout: true;
    prs: number;
    hours: Record<BlockedState, number>;
  };
  closedUnmerged: { windowDays: 7; count: number };
  /** Reported, never a KPI that can breach (OQ-6). */
  landedPerDay: { windowDays: 3; value: number };
}

const isTask = (p: FlowPr): boolean => classifyPr(p.headRefName) === 'task';
const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN);

export function classifyBlockedState(p: FlowPr): BlockedState | null {
  if (p.isDraft) return null;
  // AISDLC-1594: GitHub computes mergeability lazily right after the base moves, so UNKNOWN says
  // nothing about the PR. It is credited to no state, never to CI or REVIEW.
  if (p.mergeStateStatus === 'UNKNOWN') return null;
  if (p.mergeStateStatus === 'DIRTY') return 'DIRTY';
  if (p.mergeStateStatus === 'BEHIND') return 'BEHIND';
  const rollup = Array.isArray(p.statusCheckRollup) ? (p.statusCheckRollup as unknown[]) : [];
  const pending = rollup.some((c) => {
    const r = c as { status?: string; state?: string };
    return (
      (r.status !== undefined && r.status !== 'COMPLETED') ||
      r.state === 'PENDING' ||
      r.state === 'EXPECTED'
    );
  });
  return pending ? 'CI' : 'REVIEW';
}

const emptySeconds = (): Record<BlockedState, number> => ({
  DIRTY: 0,
  BEHIND: 0,
  CI: 0,
  REVIEW: 0,
});

/** Fold one snapshot of open PRs into the observations (time in state, head changes). */
export function foldObservations(
  prev: Observations | undefined,
  openPrs: readonly FlowPr[],
  snapshotAt: string,
  now: Date,
  sample?: (pr: FlowPr) => Omit<StageSample, 'at' | 'isDraft' | 'gate'>,
): Observations {
  if (prev && prev.snapshotAt === snapshotAt) return prev;
  const out: Observations = { snapshotAt, prs: { ...(prev?.prs ?? {}) } };
  const t = ms(snapshotAt);
  for (const p of openPrs) {
    if (p.number === undefined || !isTask(p)) continue;
    const key = String(p.number);
    const state = classifyBlockedState(p);
    const old = out.prs[key];
    const stages =
      sample && Number.isFinite(t)
        ? foldStage(old?.stages, {
            ...sample(p),
            at: t,
            isDraft: p.isDraft,
            gate: gateOf(p.statusCheckRollup),
          })
        : old?.stages;
    if (!old) {
      out.prs[key] = {
        head: p.headRefOid ?? '',
        rounds: 0,
        state,
        at: snapshotAt,
        seconds: emptySeconds(),
        lastSeen: snapshotAt,
        ...(stages ? { stages } : {}),
      };
      continue;
    }
    const seconds = { ...old.seconds };
    // AISDLC-1594: an interval is credited to the state at its end when that is DIRTY or BEHIND (a
    // PR that went DIRTY between snapshots was not in REVIEW), else to the state at its start.
    const credited = state === 'DIRTY' || state === 'BEHIND' ? state : old.state;
    if (credited && Number.isFinite(t)) {
      seconds[credited] += Math.max(0, (t - Date.parse(old.at)) / 1000);
    }
    const head = p.headRefOid ?? old.head;
    out.prs[key] = {
      head,
      rounds: old.rounds + (old.head && head && head !== old.head ? 1 : 0),
      state,
      at: snapshotAt,
      seconds,
      lastSeen: snapshotAt,
      ...(stages ? { stages } : {}),
    };
  }
  // AISDLC-1594: a PR that left the open list (merged or closed) has its last interval credited.
  const seen = new Set(openPrs.map((p) => String(p.number)));
  for (const [k, o] of Object.entries(out.prs)) {
    if (seen.has(k) || o.left) continue;
    const seconds = { ...o.seconds };
    if (o.state && Number.isFinite(t)) {
      seconds[o.state] += Math.max(0, (t - Date.parse(o.at)) / 1000);
    }
    out.prs[k] = { ...o, seconds, state: null, at: snapshotAt, left: true };
  }
  const cutoff = now.getTime() - 14 * DAY_MS;
  for (const [k, o] of Object.entries(out.prs)) {
    if (Date.parse(o.lastSeen) < cutoff) delete out.prs[k];
  }
  return out;
}

/** The real start of a PR list that filled its limit; undefined when nothing was cut. */
export function listStart(listed: readonly FlowPr[], limit: number): string | undefined {
  if (listed.length < limit) return undefined;
  return new Date(Math.min(...listed.map((p) => ms(p.createdAt)))).toISOString();
}

export function computeFlowKpis(
  prs: readonly FlowPr[],
  observations: Observations | undefined,
  now: Date,
  since?: string,
): FlowReport {
  const nowMs = now.getTime();
  const tasks = prs.filter(isTask);
  const since7 = nowMs - 7 * DAY_MS;
  const landed7 = tasks.filter((p) => p.mergedAt && ms(p.mergedAt) >= since7);
  const lat = latencyOf(landed7.map((p) => (ms(p.mergedAt) - ms(p.createdAt)) / 3_600_000));

  const open = tasks.filter((p) => p.state === 'OPEN');
  const oldest = open.length ? Math.min(...open.map((p) => ms(p.createdAt))) : undefined;

  const perDay: (number | null)[] = [];
  let opened = 0;
  let landed = 0;
  for (let i = 2; i >= 0; i--) {
    const day = new Date(nowMs - i * DAY_MS).toISOString().slice(0, 10);
    const o = tasks.filter((p) => new Date(ms(p.createdAt)).toISOString().slice(0, 10) === day);
    const l = tasks.filter(
      (p) => p.mergedAt && new Date(ms(p.mergedAt)).toISOString().slice(0, 10) === day,
    );
    opened += o.length;
    landed += l.length;
    perDay.push(o.length === 0 ? null : l.length / o.length);
  }

  const measured = landed7.flatMap((p) => {
    const o = p.number === undefined ? undefined : observations?.prs[String(p.number)];
    return o?.stages ? [splitStages(ms(p.createdAt), ms(p.mergedAt), o.stages, o.seconds.CI)] : [];
  });

  const rounds = landed7
    .map((p) => (p.number === undefined ? undefined : observations?.prs[String(p.number)]))
    .filter((o): o is PrObservation => o !== undefined)
    .map((o) => o.rounds)
    .sort((a, b) => a - b);

  const hours = { DIRTY: 0, BEHIND: 0, CI: 0, REVIEW: 0 } as Record<BlockedState, number>;
  let observed = 0;
  for (const o of Object.values(observations?.prs ?? {})) {
    observed += 1;
    for (const s of BLOCKED_STATES) hours[s] += o.seconds[s] / 3600;
  }
  for (const s of BLOCKED_STATES) hours[s] = Math.round(hours[s] * 100) / 100;

  const closed7 = tasks.filter(
    (p) => p.state === 'CLOSED' && !p.mergedAt && ms(p.closedAt) >= since7,
  );
  return {
    generatedAt: now.toISOString(),
    timeToLand: {
      windowDays: 7,
      ...(since ? { since } : {}),
      count: lat?.count ?? 0,
      p50Hours: lat ? lat.medianHours : null,
      p90Hours: lat ? lat.p90Hours : null,
      stages: computeStageReport(measured, landed7.length - measured.length),
    },
    openTaskPrs: {
      count: open.length,
      oldestAgeHours: oldest === undefined ? null : (nowMs - oldest) / 3_600_000,
    },
    landingRatio: { windowDays: 3, opened, landed, perDay },
    reworkRounds: {
      windowDays: 7,
      count: rounds.length,
      p90: rounds.length ? percentile(rounds, 0.9) : null,
      perCheckout: true,
    },
    timeBlocked: { perCheckout: true, prs: observed, hours },
    closedUnmerged: { windowDays: 7, count: closed7.length },
    landedPerDay: { windowDays: 3, value: Math.round((landed / 3) * 100) / 100 },
  };
}

const f1 = (n: number | null): string => (n === null ? '-' : `${Math.round(n * 10) / 10}`);

export function renderFlowText(r: FlowReport): string {
  const ratio = r.landingRatio.perDay.map((x) => (x === null ? '-' : x.toFixed(2))).join(' / ');
  const b = r.timeBlocked.hours;
  const window = r.timeToLand.since ? `7d, of PRs opened since ${r.timeToLand.since}` : '7d';
  return (
    [
      `time-to-land (${window}, n=${r.timeToLand.count}): p50 ${f1(r.timeToLand.p50Hours)}h, p90 ${f1(r.timeToLand.p90Hours)}h`,
      ...(r.timeToLand.stages ? renderStageLines(r.timeToLand.stages, window) : []),
      `open-task-prs (now): ${r.openTaskPrs.count}, oldest ${f1(r.openTaskPrs.oldestAgeHours)}h`,
      `landing-ratio (3d): ${r.landingRatio.landed}/${r.landingRatio.opened} (per day ${ratio})`,
      `rework-rounds (7d, n=${r.reworkRounds.count}): p90 ${f1(r.reworkRounds.p90)} [per checkout]`,
      `time-blocked (observed ${r.timeBlocked.prs} PRs): DIRTY ${b.DIRTY}h, BEHIND ${b.BEHIND}h, CI ${b.CI}h, REVIEW ${b.REVIEW}h [per checkout]`,
      `closed-unmerged (7d): ${r.closedUnmerged.count}`,
      `landed per day (3d, reported, not a KPI): ${r.landedPerDay.value}`,
    ].join('\n') + '\n'
  );
}

// ---- persistence (board directory) ----

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value) + '\n', 'utf-8');
  renameSync(tmp, file);
}

export function readObservations(boardDir: string): Observations | undefined {
  try {
    return JSON.parse(readFileSync(path.join(boardDir, OBSERVATIONS_FILENAME), 'utf-8'));
  } catch {
    return undefined;
  }
}

export function readHistory(boardDir: string): OpenSample[] {
  const file = path.join(boardDir, HISTORY_FILENAME);
  if (!existsSync(file)) return [];
  const out: OpenSample[] = [];
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as OpenSample);
    } catch {
      /* skip a torn line */
    }
  }
  return out;
}

/** Append one sample and drop samples older than the retention. */
export function appendOpenSample(boardDir: string, sample: OpenSample, now: Date): void {
  const cutoff = now.getTime() - HISTORY_RETENTION_MS;
  const kept = readHistory(boardDir).filter((s) => Date.parse(s.at) >= cutoff);
  kept.push(sample);
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(
    path.join(boardDir, HISTORY_FILENAME),
    kept.map((s) => JSON.stringify(s)).join('\n') + '\n',
    'utf-8',
  );
}

/** The session and timing records of one PR's task at the snapshot time. */
function stageSampler(
  boardDir: string,
  at: number,
): (pr: FlowPr) => Omit<StageSample, 'at' | 'isDraft' | 'gate'> {
  let byTask: Map<string, TimingSpan[]> | undefined;
  const load = (): Map<string, TimingSpan[]> => {
    const project = repoIdFor(boardDir);
    const out = new Map<string, TimingSpan[]>();
    for (const s of readSpans(timingsFiles())) {
      // The timing log is shared by every repository on the machine.
      if (!s.taskId || (project && s.project && s.project !== project)) continue;
      const list = out.get(s.taskId);
      if (list) list.push(s);
      else out.set(s.taskId, [s]);
    }
    return out;
  };
  return (p) => {
    const taskId = taskIdOfBranch(p.headRefName);
    if (!taskId) return { working: false, spans: [] };
    byTask ??= load();
    return { working: isTaskWorking(boardDir, taskId, at), spans: byTask.get(taskId) ?? [] };
  };
}

/**
 * Tick hook: from the cached open-PR snapshot (`pr-snapshot.json`) and the already-read all-state
 * list, refresh observations and `kpi-flow.json`, and append one history sample per snapshot
 * refresh. Makes no gh call.
 */
export function refreshFlowKpis(
  boardDir: string,
  listed: readonly FlowPr[] | undefined,
  now: Date,
): FlowReport | undefined {
  let snap: { fetchedAt: string; prs: FlowPr[] };
  try {
    snap = JSON.parse(readFileSync(path.join(boardDir, 'pr-snapshot.json'), 'utf-8'));
  } catch {
    return undefined;
  }
  if (!Array.isArray(snap.prs) || !snap.fetchedAt) return undefined;
  const prev = readObservations(boardDir);
  const obs = foldObservations(
    prev,
    snap.prs,
    snap.fetchedAt,
    now,
    stageSampler(boardDir, ms(snap.fetchedAt)),
  );
  if (obs !== prev) writeJson(path.join(boardDir, OBSERVATIONS_FILENAME), obs);

  const openTasks = snap.prs.filter(isTask);
  const last = readHistory(boardDir).at(-1);
  if (!last || (last.at !== snap.fetchedAt && Date.parse(last.at) < Date.parse(snap.fetchedAt))) {
    const oldest = openTasks.length ? Math.min(...openTasks.map((p) => ms(p.createdAt))) : null;
    appendOpenSample(
      boardDir,
      {
        at: snap.fetchedAt,
        count: openTasks.length,
        oldestAgeMs: oldest === null ? 0 : Math.max(0, ms(snap.fetchedAt) - oldest),
      },
      now,
    );
  }
  const merged = [
    ...openTasks.map((p) => ({ ...p, state: 'OPEN' })),
    ...(listed ?? []).filter((p) => p.state !== 'OPEN'),
  ];
  const since = listed && listStart(listed, CLOSED_LIST_LIMIT);
  const report = computeFlowKpis(merged, obs, now, since);
  writeJson(path.join(boardDir, FLOW_FILENAME), report);
  return report;
}
