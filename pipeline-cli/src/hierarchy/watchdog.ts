/**
 * `cli-hierarchy watchdog run --board-dir <absolute path>` (RFC-0064, AISDLC-1523): a deterministic
 * checker with no model. It evaluates every row of the hand-off table, writes `watchdog-report.json`
 * (latest, replaced atomically) and appends one line to `watchdog.jsonl`. Its outward effects are the
 * planner report (AISDLC-1525): a queued message request per open gap that pushes to the planner, and the
 * `watchdog-notices.json` record that tracks its receipt; and, when repair actuators are given
 * (AISDLC-1526), only the repairs of the closed catalogue in `watchdog-repairs.ts`, each appended to
 * `watchdog.jsonl`. It starts no process.
 */

import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { holdIsFuture } from './hold-until.js';
import { runRepairs, type RepairActuators, type RepairAttempt } from './watchdog-repairs.js';
import { slowRuns, SLOW_RUN_MS, trimWatchdogLog, WATCHDOG_LOG_FILE } from './watchdog-log.js';
import type { ComponentOutcome } from './watchdog-restarts.js';
import { listLanding } from './reconcile.js';
import { HANDOFF_ROWS, resolveLimit, type HandoffRow } from './handoff-table.js';
import { capAndUsage, heldPrs, type WatchdogContext } from './handoff-readers.js';
import { PR_LIFECYCLE_PATH, parsePrLifecycleConfig } from './pr-lifecycle-config.js';
import type { ResourceSnapshot } from './types.js';
import {
  createPlannerSend,
  deliverReports,
  type PlannerSend,
  type ReportDelivery,
} from './watchdog-notify.js';
import { now as clockNow } from '../clock.js';
import { repoRootOfBoard } from '../dispatch/board.js';

export const WATCHDOG_REPORT_FILE = 'watchdog-report.json';
export { WATCHDOG_LOG_FILE };
export const WATCHDOG_LOCK_FILE = 'watchdog.lock';

export interface ReportItem {
  id: string;
  since: string;
  ageSeconds: number;
  detail?: string;
  /** `false` marks information (AISDLC-1891). */
  needsAction?: false;
  /** Past the row's limit. */
  gap: boolean;
  /** Set when the row's repair failed three runs in a row: the item is a report now. */
  repairReport?: string;
}

export interface ReportRow {
  id: string;
  name: string;
  owner: string;
  outcome: HandoffRow['outcome'];
  repairId: string | null;
  limitSeconds: number;
  limitSource: string;
  /** Set when the reader threw; the row then has no items. */
  unreadable?: string;
  pending: ReportItem[];
  gaps: number;
}

export interface WatchdogReport {
  schemaVersion: 'v1';
  startedAt: string;
  durationMs: number;
  boardDir: string;
  rows: ReportRow[];
  cap: {
    cap: number;
    limitedBy: string;
    queued: number;
    inflight: number;
    /** Idle CPU over the last 5 minutes (AISDLC-1808); null when not measured. */
    idlePercent?: number | null;
  };
  load: ResourceSnapshot;
  usage: string;
  heldPrs: { pr: number; taskId: string | null; reason: string; holdDate: string | null }[];
  openGaps: number;
  /** AISDLC-1525: the delivery of each open gap that goes to the planner, with its receipt state. */
  deliveries?: ReportDelivery[];
  /** Repair attempts of this run, including a requeue skipped for a hold (with the hold's reason). */
  repairs?: RepairAttempt[];
  /** AISDLC-1527: what this run did about a component with a bad liveness row (restart, busy, escalation, report). */
  componentRestarts?: ComponentOutcome[];
}

export interface WatchdogDeps {
  /** Queues a line for the planner and returns its message id (tests); the default queues a message request. */
  sendToPlanner?: PlannerSend;
  /** The repair actuators; without them the run only reports. */
  repairs?: RepairActuators;
  /** The outcomes of the liveness restarts made just before this run (AISDLC-1527). */
  componentRestarts?: ComponentOutcome[];
  now?: () => Date;
  resources?: () => ResourceSnapshot;
  isAlive?: (pid: number) => boolean;
  env?: Record<string, string | undefined>;
  /** Replaces the table (tests). */
  rows?: readonly HandoffRow[];
}

/** Why a board directory is refused, or undefined when it is an absolute path. */
export function boardDirProblem(boardDir: string | undefined): string | undefined {
  if (boardDir === undefined || boardDir === '' || boardDir === 'true') {
    return '--board-dir <absolute path> is required; the watchdog never resolves one from the working directory';
  }
  if (!path.isAbsolute(boardDir)) {
    return `--board-dir must be an absolute path (got '${boardDir}')`;
  }
  return undefined;
}

/** Load without starting a process: the one-minute load average and core count. */
const systemLoad = (): ResourceSnapshot => ({
  availableBytes: null,
  loadAvg1: os.loadavg()[0] ?? 0,
  cpus: os.cpus().length || 1,
});

const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The working-tree copy of the config (the file is read, never edited, and no `git` process is started). */
function readConfig(repoRoot: string | undefined): ReturnType<typeof parsePrLifecycleConfig> {
  if (repoRoot) {
    try {
      return parsePrLifecycleConfig(readFileSync(path.join(repoRoot, PR_LIFECYCLE_PATH), 'utf8'));
    } catch {
      /* no file: the code defaults */
    }
  }
  return parsePrLifecycleConfig(null);
}

export function readWatchdogReport(boardDir: string): WatchdogReport | undefined {
  try {
    return JSON.parse(
      readFileSync(path.join(boardDir, WATCHDOG_REPORT_FILE), 'utf8'),
    ) as WatchdogReport;
  } catch {
    return undefined;
  }
}

/** AISDLC-1550: items and deliveries kept per row in the `status --json` watchdog section. */
export const STATUS_WATCHDOG_ITEM_CAP = 10;

export interface BoundedWatchdogReport extends Omit<WatchdogReport, 'rows' | 'deliveries'> {
  rows: (Omit<ReportRow, 'pending'> & { pending: ReportItem[]; pendingCount: number })[];
  deliveries?: ReportDelivery[];
  deliveriesCount?: number;
}

/**
 * The watchdog report as `status --json` prints it: every row keeps its `gaps` count and `pendingCount`,
 * but only the oldest few `pending` items and deliveries, so the output stays small however long a row is.
 */
export function boundWatchdogReport(
  report: WatchdogReport,
  cap: number = STATUS_WATCHDOG_ITEM_CAP,
): BoundedWatchdogReport {
  const { rows, deliveries, ...rest } = report;
  const bounded: BoundedWatchdogReport = {
    ...rest,
    rows: rows.map((r) => ({
      ...r,
      pending: [...r.pending].sort((a, b) => b.ageSeconds - a.ageSeconds).slice(0, cap),
      pendingCount: r.pending.length,
    })),
  };
  if (deliveries) {
    bounded.deliveries = deliveries.slice(0, cap);
    bounded.deliveriesCount = deliveries.length;
  }
  return bounded;
}

/** Evaluate every row and write the two files. */
export function runWatchdog(boardDir: string, deps: WatchdogDeps = {}): WatchdogReport {
  const now = deps.now ?? clockNow;
  const startedAt = now();
  const repoRoot = repoRootOfBoard(boardDir);
  const ctx: WatchdogContext = {
    boardDir,
    now: startedAt,
    ...(repoRoot ? { repoRoot } : {}),
    config: readConfig(repoRoot),
    resources: deps.resources ?? systemLoad,
    isAlive: deps.isAlive ?? processAlive,
    env: deps.env ?? process.env,
  };
  const previous = readWatchdogReport(boardDir);
  ctx.previousItems = (rowId) => previous?.rows.find((r) => r.id === rowId)?.pending ?? [];
  const firstSeen = (rowId: string, itemId: string): string | undefined =>
    previous?.rows.find((r) => r.id === rowId)?.pending.find((i) => i.id === itemId)?.since;

  const rows: ReportRow[] = (deps.rows ?? HANDOFF_ROWS).map((row) => {
    const limit = resolveLimit(row, ctx);
    const base = {
      id: row.id,
      name: row.name,
      owner: row.owner,
      outcome: row.outcome,
      repairId: row.repairId,
      limitSeconds: limit.seconds,
      limitSource: limit.source,
    };
    try {
      const pending = row.read(ctx).map((item): ReportItem => {
        const since = item.since ?? firstSeen(row.id, item.id) ?? startedAt.toISOString();
        const at = Date.parse(since);
        const ageSeconds = Number.isFinite(at)
          ? Math.max(0, Math.round((startedAt.getTime() - at) / 1000))
          : 0;
        return {
          id: item.id,
          since,
          ageSeconds,
          ...(item.detail ? { detail: item.detail } : {}),
          ...(item.needsAction === false ? { needsAction: false as const } : {}),
          gap: ageSeconds > limit.seconds,
        };
      });
      return { ...base, pending, gaps: pending.filter((i) => i.gap).length };
    } catch (err) {
      return {
        ...base,
        unreadable: err instanceof Error ? err.message : String(err),
        pending: [],
        gaps: 0,
      };
    }
  });

  mkdirSync(boardDir, { recursive: true });
  const repairs = deps.repairs ? runRepairs(boardDir, rows, startedAt, deps.repairs) : [];

  let cap: WatchdogReport['cap'] = { cap: 0, limitedBy: 'unknown', queued: 0, inflight: 0 };
  let load: ResourceSnapshot = { availableBytes: null, loadAvg1: 0, cpus: 0 };
  let usage = 'unknown';
  let held: WatchdogReport['heldPrs'] = [];
  try {
    const c = capAndUsage(ctx);
    cap = {
      cap: c.cap.cap,
      limitedBy: c.cap.winner,
      queued: c.queued,
      inflight: c.inflight,
      idlePercent: c.cap.idle?.percent ?? null,
    };
    load = c.load;
    usage = c.usage;
  } catch {
    /* the cap fields stay unknown */
  }
  try {
    held = heldPrs(ctx);
  } catch {
    /* no held list */
  }

  const report: WatchdogReport = {
    schemaVersion: 'v1',
    startedAt: startedAt.toISOString(),
    durationMs: Math.max(0, now().getTime() - startedAt.getTime()),
    boardDir,
    rows,
    cap,
    load,
    usage,
    heldPrs: held,
    openGaps:
      rows.reduce((n, r) => n + r.gaps, 0) +
      (deps.componentRestarts ?? []).filter((c) => c.outcome === 'escalated').length,
    ...(repairs.length > 0 ? { repairs } : {}),
    ...(deps.componentRestarts && deps.componentRestarts.length > 0
      ? { componentRestarts: deps.componentRestarts }
      : {}),
  };
  report.deliveries = deliverReports(
    boardDir,
    report,
    startedAt,
    deps.sendToPlanner ?? createPlannerSend(boardDir, startedAt),
  );

  mkdirSync(boardDir, { recursive: true });
  const target = path.join(boardDir, WATCHDOG_REPORT_FILE);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n', 'utf8');
  renameSync(tmp, target);
  // AISDLC-1529: held PRs with a future date that are green and clean; only the label keeps them unmerged.
  const heldReady = listLanding(boardDir)
    .filter((r) => r.heldReady === true && holdIsFuture(r.holdUntil, startedAt.getTime()))
    .map((r) => ({ pr: r.pr, holdUntil: r.holdUntil! }));
  appendFileSync(
    path.join(boardDir, WATCHDOG_LOG_FILE),
    JSON.stringify({
      at: report.startedAt,
      ...(heldReady.length > 0 ? { heldReady } : {}),
      durationMs: report.durationMs,
      openGaps: report.openGaps,
      ...(report.deliveries && report.deliveries.length > 0
        ? { deliveries: report.deliveries.map((d) => `${d.row}/${d.item}:${d.state}`) }
        : {}),
      rows: Object.fromEntries(
        rows.map((r) => [
          r.id,
          r.unreadable !== undefined
            ? { unreadable: true }
            : { pending: r.pending.length, gaps: r.gaps },
        ]),
      ),
    }) + '\n',
    'utf8',
  );
  trimWatchdogLog(boardDir, startedAt, new Set(rows.flatMap((r) => r.pending.map((i) => i.id))));
  return report;
}

/**
 * Take the run lock. Returns the pid of a live holder when the lock is held (the caller exits at once),
 * or undefined once the lock is ours. A lock left by a dead process is taken over.
 */
function takeRunLock(boardDir: string, isAlive: (pid: number) => boolean): number | undefined {
  mkdirSync(boardDir, { recursive: true });
  const file = path.join(boardDir, WATCHDOG_LOCK_FILE);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, 'wx');
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      return undefined;
    } catch {
      let holder = NaN;
      try {
        holder = Number.parseInt(readFileSync(file, 'utf8').trim(), 10);
      } catch {
        /* vanished or unreadable: retry */
      }
      if (Number.isFinite(holder) && holder !== process.pid && isAlive(holder)) return holder;
      rmSync(file, { force: true });
    }
  }
  return -1;
}

/**
 * `runWatchdog` under a run lock (AISDLC-1524). A run that finds the lock held by a live process
 * evaluates nothing, appends the overlap to `watchdog.jsonl` and returns `{ overlap: pid }`.
 */
export function runWatchdogLocked(
  boardDir: string,
  deps: WatchdogDeps = {},
): WatchdogReport | { overlap: number } {
  const now = deps.now ?? clockNow;
  const holder = takeRunLock(boardDir, deps.isAlive ?? processAlive);
  if (holder !== undefined) {
    appendFileSync(
      path.join(boardDir, WATCHDOG_LOG_FILE),
      JSON.stringify({ at: now().toISOString(), overlap: true, holderPid: holder }) + '\n',
      'utf8',
    );
    return { overlap: holder };
  }
  try {
    return runWatchdog(boardDir, deps);
  } finally {
    rmSync(path.join(boardDir, WATCHDOG_LOCK_FILE), { force: true });
  }
}

/** Open gaps in a report, as one line each. */
export function openGapLines(report: WatchdogReport): string[] {
  const lines: string[] = [];
  for (const row of report.rows) {
    if (row.unreadable !== undefined) {
      lines.push(`watchdog: ${row.name}: unreadable (${row.unreadable})`);
    }
    for (const item of row.pending.filter((i) => i.gap)) {
      lines.push(
        `watchdog gap: ${row.name}: ${item.id} pending ${item.ageSeconds}s, limit ${row.limitSeconds}s (${row.limitSource})` +
          (item.detail ? `: ${item.detail}` : '') +
          (item.repairReport ? `; ${item.repairReport}` : ''),
      );
    }
  }
  for (const c of report.componentRestarts ?? []) {
    if (c.outcome === 'escalated' || c.outcome === 'busy' || c.outcome === 'failed') {
      lines.push(
        `watchdog component ${c.outcome}: ${c.component}: ${c.evidence}${c.detail ? `; ${c.detail}` : ''}`,
      );
    }
  }
  for (const d of report.deliveries ?? []) {
    if (d.state !== 'unconfirmed' && d.state !== 'unsent') continue;
    lines.push(
      d.state === 'unconfirmed'
        ? `watchdog delivery unconfirmed: ${d.row}/${d.item}: message ${d.messageId} sent ${d.sentAt} has no receipt past the limit of ${d.limitSeconds}s`
        : `watchdog delivery unsent: ${d.row}/${d.item}: ${d.error ?? 'not queued'}`,
    );
  }
  return lines;
}

/** The `status` lines of the latest report: its age, then the open gaps. Empty when there is no report. */
export function formatWatchdogStatus(boardDir: string, now: Date): string[] {
  const report = readWatchdogReport(boardDir);
  if (!report) return [];
  const ageSec = Math.max(0, Math.round((now.getTime() - Date.parse(report.startedAt)) / 1000));
  const slow = slowRuns(boardDir);
  return [
    `watchdog: report ${ageSec}s old, ${report.openGaps} open gap(s)`,
    ...(slow
      ? [
          `watchdog slow: ${slow.slow} of the last ${slow.runs} runs took over ${SLOW_RUN_MS / 1000}s (median ${(slow.medianMs / 1000).toFixed(1)}s)`,
        ]
      : []),
    ...openGapLines(report),
  ];
}

/** True when the latest report has an open gap. */
export function hasOpenWatchdogGap(boardDir: string): boolean {
  return (readWatchdogReport(boardDir)?.openGaps ?? 0) > 0;
}
