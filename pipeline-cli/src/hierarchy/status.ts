/**
 * `cli-hierarchy status`: the roster joined with the harness session registry
 * and the board's inflight view.
 */

import { resolveArtifactsDir, resolveProjectRoot } from '../routing/artifacts-dir.js';
import {
  formatJudgmentLiveness,
  judgmentLiveness,
  type JudgmentLiveness,
} from './judgment-liveness.js';
import {
  collectVerdicts,
  listBoard,
  memoGraphSource,
  peekQueue,
  withoutBoardWrites,
} from '../dispatch/board.js';
import { readHold, type Hold } from './hold.js';
import { formatSchedulerHook } from './scheduler-hook.js';
import { listHeld } from './held-triage.js';
import { routedWorktrees } from './worktree-triage.js';
import { formatWaiting, scanUnbriefed, type UnbriefedScan } from './auto-brief.js';
import type { QueueCounts } from '../dispatch/types.js';
import { readDownFailures } from './down-failures.js';
import { listInflight } from './inflight.js';
import { syncPermissionBlocked } from './permission-blocked.js';
import { healStaleExecutorPane } from './pane-heal.js';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SWEEP_STATUS_FILE, type SweepStatusRecord } from '../steps/00-sweep.js';
import { loadPrLifecycleConfig, withPrLifecycleMemo } from './pr-lifecycle-config.js';
import { AGING_WINDOW_MS, listLanding, readDocsSitePin, recordLastActionAt } from './reconcile.js';
import { formatPrTable } from './pr-rows.js';
import { paneNodeVersion, readNvmrc, versionMatches } from './node-pin.js';
import { hasLaunchEnv } from './up.js';
import { kpiStatusLines } from '../kpi/status-lines.js';
import { isDecisionCatalogEnabled } from '../decisions/index.js';
import { loadOperationalPolicy, mergeOffLines } from './operational.js';
import {
  callsPerSession,
  ghCallsPath,
  ledgerQuota,
  pruneGhCalls,
  readGhCallsSince,
  type GhCall,
  type Quota,
} from './gh-calls.js';
import {
  checkoutHooksBuild,
  formatHooksBuild,
  formatModuleHealth,
  readModuleHealth,
  defaultStoreDirs,
  readModuleMeasure,
  readModuleRotatePending,
  type ModuleHealth,
} from './module-health.js';
import { readSessionRegistry, reconcileStartingEntries } from './registry.js';
import { defaultProjectForBoard, readRosterChecked, writeRoster } from './roster.js';
import {
  formatSchedulerStatus,
  schedulerStatus,
  type SchedulerStatus,
} from './reconcile-scheduler.js';
import { readLoopState, WAKE_ACTIVE_SEC } from './dispatch-loop.js';
import { formatLastTick, lastTickInfo } from './host-liveness.js';
import {
  formatWebhookForeign,
  formatWebhookStatus,
  webhookHealth,
  webhookStatus,
  type WebhookHealth,
  type WebhookStatus,
} from './webhook.js';
import { resolveWebhookSecret } from './webhook-secret.js';
import {
  paneInfo,
  paneShowsPermissionDialog,
  paneStartCommand,
  paneTail,
  readWindows,
  sessionAttached,
} from './tmux.js';
import { contextWarning, formatContext, sessionContextTokens } from './context-size.js';
import {
  listStuckPrs,
  readOpenDrainStall,
  resolveStuckAfterMinutes,
  type DrainStallRecord,
  type StuckPrRow,
} from './drain-stall.js';
import { plannerFallbackLine } from './model-fallback.js';
import { budgetStatus, formatBudget, type BudgetStatus } from './budget.js';
import { dynamicExecutors, finishedAt } from './ephemeral-tick.js';
import { executorCap, formatExecutorCap, type ExecutorCap } from './executor-cap.js';
import { readRotateRequests } from './rotate-request.js';
import { SESSION_SOCKET_DIR } from './send-resolve.js';
import {
  deliveryState,
  formatDelivery,
  readLastRotations,
  type DeliveryState,
} from './delivery.js';
import { resolveThresholds } from './thresholds.js';
import type { HierarchyDeps, HierarchyRole, RosterEntry } from './types.js';

/** A rostered dynamic executor whose verdict is older than this is flagged `finished, not stopped` (AISDLC-1417). */
export const FINISHED_NOT_STOPPED_MS = 10 * 60 * 1000;

/**
 * How much of the call log `status` reads: the counts cover one hour, and a quota reading older
 * than an hour is never live, so two hours of margin give the values of the whole log.
 */
const GH_CALLS_WINDOW_MS = 3 * 3_600_000;
/** An expired line stays in the call log at most this long before `status` rewrites it. */
const GH_CALLS_PRUNE_SLACK_MS = 3_600_000;

/** The calls `status` counts; a caller that starts its own `gh` read takes them first. */
export function recentGhCalls(deps: HierarchyDeps): GhCall[] {
  return readGhCallsSince(ghCallsPath(deps.boardDir), deps.now().getTime() - GH_CALLS_WINDOW_MS);
}

/** Live state of one roster entry. */
export type LiveState = 'busy' | 'idle' | 'starting' | 'gone' | 'unknown';

/** One row of the status table. */
export interface StatusRow {
  entry: RosterEntry;
  state: LiveState;
  /** AISDLC-1838.1: tmux did not answer for this session, so `state` is `unknown` and not `gone`. */
  tmuxTimedOut?: true;
  /** AISDLC-1549: the executor's pane shows a permission dialog; no human answers it, so it waits for good. */
  permissionPrompt?: true;
  /** True when a tmux client is attached to the entry's session. */
  attached: boolean;
  /** Task the session holds in `inflight/`, when its heartbeat names it. */
  inflightTask?: string;
  /**
   * AISDLC-1417: a dynamic executor still rostered more than {@link FINISHED_NOT_STOPPED_MS}
   * after its task's verdict: the teardown missed it. Shown instead of the live state.
   */
  finishedNotStopped?: true;
  /** AISDLC-1543: the last teardown of this executor failed this many ticks in a row, with this error. */
  downFailure?: { count: number; reason: string };
  /** Pipeline phase of that task (AISDLC-1226). */
  phase?: string;
  /** The PR this executor is landing and its state, e.g. `#12 ci-pending` (AISDLC-816). */
  landing?: string;
  /**
   * Whether the running session was launched with the env the lease-push hook binds it by.
   * Absent when the window is gone or tmux cannot report its start command.
   */
  launchEnv?: 'ok' | 'missing';
  /** Node version the pane's processes run; absent when it cannot be read. */
  nodeVersion?: string;
  /** True when `nodeVersion` does not satisfy the version `.nvmrc` pins (AISDLC-812). */
  nodeMismatch?: boolean;
  /** Hooks-module heartbeat (AISDLC-1061); `absent` when the session never wrote one. */
  module: ModuleHealth;
  /** Context tokens from the transcript tail (AISDLC-1066); absent when the transcript cannot be found. */
  contextTokens?: number;
  /** True when `contextTokens` exceeds the role's clear threshold. */
  overThreshold?: boolean;
  /** The module's own last `session.measure` count (AISDLC-1100); absent when it never measured. */
  moduleTokens?: number;
  /** The module deferred a rotation to the turn end (AISDLC-1159). */
  rotatePending?: boolean;
  /** Pending rotate request dispatch made of this session and its age (AISDLC-1150). */
  rotateRequest?: { at: string; ageSec: number };
  /** Last send to this session, its receipt and its last logged rotation (AISDLC-1464). */
  delivery?: DeliveryState;
  /**
   * AISDLC-1465: the session has been over its threshold since `since` (first seen by the dispatch tick)
   * and no rotation was logged within one tick interval ({@link WAKE_ACTIVE_SEC}) after it.
   */
  rotationOverdue?: { since: string; ageSec: number };
  /** Present with `launchEnv: 'missing'`: how to repair it. */
  nextStep?: string;
}

/** Result of `status`. */
export interface StatusResult {
  rows: StatusRow[];
  /** The checkout's hooks module build (AISDLC-1541); absent when unreadable. */
  checkoutHooksBuild?: number;
  board: QueueCounts;
  /** The local webhook receiver (AISDLC-880). */
  webhook: WebhookStatus;
  /** Class and signals of the webhook path (AISDLC-1157); absent when no secret is set. */
  webhookHealth?: WebhookHealth;
  /** The detached reconcile scheduler (AISDLC-932). */
  scheduler: SchedulerStatus;
  /** AISDLC-1513: the scheduler hook line; absent when `scheduler.url` is unset. */
  schedulerHook?: string;
  /** Age and author of the last dispatch tick (AISDLC-1096); absent when none was recorded. */
  lastTick?: { ageSec: number; by: 'host' | 'scheduler' };
  /** Per-role context-clear thresholds in tokens (AISDLC-815), from `<board-dir>/config.json`. */
  contextThresholds?: Record<HierarchyRole, number>;
  /** Token budget pace from `usage.json` (AISDLC-1072); absent when never sampled. */
  budget?: BudgetStatus;
  /** Planner model fallback line (AISDLC-1364); absent when no fallback is active. */
  modelFallback?: string;
  /** AISDLC-1316: recorded docs site pin state when the last bump run was skipped or failed. */
  docsSitePin?: { state: 'skipped' | 'failed'; runUrl?: string };
  /** The board hold (AISDLC-1319): who set it, since when and why; absent when not held. */
  hold?: Hold;
  /** Spawn cap: min of executors.max and the pacer allowance (AISDLC-1076). */
  executorCap?: ExecutorCap;
  /** Dispatchable tasks on no brief and not on the board (AISDLC-930); absent when none. */
  unbriefed?: string[];
  /** Unbriefed tasks with a dependency not done (AISDLC-1475); absent when none. */
  unbriefedWaiting?: UnbriefedScan['waiting'];
  /** Tasks parked in `blocked/` with the reason (AISDLC-1043); absent when none. */
  blocked?: { taskId: string; reason: string }[];
  /** AISDLC-1518: inflight claims whose task already has a verdict in `done/`, with the claim age; absent when none. */
  stuckClaims?: { taskId: string; ageMs: number }[];
  /** Queued tasks waiting out a usage-limit stop, with the time they resume (AISDLC-1515); absent when none. */
  waiting?: { taskId: string; resumeAfter: string }[];
  /** Queued tasks held on a dependency, with the hold class (AISDLC-1244); absent when none. */
  held?: { taskId: string; dependency: string; class: string }[];
  /** Open PRs no lane owns (AISDLC-1091); `unowned PRs: N` in the text view. */
  unowned?: number;
  /** AISDLC-1092: open PRs with no state change for the aging window, oldest first. */
  /** AISDLC-1190: open PRs routed to the planner and not yet landed or closed, with how long each has waited. */
  routedToPlanner?: { pr: number; waitMs: number; reason: string }[];
  agedPrs?: { pr: number; ageMs: number; lane: string; lastAction: string }[];
  /** AISDLC-1095: every open PR with lane, action, reason, owner and age, as text lines. */
  prTable?: string[];
  /** `gh` calls in the last hour by HIERARCHY_SESSION (AISDLC-963). */
  ghCallsPerHour?: Record<string, number>;
  /** Live remaining quota for the core and graphql buckets; absent when `gh` cannot say. */
  quota?: Quota;
  /** The open drain stall (AISDLC-1101); absent when the drain is moving. */
  drainStall?: DrainStallRecord;
  /**
   * AISDLC-1156 (DEC-0291): failed verdicts with a signature or review that reached no terminal state
   * (repaired and delivered, a timeboxed Decision, an operator notification).
   */
  stuck?: StuckPrRow[];
  /** `stuckAfterMinutes` in force; `status --check` exits 1 when a stuck entry is older. */
  stuckAfterMinutes?: number;
  /** Spawn errors of the last tick (AISDLC-1117). */
  spawnErrors?: { taskId: string; error: string }[];
  /** Worktree directories, how many the last sweep could not remove, and the alarm ceiling (AISDLC-1108). */
  worktrees?: {
    count: number;
    /** Registered worktrees the last sweep still classed removable (AISDLC-1519). */
    eligible: number;
    /** Removals that failed in the last sweep. */
    failed: number;
    /** Task ids of worktrees kept because they hold unsaved work. */
    keptUnsaved: string[];
    /** Age of the oldest kept worktree (AISDLC-1645). */
    oldestKeptAgeMs?: number;
    /** Kept worktrees routed to the planner for real work. */
    routed?: string[];
    ceiling: number;
  };
  /** AISDLC-1351: why this board will never merge, one line per cause; absent when merging is configured. */
  mergeOff?: string[];
  /** AISDLC-1442: whether the judgment layer is calling its provider, from the judgment log. */
  judgment?: JudgmentLiveness;
  /** AISDLC-1533: one `KPI` line per breached KPI (an open episode); absent when none is breached. */
  kpiBreaches?: string[];
}

/**
 * The last sweep's record (AISDLC-1519): the count covers the registered worktrees the
 * sweep sees. Before any sweep, falls back to counting `.worktrees/*` directories.
 */
export function worktreeStatus(deps: HierarchyDeps): NonNullable<StatusResult['worktrees']> {
  const ceiling = loadPrLifecycleConfig(deps.cwd).hierarchy.worktrees.ceiling;
  const routed = routedWorktrees(deps.boardDir);
  try {
    const p = join(deps.cwd, SWEEP_STATUS_FILE);
    if (existsSync(p)) {
      const r = JSON.parse(readFileSync(p, 'utf8')) as Partial<SweepStatusRecord>;
      return {
        count: r.count ?? 0,
        eligible: r.eligible ?? 0,
        failed: r.failed ?? 0,
        keptUnsaved: Array.isArray(r.keptUnsaved) ? r.keptUnsaved : [],
        ...(typeof r.oldestKeptAgeMs === 'number' ? { oldestKeptAgeMs: r.oldestKeptAgeMs } : {}),
        ...(routed.length > 0 ? { routed } : {}),
        ceiling,
      };
    }
  } catch {
    // unreadable record: fall back to the directory count
  }
  let count = 0;
  try {
    count = readdirSync(join(deps.cwd, '.worktrees'), { withFileTypes: true }).filter((e) =>
      e.isDirectory(),
    ).length;
  } catch {
    // no .worktrees directory
  }
  return { count, eligible: 0, failed: 0, keptUnsaved: [], ceiling };
}

/** `3 kept, oldest 12d`; the age is left out when no sweep has recorded it. */
export function formatKept(count: number, oldestAgeMs: number | undefined): string {
  return oldestAgeMs === undefined
    ? `${count} kept`
    : `${count} kept, oldest ${Math.floor(oldestAgeMs / 86_400_000)}d`;
}

/** Labelled worktree counts, the kept-unsaved list, and an alarm line above the ceiling. */
export function formatWorktrees(w: StatusResult['worktrees']): string[] {
  if (!w) return [];
  const lines = [
    `worktrees: ${w.count} (${w.eligible} still eligible for removal, ${w.failed} last removal failed, ${w.keptUnsaved.length} kept with unsaved work)`,
  ];
  if (w.keptUnsaved.length > 0) {
    lines.push(
      `worktrees kept (unsaved work, triage handles them): ${formatKept(w.keptUnsaved.length, w.oldestKeptAgeMs)}: ${w.keptUnsaved.join(', ')}`,
    );
  }
  if (w.routed) {
    lines.push(`worktrees with real work, routed to the planner: ${w.routed.join(', ')}`);
  }
  if (w.count > w.ceiling) {
    lines.push(
      `ALARM: ${w.count} worktrees exceed the ceiling of ${w.ceiling}; run \`/ai-sdlc:cleanup\` or check that the dispatch tick sweep is running`,
    );
  }
  return lines;
}

/**
 * The repair `cli-hierarchy status` performs (RFC-0066): entries stuck in `starting` take their
 * registry name, a dynamic executor's stale pane id is re-recorded, and the gh-calls ledger is
 * pruned. {@link readHierarchyStatus} does none of this.
 */
export function repairHierarchy(deps: HierarchyDeps): void {
  repair(deps);
}

/** {@link repairHierarchy}. */
function repair(deps: HierarchyDeps): void {
  const { rejected, roster } = readRosterChecked(deps.boardDir);
  const registry = readSessionRegistry(deps.registryDir);
  const reconciled = reconcileStartingEntries(roster.sessions, registry);
  let sessions = roster.sessions;
  if (reconciled.changed > 0) {
    sessions = reconciled.entries;
    // Persisted unless that would drop a rejected entry from the file.
    if (rejected.length === 0) {
      try {
        // AISDLC-1258: re-read just before the write. The roster in hand predates any
        // `restart` that finished meanwhile, and writing it back would restore the old pane.
        const fresh = readRosterChecked(deps.boardDir);
        if (fresh.rejected.length === 0) {
          const again = reconcileStartingEntries(fresh.roster.sessions, registry);
          if (again.changed > 0) {
            writeRoster(deps.boardDir, { ...fresh.roster, sessions: again.entries });
          }
        }
      } catch {
        /* a write failure leaves the roster as it was */
      }
    }
  }
  // AISDLC-1543: a dynamic executor's pane id drifts (rotation, relaunch); record the live pane.
  for (const e of sessions) {
    if (e.taskId !== undefined) {
      try {
        healStaleExecutorPane(deps, e);
      } catch {
        /* a write failure leaves the roster as it was */
      }
    }
  }
  try {
    pruneGhCalls(ghCallsPath(deps.boardDir), deps.now(), GH_CALLS_PRUNE_SLACK_MS);
  } catch {
    /* an unwritable call log is left alone */
  }
}

/** The repair, then the read: what `cli-hierarchy status` runs. */
export function hierarchyStatus(
  deps: HierarchyDeps,
  opts: { rosterOnly?: boolean; ghCalls?: GhCall[] } = {},
): StatusResult {
  const ghCalls = opts.ghCalls ?? recentGhCalls(deps);
  repair(deps);
  return withPrLifecycleMemo(() =>
    withoutBoardWrites(() => readHierarchyStatusUnscoped(deps, false, ghCalls)),
  );
}

/**
 * Join the roster with the registry, tmux and the board. Writes no file and starts no `gh`
 * process (RFC-0066): a reconciled roster is held in memory only.
 */
export function readHierarchyStatus(
  deps: HierarchyDeps,
  _opts: { rosterOnly?: boolean } = {},
): StatusResult {
  return withoutBoardWrites(() => readHierarchyStatusUnscoped(deps, false));
}

/**
 * The session rows of {@link readHierarchyStatus} without the rest of the report (backlog scan,
 * gh call log, KPI lines), which costs most of it: a reader that polls needs only these
 * (AISDLC-1638).
 */
export function readStatusRows(deps: HierarchyDeps): StatusRow[] {
  return withoutBoardWrites(() => readHierarchyStatusUnscoped(deps, true).rows);
}

function readHierarchyStatusUnscoped(
  deps: HierarchyDeps,
  rowsOnly: false,
  ghCalls?: GhCall[],
): StatusResult;
function readHierarchyStatusUnscoped(
  deps: HierarchyDeps,
  rowsOnly: true,
): Pick<StatusResult, 'rows'>;
function readHierarchyStatusUnscoped(
  deps: HierarchyDeps,
  rowsOnly: boolean,
  ghCalls?: GhCall[],
): StatusResult | Pick<StatusResult, 'rows'> {
  const checked = readRosterChecked(deps.boardDir);
  const { rejected } = checked;
  let roster = checked.roster;
  for (const r of rejected) deps.log(`warning: ${r}; not touched`);
  const registry = readSessionRegistry(deps.registryDir);
  const reconciled = reconcileStartingEntries(roster.sessions, registry);
  if (reconciled.changed > 0) roster = { ...roster, sessions: reconciled.entries };
  const downFailures = readDownFailures(deps.boardDir);
  const windows = new Set<string>();
  const unanswered = new Set<string>();
  for (const tmuxSession of new Set(roster.sessions.map((e) => e.tmuxSession))) {
    const read = readWindows(deps.run, tmuxSession);
    if (read.timedOut) unanswered.add(tmuxSession);
    for (const w of read.windows) windows.add(`${tmuxSession}:${w}`);
  }
  const inflight = listInflight(deps.boardDir);
  // Read once: the board has a record for every PR it ever landed.
  let allLandings: ReturnType<typeof listLanding> | undefined;
  let landings: ReturnType<typeof listLanding> = [];
  try {
    allLandings = listLanding(deps.boardDir);
    landings = allLandings.filter((l) => !l.landed);
  } catch {
    /* an unreadable landing dir must not break status */
  }
  const attachedBySession = new Map<string, boolean>();
  const isAttached = (tmuxSession: string): boolean => {
    let v = attachedBySession.get(tmuxSession);
    if (v === undefined) {
      v = sessionAttached(deps.run, tmuxSession);
      attachedBySession.set(tmuxSession, v);
    }
    return v;
  };

  const wantedNode = readNvmrc(deps.cwd);
  const thresholdsByRole = resolveThresholds(deps.boardDir);
  const rotateRequests = readRotateRequests(deps.boardDir);
  const rotations = readLastRotations(deps.boardDir);
  const overSince = readLoopState(deps.boardDir).overSince ?? {};
  const dynamicNames = new Set(dynamicExecutors(deps.boardDir).map((e) => e.name));
  let verdicts: ReturnType<typeof collectVerdicts> = [];
  try {
    verdicts = dynamicNames.size > 0 ? collectVerdicts(deps.boardDir) : [];
  } catch {
    /* an unreadable verdict must not break status */
  }
  const rows = roster.sessions.map((entry): StatusRow => {
    const live =
      registry.find((r) => r.name === entry.name) ??
      registry.find((r) => r.pid === entry.pid && entry.pid > 0);
    let state: LiveState;
    const alive = windows.has(`${entry.tmuxSession}:${entry.tmuxWindow}`);
    const project = entry.project ?? defaultProjectForBoard(deps.boardDir);
    const tmuxTimedOut = unanswered.has(entry.tmuxSession);
    if (tmuxTimedOut) state = 'unknown';
    else if (!alive) state = 'gone';
    else if (live) {
      state = live.status === 'busy' ? 'busy' : live.status === 'idle' ? 'idle' : 'unknown';
    } else state = 'starting';
    // AISDLC-1549: a permission dialog's `❯ 1. Yes` line reads as an idle input line; it is a stall.
    const permissionPrompt =
      alive &&
      entry.role === 'executor' &&
      paneShowsPermissionDialog(paneTail(deps.run, entry.tmuxSession, entry.tmuxWindow));
    if (permissionPrompt && state === 'idle') state = 'busy';
    const held = inflight.find((i) => i.workerId === entry.name);
    const verdictAt = dynamicNames.has(entry.name) ? finishedAt(entry, verdicts) : undefined;
    const finishedNotStopped =
      verdictAt !== undefined && deps.now().getTime() - verdictAt > FINISHED_NOT_STOPPED_MS;
    const owned = landings.find((l) => l.owner === `executor:${entry.name}`);
    const startCommand = alive
      ? paneStartCommand(deps.run, entry.tmuxSession, entry.tmuxWindow)
      : '';
    const launchEnv: StatusRow['launchEnv'] =
      startCommand === ''
        ? undefined
        : hasLaunchEnv(startCommand, entry.name, entry.role)
          ? 'ok'
          : 'missing';
    const nodeVersion = !alive
      ? undefined
      : (entry.nodeVersion ??
        paneNodeVersion(deps.run, paneInfo(deps.run, entry.tmuxSession, entry.tmuxWindow).panePid));
    const nodeMismatch =
      nodeVersion !== undefined &&
      wantedNode !== undefined &&
      !versionMatches(wantedNode, nodeVersion);
    const contextTokens = alive ? sessionContextTokens(deps, live) : undefined;
    const moduleTokens = alive
      ? readModuleMeasure(defaultStoreDirs(), project, entry.name)?.tokens
      : undefined;
    const rotatePending = alive && readModuleRotatePending(defaultStoreDirs(), project, entry.name);
    const socketPath = live
      ? (live.messagingSocketPath ?? `${SESSION_SOCKET_DIR}/${live.pid}.sock`)
      : undefined;
    const delivery = deliveryState(
      deps.boardDir,
      entry.name,
      deps.now().getTime(),
      socketPath,
      rotations,
    );
    const overdue = rotationOverdue(
      overSince[entry.name],
      rotations.get(entry.name)?.at,
      deps.now().getTime(),
    );
    return {
      entry,
      state,
      ...(tmuxTimedOut ? { tmuxTimedOut: true as const } : {}),
      ...(permissionPrompt ? { permissionPrompt: true as const } : {}),
      ...(delivery.lastSend || delivery.lastRotation ? { delivery } : {}),
      ...(overdue ? { rotationOverdue: overdue } : {}),
      ...(finishedNotStopped ? { finishedNotStopped: true as const } : {}),
      ...(downFailures[entry.name] ? { downFailure: downFailures[entry.name] } : {}),
      ...(rotatePending ? { rotatePending } : {}),
      ...(contextTokens !== undefined
        ? { contextTokens, overThreshold: contextTokens > thresholdsByRole[entry.role] }
        : {}),
      ...(rotateRequests[entry.name] && Number.isFinite(Date.parse(rotateRequests[entry.name]!))
        ? {
            rotateRequest: {
              at: rotateRequests[entry.name]!,
              ageSec: Math.max(
                0,
                Math.round((deps.now().getTime() - Date.parse(rotateRequests[entry.name]!)) / 1000),
              ),
            },
          }
        : {}),
      ...(nodeVersion ? { nodeVersion } : {}),
      ...(nodeMismatch ? { nodeMismatch } : {}),
      module: readModuleHealth(deps.boardDir, entry, deps.now()),
      ...(moduleTokens !== undefined ? { moduleTokens } : {}),
      attached: alive && isAttached(entry.tmuxSession),
      inflightTask: held?.taskId,
      ...(held?.phase ? { phase: held.phase } : {}),
      ...(owned
        ? {
            landing: `#${owned.pr} ${owned.delivered ? 'delivered' : 'undelivered'}:${owned.state}`,
          }
        : {}),
      ...(launchEnv ? { launchEnv } : {}),
      ...(launchEnv === 'missing'
        ? {
            nextStep: `relaunch with \`cli-hierarchy down --role ${entry.role}\` then \`up\` from the main checkout's build`,
          }
        : {}),
    };
  });
  syncPermissionBlocked(
    deps.boardDir,
    rows.filter((r) => r.permissionPrompt).map((r) => r.entry.name),
    deps.now(),
  );
  if (rowsOnly) return { rows };
  let budgetNow: BudgetStatus | undefined;
  try {
    budgetNow = budgetStatus(deps.boardDir, deps.now().getTime());
  } catch {
    /* an unreadable usage file must not break status */
  }
  const modelFallbackNow = plannerFallbackLine(deps);
  const boardHold = readHold(deps.boardDir) ?? undefined;
  let resourcesNow: ReturnType<HierarchyDeps['resources']> | undefined;
  try {
    resourcesNow = deps.resources();
  } catch {
    /* an unmeasurable machine adds no load limit */
  }
  const capNow = executorCap(deps.boardDir, deps.now().getTime(), deps.env, budgetNow, {
    ...(resourcesNow ? { resources: resourcesNow } : {}),
    live: dynamicExecutors(deps.boardDir).length,
  });
  // One graph for the whole run. Status only asks whether a task is completed, so the completed
  // files are not read (AISDLC-1838): there are thousands.
  const graphOf = memoGraphSource({ completedByName: true });
  let unbriefed: string[] = [];
  let unbriefedWaiting: UnbriefedScan['waiting'] = [];
  try {
    ({ ready: unbriefed, waiting: unbriefedWaiting } = scanUnbriefed(
      deps.cwd,
      deps.boardDir,
      graphOf,
    ));
  } catch {
    /* an unreadable backlog must not break status */
  }
  let entries: ReturnType<typeof listBoard> | undefined;
  try {
    entries = listBoard(deps.boardDir, deps.now, graphOf);
  } catch {
    /* an unreadable board must not break status */
  }
  const blocked = (entries ?? [])
    .filter((e) => e.state === 'blocked')
    .map((e) => ({ taskId: e.taskId, reason: e.reason ?? 'no reason recorded' }));
  const waiting = (entries ?? []).flatMap((e) =>
    e.state === 'queue' && e.resumeAfter ? [{ taskId: e.taskId, resumeAfter: e.resumeAfter }] : [],
  );
  const stuckClaims: { taskId: string; ageMs: number }[] = [];
  for (const i of inflight) {
    try {
      const at = statSync(join(deps.boardDir, 'done', `${i.taskId}.verdict.json`)).mtimeMs;
      stuckClaims.push({ taskId: i.taskId, ageMs: Math.max(0, deps.now().getTime() - at) });
    } catch {
      /* no verdict in done/: a live claim */
    }
  }
  let held: { taskId: string; dependency: string; class: string }[] = [];
  try {
    held = listHeld(deps.boardDir, deps.cwd, graphOf).map((r) => ({
      taskId: r.taskId,
      dependency: r.dependency,
      class: r.class,
    }));
  } catch {
    /* an unreadable board must not break status */
  }
  let ghCallsPerHour: Record<string, number> = {};
  let quota: Quota | undefined;
  try {
    const calls = ghCalls ?? recentGhCalls(deps);
    ghCallsPerHour = callsPerSession(calls, deps.now());
    // AISDLC-1440: the quota is the ledger's latest reading; status never polls `gh api rate_limit`.
    quota = ledgerQuota(calls, deps.now());
  } catch {
    /* an unreadable call log must not break status */
  }
  const drainStall = readOpenDrainStall(deps.boardDir);
  let webhookHealthReading: WebhookHealth | undefined;
  try {
    if (resolveWebhookSecret(deps).secret) webhookHealthReading = webhookHealth(deps);
  } catch {
    /* an unreadable health reading must not break status */
  }
  let stuck: StuckPrRow[] = [];
  try {
    // With the board unreadable above there is nothing to judge stuck against.
    if (entries) {
      stuck = listStuckPrs(deps.boardDir, deps.now, {
        entries,
        ...(allLandings ? { landing: allLandings } : {}),
      });
    }
  } catch {
    /* an unreadable board must not break status */
  }
  const docsPin = readDocsSitePin(deps.boardDir);
  const lastTick = lastTickInfo(deps.boardDir, deps.now());
  const schedulerHookLine = formatSchedulerHook(deps.boardDir);
  const spawnErrors = readLoopState(deps.boardDir).lastSpawnErrors ?? [];
  const nowMs = deps.now().getTime();
  const agedPrs = landings
    .flatMap((l) => {
      const at = Date.parse(recordLastActionAt(l) ?? '');
      const ageMs = nowMs - at;
      return Number.isFinite(at) && !l.closedUnlanded && ageMs >= AGING_WINDOW_MS
        ? [{ pr: l.pr, ageMs, lane: l.owner, lastAction: l.action }]
        : [];
    })
    .sort((a, b) => b.ageMs - a.ageMs);
  const routedToPlanner = landings
    .filter((l) => l.action === 'route-to-planner' && !l.landed && !l.closedUnlanded)
    .map((l) => {
      let since = recordLastActionAt(l);
      for (let i = l.history.length - 1; i >= 0 && l.history[i]!.action === 'route-to-planner'; i--)
        since = l.history[i]!.ts;
      const at = Date.parse(since ?? '');
      return {
        pr: l.pr,
        waitMs: Number.isFinite(at) ? Math.max(0, nowMs - at) : 0,
        reason: l.failingLine ?? l.note ?? l.state,
      };
    })
    .sort((a, b) => b.waitMs - a.waitMs);
  let mergeOff: string[] = [];
  try {
    mergeOff = mergeOffLines(
      (deps.loadPolicy ?? ((r: string) => loadOperationalPolicy(r, r)))(deps.cwd),
    );
  } catch {
    /* an unreadable policy must not stop status */
  }
  let judgment: JudgmentLiveness | undefined;
  try {
    judgment = judgmentLiveness(resolveArtifactsDir(resolveProjectRoot(deps.cwd)), deps.now());
  } catch {
    /* an unreadable judgment log must not break status */
  }
  const hooksBuild = checkoutHooksBuild(deps.cwd);
  let kpiBreaches: string[] = [];
  try {
    if (isDecisionCatalogEnabled()) {
      kpiBreaches = kpiStatusLines(resolveProjectRoot(deps.cwd), deps.boardDir, deps.now());
    }
  } catch {
    /* an unreadable catalog must not break status */
  }
  return {
    rows,
    ...(kpiBreaches.length > 0 ? { kpiBreaches } : {}),
    ...(hooksBuild !== undefined ? { checkoutHooksBuild: hooksBuild } : {}),
    ...(judgment ? { judgment } : {}),
    ...(mergeOff.length > 0 ? { mergeOff } : {}),
    ...(routedToPlanner.length > 0 ? { routedToPlanner } : {}),
    ...(agedPrs.length > 0 ? { agedPrs } : {}),
    prTable: formatPrTable(
      deps.boardDir,
      nowMs,
      loadPrLifecycleConfig(deps.cwd).maxCiRounds,
      allLandings,
    ),
    unowned: landings.filter((l) => l.owner === 'unowned').length,
    ...(drainStall ? { drainStall } : {}),
    ...(stuck.length > 0
      ? { stuck, stuckAfterMinutes: resolveStuckAfterMinutes(deps.boardDir) }
      : {}),
    ...(spawnErrors.length > 0 ? { spawnErrors } : {}),
    ...(Object.keys(ghCallsPerHour).length > 0 ? { ghCallsPerHour } : {}),
    ...(quota ? { quota } : {}),
    board: peekQueue(deps.boardDir),
    worktrees: worktreeStatus(deps),
    webhook: webhookStatus(deps),
    ...(webhookHealthReading ? { webhookHealth: webhookHealthReading } : {}),
    scheduler: schedulerStatus(deps),
    ...(schedulerHookLine ? { schedulerHook: schedulerHookLine } : {}),
    ...(lastTick ? { lastTick } : {}),
    contextThresholds: thresholdsByRole,
    ...(budgetNow ? { budget: budgetNow } : {}),
    ...(modelFallbackNow ? { modelFallback: modelFallbackNow } : {}),
    ...(boardHold ? { hold: boardHold } : {}),
    ...(docsPin && docsPin.state !== 'ok'
      ? { docsSitePin: { ...docsPin, state: docsPin.state } }
      : {}),
    executorCap: capNow,
    ...(unbriefed.length > 0 ? { unbriefed } : {}),
    ...(unbriefedWaiting.length > 0 ? { unbriefedWaiting } : {}),
    ...(blocked.length > 0 ? { blocked } : {}),
    ...(waiting.length > 0 ? { waiting } : {}),
    ...(stuckClaims.length > 0 ? { stuckClaims } : {}),
    ...(held.length > 0 ? { held } : {}),
  };
}

/**
 * AISDLC-1465: the overdue record for a session first seen over its threshold at `since`, when one tick
 * interval has passed and no rotation was logged at or after `since`; undefined otherwise.
 */
export function rotationOverdue(
  since: string | undefined,
  lastRotationAt: string | undefined,
  nowMs: number,
): { since: string; ageSec: number } | undefined {
  const sinceMs = since === undefined ? Number.NaN : Date.parse(since);
  if (!Number.isFinite(sinceMs) || nowMs - sinceMs <= WAKE_ACTIVE_SEC * 1000) return undefined;
  const rotatedMs = lastRotationAt === undefined ? Number.NaN : Date.parse(lastRotationAt);
  if (Number.isFinite(rotatedMs) && rotatedMs >= sinceMs) return undefined;
  return { since: since!, ageSec: Math.round((nowMs - sinceMs) / 1000) };
}

/** Human age such as `5m` or `2h10m` for a dynamic executor's `startedAt`. */
export function formatAge(startedAt: string, nowMs: number): string {
  const ms = nowMs - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return '?';
  const min = Math.floor(ms / 60_000);
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h${min % 60}m`;
}

/** The STATE cell: `finished, not stopped` for a missed teardown (AISDLC-1417), else the live state. */
function stateLabel(r: StatusRow): string {
  if (r.permissionPrompt) return 'blocked on permission prompt';
  return r.finishedNotStopped ? 'finished, not stopped' : r.state;
}

/**
 * Render the status result as a plain-text table. Unbriefed and held tasks and the `gh` callers
 * are counted; `ids` lists every one of them (AISDLC-1537).
 */
export function formatStatus(
  result: StatusResult,
  nowMs: number = Number.NaN,
  { ids = false }: { ids?: boolean } = {},
): string[] {
  const dynamicLines = result.rows
    .filter((r) => r.entry.taskId !== undefined)
    .map(
      (r) =>
        `dynamic executor: ${r.entry.name} task ${r.entry.taskId} age ${formatAge(r.entry.startedAt, nowMs)} (${stateLabel(r)})${r.downFailure ? ` down failing x${r.downFailure.count}: ${r.downFailure.reason}` : ''}`,
    );
  dynamicLines.push(
    ...(result.spawnErrors ?? []).map((e) => `spawn error: task ${e.taskId}: ${e.error}`),
  );
  const t = result.contextThresholds;
  const thresholds = t
    ? [
        `context clear thresholds (tokens): planner ${t.planner}, operator-dispatch ${t['operator-dispatch']}, executor ${t.executor}`,
      ]
    : [];
  const budgetLine = [
    ...(result.judgment ? [formatJudgmentLiveness(result.judgment, nowMs)] : []),
    ...(result.hold
      ? [
          `HOLD by ${result.hold.by || 'unknown'} since ${result.hold.since || 'unknown'}: ${result.hold.reason}`,
        ]
      : []),
    ...(result.budget ? [formatBudget(result.budget)] : []),
    ...(result.modelFallback ? [result.modelFallback] : []),
    ...(result.executorCap ? [formatExecutorCap(result.executorCap)] : []),
  ];
  const readyCount = result.unbriefed?.length ?? 0;
  const waitingCount = result.unbriefedWaiting?.length ?? 0;
  const unbriefed = !ids
    ? readyCount + waitingCount > 0
      ? [`${readyCount} unbriefed, ${waitingCount} waiting (--ids lists them)`]
      : []
    : result.unbriefed?.length
      ? [
          `unbriefed (dispatchable, on no brief, not on the board): ${result.unbriefed.join(', ')}; write a brief with \`cli-hierarchy brief --tasks <id,...>\``,
        ]
      : [];
  if (ids && result.unbriefedWaiting?.length) {
    unbriefed.push(
      `unbriefed, waiting (a brief would queue them held): ${result.unbriefedWaiting.map(formatWaiting).join('; ')}`,
    );
  }
  const ghLines = formatGhCalls(result, ids);
  const stallLines = result.drainStall
    ? [
        `drain-stall: open since ${result.drainStall.since}, stalled stage ${result.drainStall.stage}, ${result.drainStall.eligible} eligible queued, idle ${result.drainStall.idleExecutors.join(', ')}`,
      ]
    : [];
  const stuckLines =
    result.stuck && result.stuck.length > 0
      ? [
          'stuck:',
          ...result.stuck.map(
            (r) =>
              `  PR #${r.pr} (${r.taskId}): ${r.cause}, age ${r.ageMinutes}m, missing ${r.missing.join(', ')}`,
          ),
        ]
      : [];
  const docsPinLine = result.docsSitePin
    ? [
        `docs site pin: ${result.docsSitePin.state}${result.docsSitePin.runUrl ? ` (${result.docsSitePin.runUrl})` : ''}; the website was not updated by the last bump run`,
      ]
    : [];
  const unownedLine = `unowned PRs: ${result.unowned ?? 0}`;
  const agedLines = (result.agedPrs ?? []).map(
    (a) =>
      `aged PR #${a.pr}: ${formatAge(new Date(0).toISOString(), a.ageMs)}, lane ${a.lane}, last action ${a.lastAction}`,
  );
  const routedLines = (result.routedToPlanner ?? []).map(
    (r) =>
      `held for planner: PR #${r.pr} waiting ${formatAge(new Date(0).toISOString(), r.waitMs)} (${r.reason})`,
  );
  // One row per task and dependency, so the count is of distinct tasks.
  const heldTasks = new Set((result.held ?? []).map((h) => h.taskId)).size;
  const heldLines = ids
    ? (result.held ?? []).map((h) => `held: ${h.taskId} (waits on ${h.dependency}) [${h.class}]`)
    : heldTasks > 0
      ? [`held: ${heldTasks} tasks waiting on dependencies (--ids lists them)`]
      : [];
  const waitingLines = (result.waiting ?? []).map(
    (w) => `waiting: ${w.taskId}: usage limit, resumes after ${w.resumeAfter}`,
  );
  const stuckClaimLines = (result.stuckClaims ?? []).map(
    (c) =>
      `stuck claim: ${c.taskId} has a verdict in done/ ${formatAge(new Date(0).toISOString(), c.ageMs)} ago; release it with \`cli-dispatch release --task-id ${c.taskId}\``,
  );
  const blockedLines = (result.blocked ?? []).map((b) => `blocked: ${b.taskId}: ${b.reason}`);
  // AISDLC-1541: one line per model-less host, flagging one that loaded an older hooks build than the checkout.
  const hostBuildLines = result.rows
    .filter((r) => r.entry.role === 'operator-dispatch')
    .map((r) => formatHooksBuild(r.entry.name, r.module, result.checkoutHooksBuild))
    .filter((l): l is string => l !== undefined);
  if (result.rows.length === 0)
    return [
      'no sessions in the roster',
      ...dynamicLines,
      formatWebhookStatus(result.webhook, result.webhookHealth),
      ...formatWebhookForeign(result.webhookHealth),
      formatSchedulerStatus(result.scheduler),
      ...(result.schedulerHook ? [result.schedulerHook] : []),
      ...formatWorktrees(result.worktrees),
      formatLastTick(result.lastTick),
      ...hostBuildLines,
      ...thresholds,
      ...budgetLine,
      ...(result.kpiBreaches ?? []),
      ...unbriefed,
      ...blockedLines,
      ...waitingLines,
      ...stuckClaimLines,
      ...stuckClaimLines,
      ...heldLines,
      ...stallLines,
      ...stuckLines,
      ...docsPinLine,
      unownedLine,
      ...agedLines,
      ...routedLines,
      ...(result.prTable ?? []),
      ...ghLines,
    ];
  const header = [
    'ROLE',
    'NAME',
    'STATE',
    'ATTACHED',
    'MODEL',
    'MODE',
    'INFLIGHT',
    'LANDING',
    'ENV',
    'NODE',
    'MODULE',
    'CONTEXT',
    'HIERARCHY_SESSION',
    'HIERARCHY_ROLE',
  ];
  const body = result.rows.map((r) => [
    r.entry.role,
    r.entry.name,
    stateLabel(r),
    r.attached ? 'yes' : 'no',
    r.entry.model,
    r.entry.permissionMode,
    r.inflightTask ? `${r.inflightTask}${r.phase ? ` (${r.phase})` : ''}` : '-',
    r.landing ?? '-',
    r.launchEnv ?? '-',
    r.nodeVersion ? `${r.nodeVersion}${r.nodeMismatch ? ' MISMATCH' : ''}` : '-',
    (r.moduleTokens !== undefined
      ? `${formatModuleHealth(r.module)} (measured ${r.moduleTokens})`
      : formatModuleHealth(r.module)) + (r.rotatePending ? ' rotate pending' : ''),
    r.state === 'gone' ? '-' : formatContext(r.contextTokens, r.overThreshold),
    r.entry.tmuxSession,
    r.entry.role,
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((b) => (b[i] ?? '').length)));
  const fmt = (cells: string[]) =>
    cells
      .map((c, i) => c.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd();
  const { queued, inflight, done, failed } = result.board;
  const repairs = result.rows.flatMap((r) =>
    r.nextStep ? [`env missing on ${r.entry.name}: ${r.nextStep}`] : [],
  );
  const nodeRepairs = result.rows.flatMap((r) =>
    r.nodeMismatch
      ? [
          `node mismatch on ${r.entry.name}: runs ${r.nodeVersion}, .nvmrc pins another version; relaunch with \`cli-hierarchy down --role ${r.entry.role}\` then \`up\``,
        ]
      : [],
  );
  const overLines = [
    ...contextWarnings(result),
    ...result.rows.flatMap((r) =>
      r.rotateRequest
        ? [
            `rotate requested of ${r.entry.name} ${r.rotateRequest.ageSec} s ago; waiting for its turn boundary`,
          ]
        : [],
    ),
    ...result.rows.flatMap((r) => formatDelivery(r.entry.name, r.delivery)),
    ...result.rows.flatMap((r) =>
      r.rotationOverdue
        ? [
            `ALERT: ${r.entry.name} has been over its context threshold since ${r.rotationOverdue.since} (${r.rotationOverdue.ageSec} s) and no module rotation was logged within one tick interval (${WAKE_ACTIVE_SEC} s); see <board>/log/rotations.jsonl`,
          ]
        : [],
    ),
  ];
  return [
    fmt(header),
    ...body.map(fmt),
    ...(repairs.length + nodeRepairs.length + overLines.length > 0
      ? ['', ...repairs, ...nodeRepairs, ...overLines]
      : []),
    ...(dynamicLines.length > 0 ? ['', ...dynamicLines] : []),
    '',
    `board: ${queued} queued, ${inflight} inflight, ${done} done, ${failed} failed`,
    formatWebhookStatus(result.webhook, result.webhookHealth),
    ...formatWebhookForeign(result.webhookHealth),
    formatSchedulerStatus(result.scheduler),
    ...(result.schedulerHook ? [result.schedulerHook] : []),
    ...formatWorktrees(result.worktrees),
    formatLastTick(result.lastTick),
    ...hostBuildLines,
    ...thresholds,
    ...budgetLine,
    ...(result.mergeOff ?? []),
    ...(result.kpiBreaches ?? []),
    ...unbriefed,
    ...blockedLines,
    ...waitingLines,
    ...stuckClaimLines,
    ...heldLines,
    ...stallLines,
    ...docsPinLine,
    unownedLine,
    ...agedLines,
    ...routedLines,
    ...(result.prTable ?? []),
    ...ghLines,
  ];
}

/** Callers the default `gh calls` line names before `N more`. */
const GH_CALLERS_SHOWN = 3;

function formatGhCalls(result: StatusResult, ids: boolean): string[] {
  if (!result.ghCallsPerHour && !result.quota) return [];
  const calls = result.ghCallsPerHour;
  let per = 'none';
  if (calls) {
    const sorted = Object.entries(calls).sort(([, a], [, b]) => b - a);
    const shown = (ids ? sorted : sorted.slice(0, GH_CALLERS_SHOWN)).map(([s, n]) => `${s} ${n}`);
    if (sorted.length > shown.length) shown.push(`${sorted.length - shown.length} more`);
    const total = sorted.reduce((sum, [, n]) => sum + n, 0);
    per = `${ids ? '' : `${total} total: `}${shown.join(', ')}`;
  }
  const q = result.quota;
  const quota = q
    ? `remaining core ${q.core ?? '?'}, graphql ${q.graphql ?? '?'}`
    : 'remaining unknown';
  return [`gh calls last hour: ${per}; ${quota}`];
}

/** One warning line per session whose context is above its clear threshold (AISDLC-1066). */
export function contextWarnings(result: StatusResult): string[] {
  const t = result.contextThresholds;
  const over = result.rows.flatMap((r) =>
    r.overThreshold && r.contextTokens !== undefined && t
      ? [contextWarning(r.entry.name, r.contextTokens, t[r.entry.role])]
      : [],
  );
  // AISDLC-1100: the module and the transcript measure differently; across the threshold means no rotation.
  const disagree = result.rows.flatMap((r) => {
    if (!t || r.moduleTokens === undefined || r.contextTokens === undefined) return [];
    const limit = t[r.entry.role];
    if (r.moduleTokens > limit === r.contextTokens > limit) return [];
    return [
      `measure mismatch on ${r.entry.name}: module last measured ${r.moduleTokens}, CONTEXT ${r.contextTokens}, threshold ${limit}; the module may not be rotating this session`,
    ];
  });
  return [...over, ...disagree];
}

/** True when any stuck entry is older than the threshold; `cli-hierarchy status --check` exits 1 on it. */
export function hasStuckViolation(result: StatusResult): boolean {
  const limit = result.stuckAfterMinutes ?? Number.POSITIVE_INFINITY;
  return (result.stuck ?? []).some((r) => r.ageMinutes > limit);
}
