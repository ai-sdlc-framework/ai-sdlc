/**
 * One wake-up of the dispatch session's loop (`/ai-sdlc operator-dispatch`).
 *
 * A tick does the mechanical work and returns what the session has to say:
 *
 *  1. Ingest: every new brief under `<board>/briefs/` becomes manifests, once.
 *     A brief is marked ingested in the loop's state file, so a later tick never
 *     enqueues it again. A brief the board refuses is not retried until the file
 *     changes.
 *  2. Verdict watch: every new verdict in `done/` or `failed/` is recorded, then
 *     the executor that produced it is asked to rotate (once per verdict; its hooks
 *     module writes the handoff and clears, AISDLC-1465), then the unblocking
 *     playbook runs on failures.
 *  3. Reports: a progress line at the configured cadence, and one summary when
 *     every task of an ingested brief has reached a final state.
 *
 * 4. Marker and budget: every tick writes a `DispatchTick` marker so the usage ledger can
 *    count the session's model turns per tick, and the turns-per-tick budget is reviewed.
 *
 * Messages are not sent from here. The tick returns escalations and reports and
 * the skill sends them, so this module never types into another session.
 *
 * A verdict is marked handled before anything is done for it: a crash can skip
 * a clear, but can never send a second one.
 */

import { deliverPlannerRequests } from '../kpi/mitigations.js';
import { retireFailedLanded } from '../dispatch/retire-landed.js';
import { WAITING_FOR_MAIN_CAUSE, type RedMainTickReport } from '../dispatch/red-main.js';
import type { TickTimer } from './tick-log.js';
import { DEFAULT_QUOTA_FLOOR, lowestRemaining, type Quota } from './gh-calls.js';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  lstatSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

import type { DispatchManifest } from '../dispatch/types.js';
import type { PromotedDecision } from '../decisions/escalation-chain.js';
import {
  boardStateOf,
  collectVerdicts,
  loadEligibilityContext,
  peekQueue,
  retireLandedQueued,
  TASK_ID_RE,
  unmetPrerequisites,
  unreadableTaskFile,
  DEFAULT_HEARTBEAT_STALE_MS,
} from '../dispatch/board.js';
import type { EnqueueEntry } from '../dispatch/enqueue.js';
import type { DispatchVerdict } from '../dispatch/types.js';
import { sanitizeVerdict } from '../dispatch/verdict-fields.js';
import { parseBrief, type ParsedBrief } from './brief-format.js';
import { pruneEvents } from './pr-snapshot.js';
import { formatPrAlarms, runPrAlarmTick } from '../kpi/pr-alarms.js';
import { refreshFlowKpis, type FlowPr, type FlowReport } from '../kpi/flow.js';
import {
  formatKpiEpisodes,
  runKpiEpisodeTick,
  type KpiEpisodeTickDeps,
  type KpiNotice,
  type KpiWake,
} from '../kpi/episode.js';
import { processCanaryEvents, type CanaryReport } from './canary.js';
import {
  downFinishedExecutors,
  downGoneExecutors,
  dynamicExecutors,
  isEphemeralWorker,
  downIdleSurplus,
  reapOrphanSessions,
  spawnForEligibleClaims,
  type EphemeralDeps,
  type EphemeralReport,
} from './ephemeral-tick.js';
import { watchdogStaleLine } from './watchdog-job.js';
import { runWebhookHealthTick, type WebhookHealthTickDeps } from './webhook-health.js';
import {
  checkDrainStall,
  checkStuckPrs,
  formatDrainStall,
  formatStuckPr,
  resolveStallAfterMinutes,
  resolveStuckAfterMinutes,
  type StuckPrRecord,
} from './drain-stall.js';
import { runBudgetPacer, type UsageDeps } from './budget.js';
import { readHold, type Hold } from './hold.js';
import { runSchedulerHook, type SchedulerHookDeps } from './scheduler-hook.js';
import {
  advanceCanaryRun,
  canaryDue,
  endCanaryLimit,
  executorSlots,
  hasClearStamp,
  isCanaryTask,
  noteCanaryHold,
  noteCanaryLimited,
  runningCanary,
  startCanaryRun,
  writeClearStamp,
  type CanaryStage,
  type ReadExecutorCap,
} from './loop-canary.js';
import {
  classifyHumanAttention,
  formatHumanAttentionRow,
  formatHumanAttentionStall,
  type HumanAttentionPr,
  type HumanAttentionRow,
} from './human-attention.js';
import { noteMissingLandGrant, type LandReport } from './land-eligible.js';
import type { DispatchTickMarker } from '../usage/dispatch-turns.js';
import type { MarkReadyReport } from './mark-ready.js';
import type { PlaybookOutcome } from './playbook.js';
import {
  classifyClosedUnmerged,
  type ClosedUnmergedReport,
  type ListedClosedPr,
} from '../kpi/closed-unmerged.js';
import { withReconcileLock } from './reconcile-lock.js';
import { summariseLanding, takeSuppressedNote } from './reconcile.js';
import { triageHeld } from './held-triage.js';
import { takeRestartRequests } from './restart-lock.js';
import { clearRotateRequest, readRotateRequests } from './rotate-request.js';
import { readLastRotations } from './delivery.js';
import { readRosterChecked } from './roster.js';
import type { RosterEntry } from './types.js';
import { isSpawnedExecutorNameOf } from './validate.js';
import type { ParentUpkeepResult } from '../steps/00-parent-upkeep.js';
import { formatStall, reapStalledClaims, type StallDeps, type StalledReport } from './stall.js';

/** Filename of the loop's state under the board directory. */
export const LOOP_STATE_FILENAME = 'operator-dispatch.state.json';
/** Default spacing of planner progress reports. */
export const DEFAULT_REPORT_EVERY_MS = 15 * 60 * 1000;

/** Seconds until the next wake when a brief or a verdict was handled this tick. */
export const WAKE_PENDING_SEC = 30;
/** Seconds until the next wake when work is queued or inflight; a new verdict wakes the session sooner. */
export const WAKE_ACTIVE_SEC = 300;
/** Seconds until the next wake when the board is empty and nothing is inflight. */
export const WAKE_IDLE_SEC = 1800;

/** Why the session should wake after `nextWakeSec`. */
export type WakeReason = 'pending' | 'active' | 'idle';

/** What the loop remembers between ticks. */
export interface LoopState {
  schemaVersion: 'v1';
  /** Brief filename -> the tasks it enqueued. */
  ingested: Record<string, { tasks: string[]; summarised: boolean }>;
  /**
   * Brief filename -> the refusal record (AISDLC-952). A bare number is the older
   * format (mtime only) and is still read.
   */
  rejected: Record<string, number | RejectedBrief>;
  /** Verdicts already handled, as `<state>:<task>:<completedAt>`. */
  handled: string[];
  lastReportAt?: string;
  /** The parent upkeep report last sent; absent after a clean upkeep (AISDLC-1710). */
  lastUpkeepReport?: string;
  /** When the tick last read GitHub (AISDLC-960). */
  lastGithubReadAt?: string;
  /** Whether the board was held at the last tick; a held-to-free change is `holdLifted` (AISDLC-1089). */
  wasHeld?: boolean;
  /** When a tick last ran, and who ran it (AISDLC-1096). */
  lastTickAt?: string;
  lastTickBy?: 'host' | 'scheduler';
  /** Spawn errors of the last tick, one per task; `status` prints them (AISDLC-1117). */
  lastSpawnErrors?: { taskId: string; error: string }[];
  /** When this drain window began (AISDLC-831); set on the first tick. */
  drainStartedAt?: string;
  /** Consecutive ticks a session met an auto-restart rule (AISDLC-1110); dropped when it stops. */
  restartStreak?: Record<string, number>;
  /** Consecutive ticks the cap sat below the running executors (AISDLC-1083); the second downs the idle surplus. */
  overCapTicks?: number;
  /** Ticks since dispatch asked an over-context session to rotate (AISDLC-1150); dropped once it is under threshold. */
  rotateAsked?: Record<string, number>;
  /** Over-context sessions whose grace lapsed with no rotation and were escalated once (AISDLC-1448). */
  rotateEscalated?: string[];
  /** Over-context sessions whose first grace ended with a written handoff; one more runs (AISDLC-1793). */
  rotateProven?: string[];
  /**
   * AISDLC-1465: when the tick first saw each session over its context threshold; dropped once it is
   * under. `status` alerts when no rotation was logged within one tick interval of it.
   */
  overSince?: Record<string, string>;
  /**
   * Failed verdicts already escalated while the board was held (AISDLC-1382), as
   * `<handled key>:<outcome>:<head sha>`; dropped on the first tick that is not held.
   */
  heldEscalated?: string[];
}

/** A roster session as the restart rules see it (AISDLC-1110). */
export interface SessionHealth {
  name: string;
  role: string;
  /** Live state: `busy`, `idle`, `unknown`, `starting` or `gone`. */
  state: string;
  inflightTask?: string;
  /** AISDLC-1838.1: the `unknown` state is a tmux read that timed out, which is no restart cause. */
  tmuxTimedOut?: boolean;
  /** Measured context is above the role's clear threshold. */
  overThreshold?: boolean;
  /** AISDLC-2002: measured context reached the upper limit (`ROTATE_CEILING_FACTOR`). */
  overCeiling?: boolean;
  /** Pipeline phase of {@link inflightTask}. */
  phase?: string;
  /** ISO time of the last heartbeat of {@link inflightTask}. */
  lastHeartbeat?: string;
}

/**
 * AISDLC-2002: an executor waiting on its reviewer subagents reads as `unknown` and cannot rotate until
 * its turn ends, so a lapsed grace raises no alarm while the claim heartbeat is younger than
 * {@link DEFAULT_HEARTBEAT_STALE_MS} and its context is under the upper limit.
 */
function waitsOnReviewers(s: SessionHealth, now: Date): boolean {
  if (s.role !== 'executor' || s.state !== 'unknown' || s.overCeiling) return false;
  if (!s.inflightTask || s.phase !== 'awaiting-reviewers' || !s.lastHeartbeat) return false;
  return now.getTime() - Date.parse(s.lastHeartbeat) < DEFAULT_HEARTBEAT_STALE_MS;
}

/** What the tick did about one restart rule or request. */
export interface RestartReport {
  session: string;
  cause: 'unknown-no-task' | 'idle-with-queue' | 'over-context' | 'request';
  status: 'restarted' | 'failed' | 'requested-rotate' | 'escalated';
  reason?: string;
}

/** Why and when the board refused a brief. */
export interface RejectedBrief {
  /** Modification time (ms) of the brief when it was refused. */
  mtime: number;
  /** The refusal message. */
  error: string;
  /** Parent `HEAD` at refusal; absent when it could not be read. */
  parentHead?: string;
}

/** Parent repository `HEAD`, or undefined when it cannot be read. */
export function readParentHead(cwd: string): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
}

function emptyState(): LoopState {
  return { schemaVersion: 'v1', ingested: {}, rejected: {}, handled: [] };
}

/** Path of the loop state file. */
export function loopStatePath(boardDir: string): string {
  return path.join(boardDir, LOOP_STATE_FILENAME);
}

/** Read the loop state; a missing or unreadable file is a fresh state. */
export function readLoopState(boardDir: string): LoopState {
  try {
    const parsed = JSON.parse(readFileSync(loopStatePath(boardDir), 'utf-8')) as Partial<LoopState>;
    if (parsed?.schemaVersion !== 'v1') return emptyState();
    return {
      schemaVersion: 'v1',
      ingested: parsed.ingested ?? {},
      rejected: parsed.rejected ?? {},
      handled: Array.isArray(parsed.handled) ? parsed.handled : [],
      ...(parsed.lastReportAt ? { lastReportAt: parsed.lastReportAt } : {}),
      ...(parsed.lastUpkeepReport ? { lastUpkeepReport: parsed.lastUpkeepReport } : {}),
      ...(parsed.lastGithubReadAt ? { lastGithubReadAt: parsed.lastGithubReadAt } : {}),
      ...(parsed.wasHeld ? { wasHeld: true } : {}),
      ...(parsed.lastTickAt ? { lastTickAt: parsed.lastTickAt } : {}),
      ...(parsed.lastTickBy ? { lastTickBy: parsed.lastTickBy } : {}),
      ...(Array.isArray(parsed.lastSpawnErrors) && parsed.lastSpawnErrors.length > 0
        ? { lastSpawnErrors: parsed.lastSpawnErrors }
        : {}),
      ...(parsed.restartStreak ? { restartStreak: parsed.restartStreak } : {}),
      ...(typeof parsed.overCapTicks === 'number' ? { overCapTicks: parsed.overCapTicks } : {}),
      ...(parsed.rotateAsked ? { rotateAsked: parsed.rotateAsked } : {}),
      ...(parsed.overSince &&
      typeof parsed.overSince === 'object' &&
      !Array.isArray(parsed.overSince)
        ? { overSince: parsed.overSince }
        : {}),
      ...(Array.isArray(parsed.rotateEscalated) && parsed.rotateEscalated.length > 0
        ? { rotateEscalated: parsed.rotateEscalated }
        : {}),
      ...(Array.isArray(parsed.rotateProven) && parsed.rotateProven.length > 0
        ? { rotateProven: parsed.rotateProven }
        : {}),
      ...(Array.isArray(parsed.heldEscalated) && parsed.heldEscalated.length > 0
        ? { heldEscalated: parsed.heldEscalated }
        : {}),
    };
  } catch {
    return emptyState();
  }
}

/** Write the loop state. */
export function saveLoopState(boardDir: string, state: LoopState): void {
  mkdirSync(boardDir, { recursive: true });
  const target = loopStatePath(boardDir);
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf-8');
  renameSync(tmp, target);
}

/** Map a parsed brief to the entries the board enqueues (the same mapping `cli-dispatch enqueue --from-brief` uses). */
export function briefToEnqueueEntries(brief: ParsedBrief): EnqueueEntry[] {
  return brief.entries.map((e): EnqueueEntry => ({
    taskId: e.task,
    ...(e.after.length > 0 ? { after: e.after } : {}),
    ...(e.sequenceGroup ? { sequenceGroup: e.sequenceGroup } : {}),
    ...(e.priority !== undefined ? { priority: e.priority } : {}),
    wave: e.wave,
    ...(e.fixesPr !== undefined ? { fixesPr: e.fixesPr } : {}),
    ...(e.prHeadRef ? { prHeadRef: e.prHeadRef } : {}),
  }));
}

/**
 * `after` ids in a brief block that are neither a task in the block nor known to the caller
 * (queued, inflight, delivered or done). A known id that is unfinished holds its task.
 * Returns `"<task> -> <after>"` strings; empty when the block is self-consistent.
 */
export function findUnresolvedAfter(
  entries: readonly EnqueueEntry[],
  isKnown: (taskId: string) => boolean,
): string[] {
  const inBlock = new Set(entries.map((e) => e.taskId.toUpperCase()));
  const out: string[] = [];
  for (const e of entries) {
    for (const dep of e.after ?? []) {
      if (!inBlock.has(dep.toUpperCase()) && !isKnown(dep)) out.push(`${e.taskId} -> ${dep}`);
    }
  }
  return out;
}

/** What a clear attempt did for one verdict. */
export interface ClearReport {
  /** `rotate-requested`: the executor's hooks module was asked to rotate (AISDLC-1465); nothing is typed. */
  status: 'rotate-requested' | 'failed' | 'refused' | 'not-permitted' | 'skipped';
  executor?: string;
  reason?: string;
}

/** What the tick did with one verdict. */
export interface VerdictReport {
  taskId: string;
  state: 'done' | 'failed';
  outcome: string;
  workerId: string;
  clear: ClearReport;
  playbook?: PlaybookOutcome;
  /** Decision ids on the verdict that passed validation (never the raw field). */
  decisionIds?: string[];
  /** Verdict fields that failed validation and were dropped, never forwarded. */
  rejectedFields?: string[];
}

/** One line for the planner. */
export interface PlannerReport {
  kind: 'progress' | 'brief-complete' | 'drain-stall' | 'webhook-health';
  text: string;
  /** `false`: information, sent to the planner only with a notice that needs action (AISDLC-1969). */
  needsAction: boolean;
}

/** KPI lines that only say what was delivered or closed, and alarms that ask for no answer. */
const KPI_INFORMATION_LINE =
  /: model woken for |^kpi: operator notified |: episode \S+ closed, |closed as a duplicate of |^kpi alarm late-pr closed: |^kpi alarms by cause: |no answer needed\)$/;

/** Whether a line of `formatKpiEpisodes` or `formatPrAlarms` wakes the planner (AISDLC-1969). */
export const kpiLineNeedsAction = (line: string): boolean => !KPI_INFORMATION_LINE.test(line);

/** The turns-per-tick budget check, as the loop reports it. */
export interface TurnBudgetReview {
  /** Rolling median of turns per tick over the window, null when no tick has completed. */
  median: number | null;
  budget: number;
  overBudget: boolean;
  /** Present when this tick filed a Decision. */
  decisionId?: string;
  /** Step that used the most turns, when over budget. */
  costliestStep?: string;
  /** Why no Decision was filed although over budget (one is already open). */
  skipped?: string;
}

/** Everything a tick did. */
export interface TickResult {
  ingested: { file: string; tasks: string[] }[];
  ingestErrors: { file: string; error: string }[];
  /** Brief tasks already on the board (a resume, say): skipped, the rest of the brief ingested (AISDLC-868). */
  skipped?: { file: string; taskId: string; state: string }[];
  verdicts: VerdictReport[];
  /** Failures the playbook could not fix; the skill messages the planner with each. */
  escalations: { taskId: string; message: string }[];
  reports: PlannerReport[];
  /** Stalled claims reaped this tick (AISDLC-826); the planner is not asked about them. */
  stalled?: StalledReport[];
  /** Open PRs that need a human (AISDLC-888); absent when there are none. */
  humanAttention?: HumanAttentionRow[];
  /** Seconds the session should sleep before the next wake-up (30, 300 or 1800). */
  nextWakeSec: number;
  wakeReason: WakeReason;
  /** Present when the `mark-ready-after-codeql` action is granted and a hook was supplied. */
  markReady?: MarkReadyReport;
  /** Present when the `land-eligible-prs` action is granted and a hook was supplied (AISDLC-894). */
  landed?: LandReport;
  /** Decisions moved up a tier this tick because their timebox lapsed. */
  promotions?: PromotedDecision[];
  /** Present while the board is held (AISDLC-899): claims and relaunches are skipped, reporting is not. */
  held?: Hold;
  /** Held tasks announced to the planner this tick (AISDLC-1244). */
  heldAnnounced?: string[];
  /** Present when the tick skipped its GitHub reads for low quota (AISDLC-963). */
  quotaSkip?: { remaining: number; floor: number };
  /** Present when the parent upkeep ran this tick (AISDLC-981). */
  parentUpkeep?: ParentUpkeepResult;
  /** Present when a pipeline canary event set or lifted the hold this tick (AISDLC-1023). */
  canary?: CanaryReport;
  /** Present when the ephemeral steps downed or spawned an executor, or a spawn failed (RFC-0059). */
  ephemeral?: EphemeralReport;
  /** True on the first tick after a hold was lifted (AISDLC-1089). */
  holdLifted?: boolean;
  /** Task ids queued and eligible to claim, in claim order; filled by `cli-hierarchy tick` (AISDLC-1089). */
  eligibleQueued?: string[];
  /** Names of idle executor sessions; filled by `cli-hierarchy tick` (AISDLC-1089). */
  idleExecutors?: string[];
  /** PRs closed unmerged in the drain window (AISDLC-831); absent when GitHub was not read. */
  closedUnmerged?: number;
  /** Deterministic list of what stops the drain; the dispatch command sends it to the planner when it changes. */
  blockers: string[];
  /** The marker written for this tick. */
  tickMarker: DispatchTickMarker;
  /** Restarts the tick performed (AISDLC-1110): two-tick rules and consumed request files. */
  restarts?: RestartReport[];
  /** Present when a budget review was supplied and did not fail. */
  turnBudget?: TurnBudgetReview;
  /**
   * AISDLC-1533: the KPI episode events that wake the dispatch model (an opening, a reopening, an
   * unacknowledged window end). The host submits one prompt per entry; nothing else prompts it.
   */
  kpiWakes?: KpiWake[];
}

/**
 * How long the session may sleep. `markReady.failedAnalyze` is deliberately not counted
 * as handled work: it is a standing condition that repeats every tick until fixed, so
 * counting it would pin the 30s wake and break the idle budget. Work handled this tick, or a brief the board
 * refused, wakes it soon; queued or inflight work is watched at a slower rate (a new
 * brief or verdict file wakes it sooner); an empty board with nothing inflight sleeps
 * the longest, so an idle session costs at most two model calls an hour.
 */
export function computeNextWake(
  boardDir: string,
  result: Pick<TickResult, 'ingested' | 'ingestErrors' | 'verdicts' | 'escalations' | 'reports'> &
    Partial<Pick<TickResult, 'stalled'>>,
  markReady?: MarkReadyReport,
): { nextWakeSec: number; wakeReason: WakeReason } {
  const handled =
    result.ingested.length > 0 ||
    result.ingestErrors.length > 0 ||
    result.verdicts.length > 0 ||
    result.escalations.length > 0 ||
    (result.stalled?.length ?? 0) > 0 ||
    (markReady !== undefined && markReady.readied.length > 0);
  if (handled) return { nextWakeSec: WAKE_PENDING_SEC, wakeReason: 'pending' };
  const c = peekQueue(boardDir);
  if (c.queued + c.inflight > 0) return { nextWakeSec: WAKE_ACTIVE_SEC, wakeReason: 'active' };
  return { nextWakeSec: WAKE_IDLE_SEC, wakeReason: 'idle' };
}

/**
 * What stops the drain, as plain lines (AISDLC-899): the hold, failures awaiting the
 * planner, queued tasks whose prerequisite has not finished, and queued work with no
 * running executor. Deterministic, so the command can send it whenever it changes.
 */
export function computeBlockers(
  boardDir: string,
  held: Hold | null,
  escalations: readonly { taskId: string }[],
): string[] {
  const out: string[] = [];
  if (held) out.push(`held: ${held.reason}`);
  for (const e of escalations) out.push(`${e.taskId}: failure awaits the planner`);
  const queueDir = path.join(boardDir, 'queue');
  let queued = 0;
  if (existsSync(queueDir)) {
    // The same rule the eligible queue uses (AISDLC-1341): landed, or Done on main.
    const ctx = loadEligibilityContext(boardDir);
    for (const f of readdirSync(queueDir).sort()) {
      if (!f.endsWith('.json')) continue;
      queued += 1;
      try {
        const m = JSON.parse(readFileSync(path.join(queueDir, f), 'utf-8')) as DispatchManifest;
        if (!m.taskId) continue;
        const { ids, unreadable } = unmetPrerequisites(m, ctx);
        if (ids.length > 0) out.push(`${m.taskId}: waits on ${ids.join(', ')}`);
        if (unreadable) out.push(`${m.taskId}: ${unreadableTaskFile(unreadable)}`);
      } catch {
        /* an unreadable manifest is not a blocker line */
      }
    }
  }
  if (queued > 0) {
    try {
      const running = readRosterChecked(boardDir).roster.sessions.filter(
        (s) => s.role === 'executor' && s.status === 'running',
      );
      if (running.length === 0) out.push(`${queued} task(s) queued and no executor running`);
    } catch {
      /* no roster: nothing to say */
    }
  }
  return out;
}

/** Collaborators of {@link runDispatchTick}; every one is injected in tests. */
export interface LoopDeps {
  boardDir: string;
  /** Roster name of the dispatch session. */
  workerId: string;
  now: () => Date;
  /** Writes manifests for the entries, or throws without writing any. */
  enqueue: (entries: EnqueueEntry[]) => string[];
  /**
   * Asks one executor's hooks module to rotate (AISDLC-1465): a rotate request the dispatch module
   * delivers through `$.session.send`. The module writes the handoff and clears; nothing types into a pane.
   */
  clear: (opts: { executor: string; taskId?: string }) => Promise<{ ok: boolean; reason?: string }>;
  /** Applies the unblocking playbook to a failure. */
  playbook: (verdict: DispatchVerdict) => PlaybookOutcome | Promise<PlaybookOutcome>;
  /** Actions the policy grants the dispatch role. */
  operational: ReadonlySet<string>;
  reportEveryMs?: number;
  /** AISDLC-1681: times `fn` as the tick part `name`; absent runs `fn` untimed. */
  part?: TickTimer['part'];
  /**
   * AISDLC-1513: runs the adopter's scheduler plugin once per tick when `scheduler.url` is set. Absent
   * means no hook; with the key unset in the board config the hook reads nothing more and writes nothing.
   */
  schedulerHook?: Pick<SchedulerHookDeps, 'workDir' | 'loadPlugin'>;
  /** Marks CodeQL-clean drafts ready; called only when `mark-ready-after-codeql` is granted. */
  markReady?: () => MarkReadyReport;
  /** Lands eligible own-author PRs through merge-if-eligible; called only when `land-eligible-prs` is granted. */
  landEligible?: () => Promise<LandReport>;
  /**
   * AISDLC-1681.1: replaces `landEligible` and `reconcileNow` with a detached pass. Returns the
   * report of the last finished pass and, when `start`, begins the next one.
   */
  landJob?: (start: boolean) => LandReport | undefined;
  /**
   * In-tick reconcile pass (AISDLC-1189): queues repairs before the spawn step. Runs under the
   * reconcile lock, after landing; called only on a fresh GitHub read.
   */
  reconcileNow?: () => void | Promise<void>;
  /** Moves escalated decisions whose tier timebox lapsed up one tier; its failure never fails the tick. */
  promoteExpired?: () => PromotedDecision[];
  /**
   * Stall check (AISDLC-826). Absent means no check runs; `boardDir`, `now`,
   * `clear` and `requeue` default to this tick's own.
   */
  stall?: Partial<Omit<StallDeps, 'boardDir' | 'now'>>;
  /** Open PRs for the human-attention section (AISDLC-888); undefined when GitHub cannot be read. */
  listPrs?: () => HumanAttentionPr[] | undefined;
  /** Parent `HEAD`; a rejected brief is retried when it moves (AISDLC-952). */
  parentHead?: () => string | undefined;
  /** AISDLC-1751: re-enters tasks that waited for main and reports each red-main cause once. */
  redMain?: () => RedMainTickReport;
  /** Token budget pacer inputs (AISDLC-1072); absent means no sampling. */
  usage?: UsageDeps;
  /** Live remaining quota (AISDLC-963); below `quotaFloor` the tick skips its GitHub reads. */
  quota?: () => Quota | undefined;
  /** Floor of remaining quota; default 300. */
  quotaFloor?: number;
  /**
   * Parent upkeep (AISDLC-981): orchestrator-state recovery, merged-worktree sweep and
   * untracked-file sync, once per tick. The executors only assert the parent.
   */
  parentUpkeep?: () => Promise<ParentUpkeepResult | undefined>;
  /** Starts a detached usage-ledger ingest once per tick (AISDLC-1122); must not block. */
  usageIngest?: () => void;
  /** Daily board backup (AISDLC-1130); best effort, must not block the tick. */
  boardBackup?: () => void;
  /**
   * RFC-0049 section 9.3 capability liveness (AISDLC-1442): files the one-per-day Decision for each
   * degraded or never-observed required capability. Once per tick; its failure never fails the tick.
   */
  capabilityLiveness?: () => void;
  /** Operator digest producer (AISDLC-1446); once per tick, its failure never fails the tick. */
  operatorDigest?: () => void;
  /** Landed task ids for retiring failed verdicts (AISDLC-1243); absent means no retire step. */
  completedOnMain?: () => ReadonlyMap<string, string> | undefined;
  /** Ephemeral executors (RFC-0059): down on verdict, sweep, spawn per claim; absent means standing executors only. */
  ephemeral?: EphemeralDeps;
  /** PRs for the closed-unmerged KPI (AISDLC-831); undefined when GitHub cannot be read. */
  listAllPrs?: () => ListedClosedPr[] | undefined;
  /** Files the hotfix task for a red pipeline canary (AISDLC-1023); absent means events are not processed. */
  fileHotfix?: (opts: { sha: string; detail: string }) => string;
  /** Hierarchy loop canary (AISDLC-1102); absent means no synthetic task is ever enqueued. */
  loopCanary?: {
    workDir: string;
    baseSha: () => string;
    deadlinesMs?: Record<CanaryStage, number>;
    intervalMs?: number;
    /** The spawn cap (AISDLC-1743); absent with standing executors only. */
    executorCap?: ReadExecutorCap;
  };
  /** Webhook health (AISDLC-1157); absent means no check runs. `boardDir` and `now` default to this tick's own. */
  webhookHealth?: Omit<WebhookHealthTickDeps, 'boardDir' | 'now'>;
  /** KPI breach episodes (AISDLC-1532); absent means none is opened or closed. */
  kpiEpisodes?: Pick<KpiEpisodeTickDeps, 'workDir' | 'runner' | 'env'>;
  /** AISDLC-1534: delivers an episode's planner request and closing notice; throws when it cannot. */
  kpiPlannerNotify?: (text: string) => void;
  /**
   * AISDLC-1533: sends one episode notice to the operator through the AISDLC-1528 channel; true
   * when it reached a channel. Absent means notices are not sent.
   */
  kpiNotify?: (notice: KpiNotice) => Promise<boolean>;
  /** AISDLC-1524: whether the watchdog job is installed here; absent means it is not expected. */
  watchdogExpected?: () => boolean;
  /**
   * Stuck-PR stall (AISDLC-1156, DEC-0291). On opening a `stuck-pr` stall the tick files one timeboxed
   * operational Decision and raises one operator notification; both are optional and each failure is contained.
   */
  stuckPr?: {
    fileDecision?: (r: StuckPrRecord) => string;
    notify?: (r: StuckPrRecord) => void;
  };
  /** Idle executors holding no inflight task (AISDLC-1101); absent means no drain-stall check runs. */
  idleExecutors?: () => string[];
  /** Who runs this tick; the scheduler stands in for a silent host (AISDLC-1096). Default host. */
  tickedBy?: 'host' | 'scheduler';
  /** Numbers of the open PRs, for pruning consumed webhook events; undefined when GitHub cannot be read. */
  openPrNumbers?: () => ReadonlySet<number> | undefined;
  /** Live sessions for the two-tick restart rules (AISDLC-1110); absent means no auto-restart. */
  sessions?: () => SessionHealth[];
  /** Restarts one roster session of any role; called by the tick only. */
  restartSession?: (name: string) => Promise<{ ok: boolean; reason?: string }>;
  /**
   * Asks a session's hooks module to rotate (AISDLC-1150). The module's rotation is the only one
   * (AISDLC-1465): an over-context session is never restarted; a lapsed grace is escalated.
   */
  requestRotate?: (name: string) => Promise<{ ok: boolean; reason?: string }>;
  /**
   * Files the one `session-rotation:<name>` escalation and alerts the operator; returns its id, or
   * undefined when the handoff is written and nothing was filed (AISDLC-1793). `handoffWasProven`
   * marks the end of the second grace of such a session.
   */
  escalateRotation?: (
    name: string,
    handoffWasProven: boolean,
  ) => string | undefined | Promise<string | undefined>;
  /**
   * Withdraws rotation alarms whose session is gone (AISDLC-1770) or under its threshold again
   * (AISDLC-1793); its failure never fails the tick.
   */
  closeRotationAlarms?: () => unknown;
  /** Records the tick marker; its failure never fails the tick. */
  recordTick?: (marker: DispatchTickMarker) => void;
  /** Checks the turns-per-tick budget and files a Decision on an overrun; its failure never fails the tick. */
  reviewTurnBudget?: () => TurnBudgetReview | Promise<TurnBudgetReview>;
  /** Classifies held tasks and tells the planner once about a hold that cannot clear (AISDLC-1244). */
  heldTriage?: { repoDir: string; notify: (text: string) => void };
}

function ingestBriefs(
  deps: LoopDeps,
  state: LoopState,
): Pick<TickResult, 'ingested' | 'ingestErrors'> & {
  skipped: { file: string; taskId: string; state: string }[];
} {
  const result: Pick<TickResult, 'ingested' | 'ingestErrors'> & {
    skipped: { file: string; taskId: string; state: string }[];
  } = { ingested: [], ingestErrors: [], skipped: [] };
  const dir = path.join(deps.boardDir, 'briefs');
  if (!existsSync(dir)) return result;
  const head = deps.parentHead?.();
  for (const file of readdirSync(dir).sort()) {
    const full = path.join(dir, file);
    // lstat: a symlink named like a brief is never followed.
    if (!file.endsWith('.md') || !lstatSync(full).isFile()) continue;
    if (state.ingested[file]) continue;
    const mtime = statSync(full).mtimeMs;
    const prior = state.rejected[file];
    if (prior !== undefined) {
      const rec: RejectedBrief =
        typeof prior === 'number' ? { mtime: prior, error: '(error text not recorded)' } : prior;
      const headMoved =
        rec.parentHead !== undefined && head !== undefined && rec.parentHead !== head;
      if (rec.mtime === mtime && !headMoved) {
        result.ingestErrors.push({ file, error: rec.error });
        continue;
      }
    }
    try {
      const all = briefToEnqueueEntries(parseBrief(readFileSync(full, 'utf-8')));
      const entries = all.filter((e) => {
        const where = boardStateOf(deps.boardDir, e.taskId);
        if (where) result.skipped.push({ file, taskId: e.taskId, state: where });
        return !where;
      });
      if (entries.length > 0) deps.enqueue(entries);
      state.ingested[file] = { tasks: entries.map((e) => e.taskId), summarised: false };
      delete state.rejected[file];
      saveLoopState(deps.boardDir, state);
      result.ingested.push({ file, tasks: entries.map((e) => e.taskId) });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      state.rejected[file] = { mtime, error, ...(head !== undefined ? { parentHead: head } : {}) };
      saveLoopState(deps.boardDir, state);
      result.ingestErrors.push({ file, error });
    }
  }
  return result;
}

function stateOf(verdict: DispatchVerdict): 'done' | 'failed' {
  return verdict.outcome === 'success' || verdict.outcome === 'iterate-needed' ? 'done' : 'failed';
}

async function watchVerdicts(
  deps: LoopDeps,
  state: LoopState,
  held: Hold | null,
): Promise<Pick<TickResult, 'verdicts' | 'escalations'> & { seen: DispatchVerdict[] }> {
  const out: Pick<TickResult, 'verdicts' | 'escalations'> & { seen: DispatchVerdict[] } = {
    verdicts: [],
    escalations: [],
    seen: [],
  };
  const executors = new Set(
    readRosterChecked(deps.boardDir)
      .roster.sessions.filter((e) => e.role === 'executor' && e.status === 'running')
      .map((e) => e.name),
  );
  for (const raw of collectVerdicts(deps.boardDir)) {
    // Read before the playbook runs: a requeue deletes the failed verdict from disk, and
    // teardown must still see it this tick (AISDLC-1417).
    out.seen.push(raw);
    const verdictState = stateOf(raw);
    const key = `${verdictState}:${raw.taskId}:${raw.completedAt}`;
    if (state.handled.includes(key)) continue;
    const heldKey = `${key}:${raw.outcome}:${raw.commitSha ?? ''}`;
    // AISDLC-1417: a finished ephemeral executor is downed whatever the hold, so its
    // success verdict is consumed now; nothing is cleared and no playbook runs for it.
    const consumeHeld =
      held !== null &&
      verdictState === 'done' &&
      deps.ephemeral !== undefined &&
      isEphemeralWorker(deps.boardDir, raw.workerId);
    // Otherwise, held, the clear and the playbook do not run, so the verdict stays
    // unhandled and is processed on the first tick after `resume`.
    if (!held || consumeHeld) {
      state.handled.push(key);
      saveLoopState(deps.boardDir, state);
    }

    // Everything below this line, and everything printed for the session, comes
    // from the checked copy: a hand-written verdict file never reaches the model,
    // the planner or a command line in its raw form.
    const { verdict, dropped } = sanitizeVerdict(raw);
    const report: VerdictReport = {
      taskId: verdict.taskId,
      state: verdictState,
      outcome: verdict.outcome,
      workerId: verdict.workerId,
      clear: { status: 'skipped', reason: 'the verdict was not written by a roster executor' },
      ...(verdict.decisionIds ? { decisionIds: verdict.decisionIds } : {}),
      ...(dropped.length > 0 ? { rejectedFields: dropped } : {}),
    };
    if (consumeHeld) {
      report.clear = {
        status: 'skipped',
        executor: verdict.workerId,
        reason: 'ephemeral executor: downed',
      };
    } else if (held) {
      report.clear = { status: 'skipped', reason: `the board is held: ${held.reason}` };
      // AISDLC-1382: the verdict is seen again on every held tick; the planner hears of it once.
      if (
        verdictState === 'failed' &&
        raw.cause !== WAITING_FOR_MAIN_CAUSE &&
        !(state.heldEscalated ?? []).includes(heldKey)
      ) {
        state.heldEscalated = [...(state.heldEscalated ?? []), heldKey];
        saveLoopState(deps.boardDir, state);
        // The playbook re-queues and relaunches; held, the planner decides instead.
        out.escalations.push({
          taskId: verdict.taskId,
          message: `${verdict.taskId} failed (${verdict.outcome}) while the board is held (${held.reason}); the playbook did not run.`,
        });
      }
    } else {
      if (deps.ephemeral && isEphemeralWorker(deps.boardDir, verdict.workerId)) {
        // The executor ends with its task: dispatch downs it in this tick instead of clearing it.
        report.clear = {
          status: 'skipped',
          executor: verdict.workerId,
          reason: 'ephemeral executor: downed',
        };
      } else if (executors.has(verdict.workerId)) {
        report.clear = await clearOnce(deps, state, verdict);
      }
      if (verdictState === 'failed' && isCanaryTask(verdict.taskId)) {
        // A synthetic canary failure is the canary's own to report, never a playbook requeue.
      } else if (verdictState === 'failed') {
        const outcome = await deps.playbook(verdict);
        report.playbook = outcome;
        if (outcome.escalation) out.escalations.push(outcome.escalation);
      }
    }
    out.verdicts.push(report);
  }
  // Not held, every verdict on the board was handled above: the held-escalation record is spent.
  if (!held && state.heldEscalated) {
    delete state.heldEscalated;
    saveLoopState(deps.boardDir, state);
  }
  return out;
}

/**
 * AISDLC-1734: a tick stopped between a teardown and its stamp leaves a removed executor with no
 * stamp; write it for every recorded verdict of a spawned executor that is gone. A down removes
 * the roster entry only when it succeeded, so a failed teardown is never stamped.
 */
function stampMissedTeardowns(
  deps: LoopDeps,
  state: LoopState,
  seen: readonly DispatchVerdict[],
): void {
  const eph = deps.ephemeral;
  if (!eph) return;
  try {
    const { roster, rejected } = readRosterChecked(deps.boardDir);
    // A rejected entry may name a live executor, so the roster proves no removal.
    if (rejected.length > 0) return;
    const live = new Set(roster.sessions.map((e) => e.name));
    for (const v of seen) {
      const name = v.workerId;
      if (live.has(name) || !isSpawnedExecutorNameOf(name, v.taskId)) continue;
      if (!state.handled.includes(`${stateOf(v)}:${v.taskId}:${v.completedAt}`)) continue;
      if (hasClearStamp(deps.boardDir, name, Date.parse(v.completedAt))) continue;
      if (eph.sessionGone?.({ name, tmuxSession: name } as RosterEntry) === false) continue;
      writeClearStamp(deps.boardDir, name, deps.now());
    }
  } catch {
    /* an unreadable roster or tmux server is retried next tick */
  }
}

async function clearOnce(
  deps: LoopDeps,
  state: LoopState,
  verdict: DispatchVerdict,
): Promise<ClearReport> {
  const executor = verdict.workerId;
  if (!deps.operational.has('clear-executor-context')) {
    return { status: 'not-permitted', executor, reason: 'clear-executor-context is not granted' };
  }
  try {
    // The task id goes on the clear event only when it is well formed.
    const taskId = TASK_ID_RE.test(verdict.taskId) ? verdict.taskId : undefined;
    // AISDLC-1465: the executor's module rotates itself; the tick only records the request.
    const r = await deps.clear({ executor, ...(taskId ? { taskId } : {}) });
    if (r.ok) writeClearStamp(deps.boardDir, executor, deps.now());
    return r.ok
      ? { status: 'rotate-requested', executor }
      : { status: 'failed', executor, reason: r.reason ?? 'the rotate request was not recorded' };
  } catch (err) {
    return {
      status: 'refused',
      executor,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

function isDone(boardDir: string, taskId: string): boolean {
  if (!TASK_ID_RE.test(taskId)) return false;
  if (existsSync(path.join(boardDir, 'done', `${taskId}.completed.json`))) return true;
  try {
    const v = JSON.parse(
      readFileSync(path.join(boardDir, 'done', `${taskId}.verdict.json`), 'utf-8'),
    ) as DispatchVerdict;
    return v.outcome === 'success';
  } catch {
    return false;
  }
}

function isFailed(boardDir: string, taskId: string): boolean {
  if (!TASK_ID_RE.test(taskId)) return false;
  return ['.verdict.json', '.diagnostic.json'].some((s) =>
    existsSync(path.join(boardDir, 'failed', `${taskId}${s}`)),
  );
}

function buildReports(
  deps: LoopDeps,
  state: LoopState,
  handledCount: number,
  closedUnmerged?: ClosedUnmergedReport,
): PlannerReport[] {
  const reports: PlannerReport[] = [];
  for (const [file, brief] of Object.entries(state.ingested)) {
    if (brief.summarised || brief.tasks.length === 0) continue;
    const done = brief.tasks.filter((t) => isDone(deps.boardDir, t));
    const failed = brief.tasks.filter((t) => !done.includes(t) && isFailed(deps.boardDir, t));
    if (done.length + failed.length < brief.tasks.length) continue;
    brief.summarised = true;
    reports.push({
      needsAction: true,
      kind: 'brief-complete',
      text:
        `Brief ${file} is finished: ${done.length} of ${brief.tasks.length} tasks done` +
        (failed.length > 0 ? `, ${failed.length} failed (${failed.join(', ')})` : ''),
    });
  }
  const every = deps.reportEveryMs ?? DEFAULT_REPORT_EVERY_MS;
  const last = state.lastReportAt ? Date.parse(state.lastReportAt) : Number.NaN;
  const nowMs = deps.now().getTime();
  if (Number.isNaN(last) || nowMs - last >= every) {
    const c = peekQueue(deps.boardDir);
    const suppressed = takeSuppressedNote(deps.boardDir);
    const prs = [summariseLanding(deps.boardDir), suppressed].filter(Boolean).join('; ');
    if (c.queued + c.inflight + c.done + c.failed > 0 || prs !== '') {
      reports.push({
        needsAction: false,
        kind: 'progress',
        text:
          `Progress: ${c.queued} queued, ${c.inflight} inflight, ${c.done} done, ${c.failed} failed` +
          (handledCount > 0 ? `; ${handledCount} new verdict(s) this wake-up` : '') +
          (prs === '' ? '' : `; PRs: ${prs}`) +
          (closedUnmerged ? `; closedUnmerged: ${closedUnmerged.total}` : ''),
      });
      state.lastReportAt = deps.now().toISOString();
    }
  }
  return reports;
}

/**
 * Reap stalled claims. The failure record is marked handled first, so the
 * verdict watch never clears the holder a second time.
 */
async function checkStalls(
  deps: LoopDeps,
  state: LoopState,
  held: Hold | null,
): Promise<StalledReport[]> {
  const stall = deps.stall;
  if (!stall || held) return [];
  const standardClear: StallDeps['clear'] = deps.operational.has('clear-executor-context')
    ? async (o) => {
        const r = await clearOnce(deps, state, {
          taskId: o.taskId,
          workerId: o.executor,
        } as DispatchVerdict);
        return { status: r.status, ...(r.reason ? { reason: r.reason } : {}) };
      }
    : undefined;
  // A crashed ephemeral executor is downed, not cleared (RFC-0059); the others keep the clear.
  const stallClear: StallDeps['clear'] = deps.ephemeral
    ? async (o) => {
        if (isEphemeralWorker(deps.boardDir, o.executor)) {
          const r = await deps.ephemeral!.down(o.executor);
          return { status: r.ok ? 'downed' : 'failed', ...(r.reason ? { reason: r.reason } : {}) };
        }
        return standardClear ? standardClear(o) : { status: 'not-permitted' };
      }
    : standardClear;
  try {
    return await reapStalledClaims(
      {
        ...stall,
        boardDir: deps.boardDir,
        now: deps.now,
        clear: stallClear,
      },
      (v) => {
        state.handled.push(`failed:${v.taskId}:${v.completedAt}`);
        saveLoopState(deps.boardDir, state);
      },
    );
  } catch {
    return [];
  }
}

/**
 * RFC-0059 order: verdicts are recorded (by the caller), then every finished executor is
 * downed, every executor whose session is gone is downed (AISDLC-1487), orphaned sessions are
 * reaped, crashed claims are reaped by the stall path (which downs rather than clears them),
 * then a spawn per eligible claim up to the cap.
 *
 * AISDLC-1417: teardown (finished, orphaned, idle surplus) runs whatever the hold, budget-pacer
 * hold or quota skip; a hold or a quota skip gates the spawn step only, and a hold the
 * claim path (AISDLC-899).
 */
async function runEphemeralSteps(
  deps: LoopDeps,
  held: Hold | null,
  quotaSkip: TickResult['quotaSkip'],
  reap: () => Promise<StalledReport[]>,
  state: LoopState,
  seen: readonly DispatchVerdict[],
  beforeSpawn?: () => Promise<void>,
): Promise<{ stalled: StalledReport[]; report?: EphemeralReport }> {
  const eph = deps.ephemeral;
  const part = partOf(deps);
  if (!eph) return { stalled: await part('stalls', reap) };
  const report: EphemeralReport = { downed: [], spawned: [], spawnErrors: [] };
  try {
    await part('downFinished', () => downFinishedExecutors(deps.boardDir, eph, report, seen));
  } catch {
    /* an unreadable verdict or roster must not stop the dispatch loop */
  }
  try {
    await part('downGone', () => downGoneExecutors(deps.boardDir, eph, report));
  } catch {
    /* an unreadable roster or tmux server must not stop the dispatch loop */
  }
  try {
    part('reapOrphans', () => reapOrphanSessions(eph, report));
  } catch {
    /* an unreadable tmux server must not stop the dispatch loop */
  }
  const stalled = await part('stalls', reap);
  if (!quotaSkip && !held) {
    try {
      await beforeSpawn?.();
    } catch {
      /* a failed landing or reconcile pass must not stop the spawn step */
    }
    try {
      await part('spawn', () => spawnForEligibleClaims(deps.boardDir, eph, deps.now, report));
      for (const u of report.unclaimable ?? []) {
        console.error(`[hierarchy] not spawning an executor for ${u.taskId}: ${u.reason}`);
      }
    } catch {
      /* an unreadable queue must not stop the dispatch loop */
    }
  }
  // AISDLC-1083: the cap sat below the running executors for two ticks: down idle surplus only.
  try {
    await part('capSurplus', async () => {
      const over =
        dynamicExecutors(deps.boardDir).length > eph.cap(dynamicExecutors(deps.boardDir).length);
      if (!over) delete state.overCapTicks;
      else if ((state.overCapTicks = (state.overCapTicks ?? 0) + 1) >= 2) {
        await downIdleSurplus(deps.boardDir, eph, new Set(deps.idleExecutors?.() ?? []), report);
        delete state.overCapTicks;
      }
    });
  } catch {
    /* an unreadable roster must not stop the dispatch loop */
  }
  return { stalled, report };
}

/**
 * One loop-canary step: advance the run in flight, or start one when due. Never under a hold, and
 * never a start while no executor may start (AISDLC-1743).
 */
function stepLoopCanary(
  deps: LoopDeps,
  held: Hold | null,
): { reports: PlannerReport[]; escalations: { taskId: string; message: string }[] } {
  const out = {
    reports: [] as PlannerReport[],
    escalations: [] as { taskId: string; message: string }[],
  };
  const cfg = deps.loopCanary;
  if (!cfg) return out;
  try {
    const running = runningCanary(deps.boardDir);
    if (running) noteCanaryHold(deps.boardDir, running, deps.now(), held !== null);
    if (held) {
      if (running) endCanaryLimit(deps.boardDir, running, deps.now());
      return out;
    }
    const sayLimited = (by: Parameters<typeof noteCanaryLimited>[2], notStarted: boolean) => {
      const text = noteCanaryLimited(deps.boardDir, deps.now(), by, notStarted);
      if (text) out.reports.push({ needsAction: true, kind: 'progress', text });
    };
    if (running) {
      const r = advanceCanaryRun(
        deps.boardDir,
        running,
        deps.now(),
        cfg.deadlinesMs,
        cfg.executorCap,
      );
      if (r.limitedBy) sayLimited(r.limitedBy, false);
      if (r.finished === 'fail' && r.message) {
        out.escalations.push({ taskId: running.taskId, message: r.message });
      } else if (r.finished === 'pass') {
        out.reports.push({
          needsAction: false,
          kind: 'progress',
          text: `hierarchy loop canary passed (${running.runId})`,
        });
      }
    } else if (canaryDue(deps.boardDir, deps.now(), cfg.intervalMs)) {
      const slots = cfg.executorCap && executorSlots(deps.boardDir, cfg.executorCap);
      if (slots?.limited) {
        sayLimited(slots.by, true);
        return out;
      }
      const run = startCanaryRun({
        boardDir: deps.boardDir,
        workDir: cfg.workDir,
        baseSha: cfg.baseSha(),
        dispatchedBy: deps.workerId,
        now: deps.now,
      });
      out.reports.push({
        needsAction: false,
        kind: 'progress',
        text: `hierarchy loop canary started (${run.runId})`,
      });
    }
  } catch (err) {
    out.reports.push({
      needsAction: true,
      kind: 'progress',
      text: `hierarchy loop canary error: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
  return out;
}

/** GitHub reads happen at most this often unless a webhook wake is newer (AISDLC-960). */
export const GITHUB_READ_INTERVAL_MS = 5 * 60 * 1000;

/** True when the last GitHub read is under the interval old and no webhook wake followed it. */
function githubReadFresh(deps: LoopDeps, state: LoopState): boolean {
  const last = state.lastGithubReadAt ? Date.parse(state.lastGithubReadAt) : Number.NaN;
  if (!Number.isFinite(last)) return false;
  if (deps.now().getTime() - last >= GITHUB_READ_INTERVAL_MS) return false;
  try {
    return statSync(path.join(deps.boardDir, '.reconcile-wake')).mtimeMs <= last;
  } catch {
    return true;
  }
}

/** Consecutive ticks a rule must hold before the tick restarts the session. */
export const RESTART_AFTER_TICKS = 2;

/**
 * AISDLC-1465: record when each session was first seen over its threshold (`status` alerts when no
 * rotation follows within one tick interval), and drop a rotate request a logged rotation answered
 * (the verdict-time request is never dropped by the over-context path). Never throws.
 */
function trackRotations(deps: LoopDeps, state: LoopState): void {
  try {
    const sessions = deps.sessions?.();
    if (sessions) {
      const prev = state.overSince ?? {};
      const next: Record<string, string> = {};
      for (const s of sessions) {
        if (s.overThreshold && s.role !== 'operator-dispatch') {
          next[s.name] = prev[s.name] ?? deps.now().toISOString();
        }
      }
      if (Object.keys(next).length > 0) state.overSince = next;
      else delete state.overSince;
    }
    const rotations = readLastRotations(deps.boardDir);
    for (const [name, at] of Object.entries(readRotateRequests(deps.boardDir))) {
      const last = rotations.get(name);
      if (last && Date.parse(last.at) >= Date.parse(at)) clearRotateRequest(deps.boardDir, name);
    }
  } catch {
    /* a rotation bookkeeping failure only mis-reports status */
  }
}

/** Ticks a rotate request may stay unanswered before an over-context session is escalated (AISDLC-1150). */
export const ROTATE_GRACE_TICKS = 6;

/**
 * Deterministic restarts (AISDLC-1110): consume restart-request files, then restart a
 * session that has met a rule for {@link RESTART_AFTER_TICKS} consecutive ticks. The
 * dispatch session itself is never restarted here. Held, nothing runs.
 */
async function runRestarts(
  deps: LoopDeps,
  state: LoopState,
  held: Hold | null,
): Promise<RestartReport[]> {
  const restart = deps.restartSession;
  if (!restart || held) return [];
  const out: RestartReport[] = [];
  const attempt = async (session: string, cause: RestartReport['cause']): Promise<void> => {
    try {
      const r = await restart(session);
      out.push({
        session,
        cause,
        status: r.ok ? 'restarted' : 'failed',
        ...(r.reason ? { reason: r.reason } : {}),
      });
    } catch (err) {
      out.push({
        session,
        cause,
        status: 'failed',
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  };
  const done = new Set<string>();
  try {
    for (const req of takeRestartRequests(deps.boardDir)) {
      if (req.session === deps.workerId) {
        out.push({
          session: req.session,
          cause: 'request',
          status: 'failed',
          reason: 'the dispatch session cannot restart itself',
        });
        continue;
      }
      done.add(req.session);
      await attempt(req.session, 'request');
    }
  } catch {
    /* an unreadable request directory must not stop the dispatch loop */
  }
  if (!deps.sessions) return out;
  let sessions: SessionHealth[];
  try {
    sessions = deps.sessions();
  } catch {
    return out;
  }
  const queued = peekQueue(deps.boardDir).queued;
  const prev = state.restartStreak ?? {};
  const asked = state.rotateAsked ?? {};
  const nextAsked: Record<string, number> = {};
  const next: Record<string, number> = {};
  const askRotate = deps.requestRotate;
  const escalated = new Set(state.rotateEscalated ?? []);
  const proven = new Set(state.rotateProven ?? []);
  for (const s of sessions) {
    if (s.name === deps.workerId || s.role === 'operator-dispatch' || done.has(s.name)) continue;
    let cause: RestartReport['cause'] | undefined;
    if (s.overThreshold) cause = 'over-context';
    else if (s.role === 'executor' && !s.inflightTask) {
      if (s.state === 'unknown' && !s.tmuxTimedOut) cause = 'unknown-no-task';
      else if (s.state === 'idle' && queued > 0) cause = 'idle-with-queue';
    }
    if (!cause) continue;
    const streak = (prev[s.name] ?? 0) + 1;
    if (streak < RESTART_AFTER_TICKS) {
      next[s.name] = streak;
      continue;
    }
    // Over-context: the module's rotation is the only one (AISDLC-1465). Dispatch asks once; a lapsed
    // grace is escalated once and never restarted, so nothing types into the pane. A grace that ends
    // with a written handoff files nothing and starts one more (AISDLC-1793).
    if (cause === 'over-context') {
      next[s.name] = streak;
      if (!askRotate || (s.role !== 'planner' && s.role !== 'executor')) continue;
      const age = asked[s.name];
      if (age === undefined) {
        try {
          const r = await askRotate(s.name);
          out.push({
            session: s.name,
            cause,
            status: r.ok ? 'requested-rotate' : 'failed',
            ...(r.reason ? { reason: r.reason } : {}),
          });
        } catch (err) {
          out.push({
            session: s.name,
            cause,
            status: 'failed',
            reason: err instanceof Error ? err.message : String(err),
          });
        }
        nextAsked[s.name] = 0;
        continue;
      }
      nextAsked[s.name] = age + 1;
      if (
        age + 1 >= ROTATE_GRACE_TICKS &&
        s.state !== 'busy' &&
        !escalated.has(s.name) &&
        !waitsOnReviewers(s, deps.now())
      ) {
        escalated.add(s.name);
        let reason = 'grace lapsed with no module rotation; not restarted';
        try {
          if (deps.escalateRotation) {
            const id = await deps.escalateRotation(s.name, proven.has(s.name));
            if (id === undefined) {
              escalated.delete(s.name);
              proven.add(s.name);
              nextAsked[s.name] = 0;
              continue;
            }
            reason += `; escalated ${id}`;
          }
        } catch (err) {
          reason += `; escalation failed: ${err instanceof Error ? err.message : String(err)}`;
        }
        out.push({ session: s.name, cause, status: 'escalated', reason });
      }
      continue;
    }
    await attempt(s.name, cause);
  }
  for (const name of Object.keys(asked)) {
    if (nextAsked[name] !== undefined) continue;
    try {
      clearRotateRequest(deps.boardDir, name);
    } catch {
      /* a stale marker only mis-reports status */
    }
  }
  state.rotateAsked = nextAsked;
  const stillEscalated = [...escalated].filter((n) => nextAsked[n] !== undefined);
  if (stillEscalated.length > 0) state.rotateEscalated = stillEscalated;
  else delete state.rotateEscalated;
  const stillProven = [...proven].filter((n) => nextAsked[n] !== undefined);
  if (stillProven.length > 0) state.rotateProven = stillProven;
  else delete state.rotateProven;
  state.restartStreak = next;
  return out;
}

/** Collect the steps of a tick in the order they ran, each with its start time. */
class StepLog {
  readonly steps: { name: string; startedAt: string }[] = [];
  constructor(private readonly now: () => Date) {}
  start(name: string): void {
    this.steps.push({ name, startedAt: this.now().toISOString() });
  }
}

/** The tick's part timer; a caller without one runs the part untimed. */
function partOf(deps: Pick<LoopDeps, 'part'>): TickTimer['part'] {
  return deps.part ?? ((_name, fn) => fn());
}

/** Run one wake-up of the dispatch loop. */
export async function runDispatchTick(deps: LoopDeps): Promise<TickResult> {
  const startedAt = deps.now().toISOString();
  const log = new StepLog(deps.now);
  const part = partOf(deps);
  const state = part('loopState', () => readLoopState(deps.boardDir));
  log.start('ingest');
  const { skipped, ...ingestRest } = part('ingest', () => ingestBriefs(deps, state));
  const ingest = { ...ingestRest, ...(skipped.length > 0 ? { skipped } : {}) };
  // AISDLC-1023: a canary event sets or lifts the hold before this tick reads it.
  let canary: CanaryReport | undefined;
  if (deps.fileHotfix) {
    try {
      const fileHotfix = deps.fileHotfix;
      const r = part('canaryEvents', () =>
        processCanaryEvents({ boardDir: deps.boardDir, now: deps.now, fileHotfix }),
      );
      if (r.held || r.lifted || r.filed || r.errors.length > 0) canary = r;
    } catch {
      /* an unreadable event must not stop the dispatch loop */
    }
  }
  // AISDLC-1072: the budget pacer sets or lifts a `budget` hold before this tick reads it.
  let pacer: Awaited<ReturnType<typeof runBudgetPacer>> | undefined;
  if (deps.usage) {
    try {
      const usage = deps.usage;
      pacer = await part('budgetPacer', () => runBudgetPacer(deps.boardDir, usage));
    } catch {
      /* an unreadable usage sample must not stop the dispatch loop */
    }
  }
  const held = part('hold', () => readHold(deps.boardDir));
  const holdLifted = state.wasHeld === true && !held;
  if (held) state.wasHeld = true;
  else delete state.wasHeld;
  let quotaSkip: TickResult['quotaSkip'];
  try {
    const remaining = part('quota', () => lowestRemaining(deps.quota?.()));
    const floor = deps.quotaFloor ?? DEFAULT_QUOTA_FLOOR;
    if (remaining !== undefined && remaining < floor) quotaSkip = { remaining, floor };
  } catch {
    /* an unreadable quota must not stop the dispatch loop */
  }
  let schedulerHook: Awaited<ReturnType<typeof runSchedulerHook>>;
  if (deps.schedulerHook) {
    try {
      const hook = deps.schedulerHook;
      schedulerHook = await part('schedulerHook', () =>
        runSchedulerHook({
          boardDir: deps.boardDir,
          workerId: deps.workerId,
          now: deps.now,
          enqueue: deps.enqueue,
          ...hook,
        }),
      );
    } catch {
      /* the hook records its own failures; nothing may stop the dispatch loop */
    }
  }
  let parentUpkeep: ParentUpkeepResult | undefined;
  if (deps.parentUpkeep) {
    try {
      parentUpkeep = quotaSkip ? undefined : await deps.parentUpkeep();
    } catch (err) {
      parentUpkeep = {
        ok: false,
        swept: 0,
        reason: `parent upkeep threw: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  try {
    part('usageIngest', () => deps.usageIngest?.());
  } catch {
    /* ledger ingest is best effort and must never stop the dispatch loop */
  }
  try {
    part('boardBackup', () => deps.boardBackup?.());
  } catch {
    /* a failed backup must never stop the dispatch loop */
  }
  try {
    part('capabilityLiveness', () => deps.capabilityLiveness?.());
  } catch {
    /* capability liveness is reporting only and must never stop the dispatch loop */
  }
  try {
    part('operatorDigest', () => deps.operatorDigest?.());
  } catch {
    /* a failed digest delivery is retried next tick and must never stop the dispatch loop */
  }
  if (deps.completedOnMain) {
    try {
      const completedOnMain = deps.completedOnMain;
      part('retireFailedLanded', () =>
        retireFailedLanded(deps.boardDir, { completedOnMain, now: deps.now }),
      );
    } catch {
      /* retiring stale failed verdicts must never stop the dispatch loop */
    }
  }
  try {
    part('retireLandedQueued', () => retireLandedQueued(deps.boardDir));
  } catch {
    /* a stale queued manifest is never claimed; retiring it must never stop the dispatch loop */
  }
  const githubFresh = part('githubFresh', () => githubReadFresh(deps, state));
  const readGithub = !quotaSkip && !githubFresh;
  // AISDLC-1751: before any spawn, so a task main has released is claimed this tick.
  let redMain: RedMainTickReport | undefined;
  if (deps.redMain) {
    try {
      redMain = part('redMain', deps.redMain);
    } catch {
      /* a failed re-entry is retried next tick and must not stop the dispatch loop */
    }
  }
  log.start('verdicts');
  // `seen` holds the raw verdict files: they feed teardown only and never reach the tick result.
  const { seen, ...watch } = await part('verdicts', () => watchVerdicts(deps, state, held));
  // AISDLC-1189: landing, then the in-tick reconcile, run before any spawn.
  let landed: LandReport | undefined;
  let landDone = false;
  const landAndRepair = async (): Promise<void> => {
    if (landDone) return;
    landDone = true;
    const { landJob } = deps;
    const lands = deps.landEligible ?? landJob;
    if (readGithub && lands && !deps.operational.has('land-eligible-prs')) {
      // AISDLC-1351: the pass is skipped for lack of a grant; say so once instead of silently.
      noteMissingLandGrant(deps.boardDir);
    }
    if (landJob) {
      // A finished pass is read on every tick; a new one starts only with a GitHub read.
      landed = part('landJob', () => landJob(readGithub));
      return;
    }
    if (!readGithub) return;
    if (deps.landEligible && deps.operational.has('land-eligible-prs')) {
      try {
        landed = await deps.landEligible();
      } catch (err) {
        landed = {
          landed: [],
          refused: [],
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
    if (deps.reconcileNow) {
      const run = deps.reconcileNow;
      await part('reconcileLock', () => withReconcileLock(deps.boardDir, deps.now(), run));
    }
  };
  const ephemeral = await runEphemeralSteps(
    deps,
    held,
    quotaSkip,
    async () => {
      const stalled = await checkStalls(deps, state, held);
      return stalled;
    },
    state,
    seen,
    landAndRepair,
  );
  await landAndRepair();
  const stalled = ephemeral.stalled;
  const restarts = await part('restarts', () => runRestarts(deps, state, held));
  part('rotations', () => trackRotations(deps, state));
  try {
    part('rotationAlarms', () => deps.closeRotationAlarms?.());
  } catch {
    /* an unreadable roster or catalog is retried next tick */
  }
  state.drainStartedAt ??= deps.now().toISOString();
  let closedUnmerged: ClosedUnmergedReport | undefined;
  let lastListed: ListedClosedPr[] | undefined;
  try {
    const since = new Date(state.drainStartedAt);
    part('closedUnmerged', () => {
      const all = readGithub ? deps.listAllPrs?.() : undefined;
      lastListed = all;
      if (all) closedUnmerged = classifyClosedUnmerged(all, since);
    });
  } catch {
    /* an unreadable PR list must not stop the dispatch loop */
  }
  let flow: FlowReport | undefined;
  if (readGithub) {
    try {
      // AISDLC-1531: flow KPIs from the cached snapshot and the list above; no extra gh read.
      flow = part('flowKpis', () =>
        refreshFlowKpis(deps.boardDir, lastListed as FlowPr[] | undefined, deps.now()),
      );
    } catch {
      /* KPI refresh must not stop the dispatch loop */
    }
  }
  log.start('reports');
  for (const d of ephemeral.report?.downed ?? []) {
    if (d.ok) writeClearStamp(deps.boardDir, d.name, deps.now());
  }
  part('missedStamps', () => stampMissedTeardowns(deps, state, seen));
  const canaryRun = part('loopCanary', () => stepLoopCanary(deps, held));
  watch.escalations.push(...canaryRun.escalations);
  const reports = [
    ...part('buildReports', () => buildReports(deps, state, watch.verdicts.length, closedUnmerged)),
    ...canaryRun.reports,
  ];
  // AISDLC-1543: a teardown that fails on two consecutive ticks tells the planner once.
  for (const f of ephemeral.report?.downFailures ?? []) {
    if (f.notice) {
      reports.push({
        needsAction: true,
        kind: 'progress',
        text: `teardown of ${f.name} (${f.taskId}) failed ${f.count} ticks in a row: ${f.reason}`,
      });
    }
  }
  const kpiWakes: KpiWake[] = [];
  // AISDLC-1532: only with the PR list in hand; without it the ratio would read as zero.
  if (deps.kpiEpisodes && flow && lastListed) {
    try {
      const kpi = deps.kpiEpisodes;
      const report = flow;
      const episodes = part('kpiEpisodes', () =>
        runKpiEpisodeTick({
          ...kpi,
          deliverWakes: deps.tickedBy !== 'scheduler',
          boardDir: deps.boardDir,
          now: deps.now,
          report,
          listed: lastListed as FlowPr[],
        }),
      );
      for (const text of formatKpiEpisodes(episodes)) {
        const needsAction: boolean = kpiLineNeedsAction(text);
        reports.push({ kind: 'progress', needsAction, text });
      }
      // AISDLC-1594: per-PR alarms (late PR, push before verdict, duplicate gate run).
      try {
        const alarms = await part('prAlarms', () =>
          runPrAlarmTick({
            boardDir: deps.boardDir,
            workDir: kpi.workDir,
            runner: kpi.runner,
            env: kpi.env,
            now: deps.now,
            listed: lastListed as FlowPr[],
          }),
        );
        for (const text of formatPrAlarms(alarms)) {
          const needsAction: boolean = kpiLineNeedsAction(text);
          reports.push({ kind: 'progress', needsAction, text });
        }
      } catch {
        /* an alarm failure must not stop the dispatch loop */
      }
      kpiWakes.push(...episodes.wakes);
      const toPlanner = deps.kpiPlannerNotify;
      if (toPlanner) {
        for (const n of episodes.plannerNotices) {
          try {
            part('plannerNotices', () => toPlanner(n.text));
          } catch {
            reports.push({
              needsAction: true,
              kind: 'progress',
              text: `kpi: planner notice ${n.key} not delivered`,
            });
          }
        }
        const sent = part('plannerRequests', () =>
          deliverPlannerRequests({ workDir: kpi.workDir, notify: toPlanner }),
        );
        for (const l of sent.delivered) {
          reports.push({
            needsAction: false,
            kind: 'progress',
            text: `kpi: request ${l} delivered to the planner`,
          });
        }
      }
      for (const n of episodes.notices) {
        let sent = false;
        try {
          sent = (await part('kpiNotify', () => deps.kpiNotify?.(n))) ?? false;
        } catch {
          /* a failed send is reported below */
        }
        if (!sent) {
          reports.push({
            needsAction: true,
            kind: 'progress',
            text: `kpi: notice ${n.key} reached no channel`,
          });
        }
      }
    } catch {
      /* an episode failure must not stop the dispatch loop */
    }
  }
  if (canary?.held) {
    reports.push({
      needsAction: true,
      kind: 'progress',
      text: `${canary.held}: board held${canary.filed ? `, hotfix ${canary.filed.task} filed` : ''}`,
    });
  }
  if (canary?.lifted) {
    reports.push({
      needsAction: false,
      kind: 'progress',
      text: `pipeline canary green: lifted "${canary.lifted}"`,
    });
  }
  for (const e of canary?.errors ?? [])
    reports.push({ needsAction: true, kind: 'progress', text: e });
  if (pacer?.set)
    reports.push({
      needsAction: false,
      kind: 'progress',
      text: `budget pacer: board held (${pacer.set})`,
    });
  if (pacer?.lifted)
    reports.push({
      needsAction: false,
      kind: 'progress',
      text: `budget pacer: lifted "${pacer.lifted}"`,
    });
  if (quotaSkip) {
    reports.push({
      needsAction: true,
      kind: 'progress',
      text: `skipped GitHub reads: remaining quota ${quotaSkip.remaining} is below the floor ${quotaSkip.floor}`,
    });
  }
  if (schedulerHook?.status === 'failed') {
    reports.push({
      needsAction: true,
      kind: 'progress',
      text: `scheduler hook failed: ${schedulerHook.reason}`,
    });
  }
  // AISDLC-1710: report once while unchanged. A tick without an upkeep result changes nothing.
  if (parentUpkeep) {
    let text: string | undefined;
    if (!parentUpkeep.ok) text = `parent upkeep refused: ${parentUpkeep.reason}`;
    else if (parentUpkeep.notice) text = `parent upkeep notice: ${parentUpkeep.notice}`;
    if (text && text !== state.lastUpkeepReport)
      reports.push({ needsAction: true, kind: 'progress', text });
    if (text) state.lastUpkeepReport = text;
    else delete state.lastUpkeepReport;
  }
  for (const id of redMain?.reentered ?? []) {
    reports.push({
      needsAction: false,
      kind: 'progress',
      text: `${id}: main passes again; re-entered to rebase`,
    });
  }
  for (const s of stalled)
    reports.push({ needsAction: true, kind: 'progress', text: formatStall(s) });
  for (const r of restarts) {
    reports.push({
      needsAction: true,
      kind: 'progress',
      text: `restart ${r.session} (${r.cause}): ${r.status}${r.reason ? `: ${r.reason}` : ''}`,
    });
  }
  if (deps.idleExecutors) {
    try {
      const idleExecutors = deps.idleExecutors;
      const ds = part('drainStall', () =>
        checkDrainStall({
          boardDir: deps.boardDir,
          now: deps.now,
          held,
          idleExecutors,
          spawnErrors: ephemeral.report?.spawnErrors.length ?? 0,
          liveExecutors: dynamicExecutors(deps.boardDir).length,
        }),
      );
      if (ds.opened) {
        reports.push({
          needsAction: true,
          kind: 'drain-stall',
          text: formatDrainStall(ds.opened, resolveStallAfterMinutes(deps.boardDir)),
        });
      }
      if (ds.closed) {
        reports.push({
          needsAction: false,
          kind: 'progress',
          text: `drain-stall closed: the drain moved again (was stalled at ${ds.closed.stage})`,
        });
      }
    } catch {
      /* a detector failure must not stop the dispatch loop */
    }
  }
  if (deps.watchdogExpected) {
    try {
      const expected = deps.watchdogExpected;
      const line = part('watchdogLine', () =>
        watchdogStaleLine(deps.boardDir, deps.now(), expected()),
      );
      if (line) reports.push({ needsAction: true, kind: 'progress', text: line });
    } catch {
      /* a watchdog read must not stop the dispatch loop */
    }
  }
  if (deps.webhookHealth) {
    try {
      const health = deps.webhookHealth;
      const wh = part('webhookHealth', () =>
        runWebhookHealthTick({ boardDir: deps.boardDir, now: deps.now, ...health }),
      );
      if (wh.report) reports.push({ kind: 'webhook-health', ...wh.report });
    } catch {
      /* a health check failure must not stop the dispatch loop */
    }
  }
  try {
    const minutes = resolveStuckAfterMinutes(deps.boardDir);
    const stuck = part('stuckPrs', () =>
      checkStuckPrs({
        boardDir: deps.boardDir,
        now: deps.now,
        minutes,
        ...(deps.stuckPr?.fileDecision ? { fileDecision: deps.stuckPr.fileDecision } : {}),
        ...(deps.stuckPr?.notify ? { notify: deps.stuckPr.notify } : {}),
      }),
    );
    for (const r of stuck.opened) {
      reports.push({ needsAction: true, kind: 'drain-stall', text: formatStuckPr(r, minutes) });
    }
    for (const r of stuck.closed) {
      reports.push({
        needsAction: false,
        kind: 'progress',
        text: `stuck-pr closed: #${r.pr} (${r.taskId}) is delivered, landed or re-queued`,
      });
    }
  } catch {
    /* a detector failure must not stop the dispatch loop */
  }
  let humanAttention: HumanAttentionRow[] = [];
  try {
    humanAttention = part('humanAttention', () =>
      !readGithub ? [] : classifyHumanAttention(deps.listPrs?.() ?? [], deps.now()),
    );
  } catch {
    /* an unreadable PR list must not stop the dispatch loop */
  }
  for (const r of humanAttention) {
    reports.push({ needsAction: true, kind: 'progress', text: formatHumanAttentionRow(r) });
    if (r.stalled)
      reports.push({ needsAction: true, kind: 'progress', text: formatHumanAttentionStall(r) });
  }
  if (readGithub && (deps.listPrs || deps.markReady || deps.landEligible || deps.landJob)) {
    state.lastGithubReadAt = deps.now().toISOString();
  }
  state.lastSpawnErrors = ephemeral.report?.spawnErrors ?? [];
  state.lastTickAt = deps.now().toISOString();
  state.lastTickBy = deps.tickedBy ?? 'host';
  part('saveState', () => saveLoopState(deps.boardDir, state));
  try {
    part('pruneEvents', () =>
      pruneEvents(deps.boardDir, readGithub ? deps.openPrNumbers?.() : undefined),
    );
  } catch {
    /* pruning must not stop the dispatch loop */
  }
  if (readGithub) log.start('github');
  const markReady =
    readGithub && deps.markReady && deps.operational.has('mark-ready-after-codeql')
      ? deps.markReady()
      : undefined;
  let promotions: PromotedDecision[] = [];
  if (deps.promoteExpired) {
    log.start('promotions');
    try {
      const promote = deps.promoteExpired;
      promotions = part('promotions', promote);
    } catch {
      /* an unreadable decision log must not stop the dispatch loop */
    }
  }
  const eph = ephemeral.report;
  const ephemeralActive =
    eph !== undefined &&
    (eph.downed.length > 0 ||
      eph.spawned.length > 0 ||
      eph.spawnErrors.length > 0 ||
      (eph.unclaimable?.length ?? 0) > 0 ||
      (eph.orphansReaped?.length ?? 0) > 0);
  const wake = part('nextWake', () =>
    computeNextWake(deps.boardDir, { ...ingest, ...watch, reports, stalled }, markReady),
  );
  if (ephemeralActive) {
    wake.nextWakeSec = Math.min(wake.nextWakeSec, WAKE_PENDING_SEC);
    wake.wakeReason = 'pending';
  }
  const blockers = part('blockers', () => computeBlockers(deps.boardDir, held, watch.escalations));

  const tickMarker: DispatchTickMarker = {
    tickId: `${deps.workerId}@${startedAt}`,
    startedAt,
    endedAt: deps.now().toISOString(),
    steps: log.steps,
    nextWakeSec: wake.nextWakeSec,
  };
  try {
    part('recordTick', () => deps.recordTick?.(tickMarker));
  } catch {
    /* a marker is observability; losing one must not stop the loop */
  }
  let heldAnnounced: string[] = [];
  try {
    if (deps.heldTriage) {
      const triage = deps.heldTriage;
      heldAnnounced = part('heldTriage', () =>
        triageHeld(deps.boardDir, triage.repoDir, deps.now(), triage.notify),
      );
    }
  } catch {
    /* triage is advisory; it must not stop the dispatch loop */
  }
  let turnBudget: TurnBudgetReview | undefined;
  try {
    turnBudget = await part('turnBudget', () => deps.reviewTurnBudget?.());
  } catch {
    /* an unreadable ledger must not stop the dispatch loop */
  }
  return {
    blockers,
    ...(closedUnmerged ? { closedUnmerged: closedUnmerged.total } : {}),
    ...(held ? { held } : {}),
    ...(heldAnnounced.length > 0 ? { heldAnnounced } : {}),
    ...(holdLifted ? { holdLifted } : {}),
    ...ingest,
    ...watch,
    reports,
    ...(quotaSkip ? { quotaSkip } : {}),
    ...(parentUpkeep ? { parentUpkeep } : {}),
    ...(canary ? { canary } : {}),
    ...(stalled.length > 0 ? { stalled } : {}),
    ...(restarts.length > 0 ? { restarts } : {}),
    ...(ephemeralActive ? { ephemeral: eph } : {}),
    ...(humanAttention.length > 0 ? { humanAttention } : {}),
    ...wake,
    tickMarker,
    ...(markReady ? { markReady } : {}),
    ...(landed ? { landed } : {}),
    ...(promotions.length > 0 ? { promotions } : {}),
    ...(turnBudget ? { turnBudget } : {}),
    ...(kpiWakes.length > 0 ? { kpiWakes } : {}),
  };
}
