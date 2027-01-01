/**
 * The dispatch tick's ephemeral-executor steps (RFC-0059, AISDLC-1074).
 *
 * Order within a tick: down every finished executor and every executor whose session is gone
 * (AISDLC-1487), reap orphaned sessions and crashed claims, then spawn one executor per eligible
 * claim up to the cap, so the cap frees before it is consumed. A static roster entry (no `taskId`) is never touched here.
 *
 * AISDLC-1417: teardown has one owner, {@link downFinishedExecutors}. It is level-triggered
 * from durable facts (the roster, the verdict files, the inflight manifests) and runs on
 * every tick whatever the hold, budget-pacer hold or quota skip; those gate spawns and
 * claims only.
 */

import { collectVerdicts, peekQueueOrder, readQueuedManifest } from '../dispatch/board.js';
import type { DispatchVerdict } from '../dispatch/types.js';
import { clearDownFailure, DOWN_FAILURE_NOTICE_AT, recordDownFailure } from './down-failures.js';
import { listInflight } from './inflight.js';
import { isOpenPrRepair, type RepairSlot } from './repair-slot.js';
import { readRosterChecked } from './roster.js';
import { readStartRecord } from './start-record.js';
import type { RosterEntry } from './types.js';
import { isSpawnedExecutorNameOf } from './validate.js';

/** Operations the tick needs; the CLI wires them to `hierarchyDown` and `hierarchySpawn`. */
export interface EphemeralDeps {
  /** Downs one executor by roster name and removes its roster entry. */
  down: (name: string) => Promise<{ ok: boolean; reason?: string }>;
  /** Spawns the executor of one task; throws when it cannot. */
  spawn: (taskId: string) => Promise<void>;
  /** Kills unrostered spawned-executor tmux sessions; returns the names reaped (AISDLC-1117). */
  reapOrphans?: () => string[];
  /** True when a rostered executor's tmux session no longer exists (AISDLC-1487). */
  sessionGone?: (entry: RosterEntry) => boolean;
  /** Maximum number of live dynamic executors, given how many are live now (the load headroom counts them). */
  cap: (live?: number) => number;
  /** The extra repair slot beside {@link cap} (AISDLC-1997); absent when there is none. */
  repairSlot?: (live?: number) => RepairSlot | undefined;
}

/** Why the tick downed an executor: its verdict, surplus above the cap, or its session is gone. */
export type DownReason = 'verdict' | 'requeued' | 'surplus' | 'gone';

/** What the ephemeral steps did this tick. */
export interface EphemeralReport {
  downed: {
    name: string;
    taskId: string;
    why: DownReason;
    ok: boolean;
    reason?: string;
  }[];
  spawned: string[];
  spawnErrors: { taskId: string; error: string }[];
  /** AISDLC-1543: a down that failed again; `notice` is true on the one tick that tells the planner. */
  downFailures?: { name: string; taskId: string; count: number; reason: string; notice: boolean }[];
  /** Orphaned tmux sessions the sweep killed (AISDLC-1117). */
  orphansReaped?: string[];
  /** Queued tasks no roster executor may claim; each is reported once, never spawned (AISDLC-1121). */
  unclaimable?: { taskId: string; reason: string }[];
}

/** Dynamic (spawned) executors in the roster: a task id and a name derived from it. */
export function dynamicExecutors(boardDir: string): RosterEntry[] {
  try {
    return readRosterChecked(boardDir).roster.sessions.filter(
      (e) =>
        e.role === 'executor' &&
        e.taskId !== undefined &&
        isSpawnedExecutorNameOf(e.name, e.taskId),
    );
  } catch {
    return [];
  }
}

/** True when `worker` names a dynamic executor in the roster. */
export function isEphemeralWorker(boardDir: string, worker: string): boolean {
  return dynamicExecutors(boardDir).some((e) => e.name === worker);
}

async function downOne(
  boardDir: string,
  deps: EphemeralDeps,
  entry: RosterEntry,
  why: DownReason,
  out: EphemeralReport,
): Promise<void> {
  let r: { ok: boolean; reason?: string };
  try {
    r = await deps.down(entry.name);
  } catch (err) {
    r = { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
  const retried = out.downed.some((d) => d.name === entry.name && !d.ok);
  if (r.ok) clearDownFailure(boardDir, entry.name);
  else if (!retried) {
    const streak = recordDownFailure(boardDir, entry.name, r.reason ?? 'down failed');
    if (streak.count >= DOWN_FAILURE_NOTICE_AT) {
      (out.downFailures ??= []).push({
        name: entry.name,
        taskId: entry.taskId as string,
        count: streak.count,
        reason: streak.reason,
        notice: streak.count === DOWN_FAILURE_NOTICE_AT,
      });
    }
  }
  out.downed.push({
    name: entry.name,
    taskId: entry.taskId as string,
    why,
    ok: r.ok,
    ...(r.reason ? { reason: r.reason } : {}),
  });
}

/**
 * The completion time of the newest verdict of `entry`'s task written at or after the
 * executor started, or undefined when it has none. A verdict older than the start belongs
 * to an earlier attempt and is ignored.
 */
export function finishedAt(
  entry: RosterEntry,
  verdicts: readonly DispatchVerdict[],
): number | undefined {
  const startedAt = Date.parse(entry.startedAt);
  let newest: number | undefined;
  for (const v of verdicts) {
    const at = Date.parse(v.completedAt);
    if (v.taskId.toUpperCase() !== entry.taskId || !Number.isFinite(at)) continue;
    if (!Number.isNaN(startedAt) && at < startedAt) continue;
    if (newest === undefined || at > newest) newest = at;
  }
  return newest;
}

/** True when this executor's own `executor-start` found its task finished (AISDLC-1689). */
function startedFinished(boardDir: string, entry: RosterEntry): boolean {
  const r = readStartRecord(boardDir, entry.name);
  // A record older than the session belongs to an earlier executor of the same name.
  return r.finished === entry.taskId && !(Date.parse(r.at ?? '') < Date.parse(entry.startedAt));
}

/**
 * AISDLC-1852: true when `entry`'s task sits in `queue/` because it was sent back after the
 * executor started: `reenter` (or any resume) stamps `resume.resumedAt`, a requeue of a failed
 * task stamps `requeuedAt`. Both can remove the verdict before a tick reads it. A first enqueue
 * carries neither, so an executor still waiting for its task is not matched.
 */
function requeuedSinceStart(boardDir: string, entry: RosterEntry): boolean {
  const manifest = readQueuedManifest(boardDir, entry.taskId as string);
  const startedAt = Date.parse(entry.startedAt);
  return [manifest?.resume?.resumedAt, manifest?.requeuedAt].some(
    (at) => Date.parse(at ?? '') > startedAt,
  );
}

/**
 * AISDLC-1417: the one teardown owner. Down every rostered dynamic executor whose task has a
 * verdict newer than its start (or whose start found the task finished, or whose task was requeued
 * after its start) and that holds no inflight claim (an `iterate-needed` verdict keeps its claim,
 * so its executor stays). Level-triggered: a down that fails this tick is
 * retried on the next. No grace delay: the verdict is the executor's last act.
 *
 * `seen` is the verdicts the tick read before the failure playbook ran: a `requeue` removes
 * the failed verdict from disk and moves the task back to the queue, and its executor must
 * still be downed so the task can be respawned.
 */
export async function downFinishedExecutors(
  boardDir: string,
  deps: EphemeralDeps,
  out: EphemeralReport,
  seen: readonly DispatchVerdict[] = [],
): Promise<void> {
  const live = dynamicExecutors(boardDir);
  if (live.length === 0) return;
  const verdicts = [...seen, ...collectVerdicts(boardDir)];
  const inflight = listInflight(boardDir);
  for (const entry of live) {
    if (inflight.some((i) => i.workerId === entry.name || i.taskId === entry.taskId)) continue;
    if (finishedAt(entry, verdicts) !== undefined || startedFinished(boardDir, entry))
      await downOne(boardDir, deps, entry, 'verdict', out);
    else if (requeuedSinceStart(boardDir, entry))
      await downOne(boardDir, deps, entry, 'requeued', out);
  }
}

/**
 * AISDLC-1487: down every rostered dynamic executor whose tmux session no longer exists, so a
 * dead entry never holds a spawn slot. The down returns any inflight manifest it held to the
 * queue. A session that exists (live, or tagged with another board's dir) is never touched.
 */
export async function downGoneExecutors(
  boardDir: string,
  deps: EphemeralDeps,
  out: EphemeralReport,
): Promise<void> {
  if (!deps.sessionGone) return;
  for (const entry of dynamicExecutors(boardDir)) {
    if (out.downed.some((d) => d.name === entry.name && d.ok)) continue;
    if (deps.sessionGone(entry)) await downOne(boardDir, deps, entry, 'gone', out);
  }
}

/** Reap tmux sessions named like a spawned executor that the roster does not know. */
export function reapOrphanSessions(deps: EphemeralDeps, out: EphemeralReport): void {
  if (!deps.reapOrphans) return;
  const reaped = deps.reapOrphans();
  if (reaped.length > 0) out.orphansReaped = reaped;
}

/** Unclaimable tasks already reported, so the reason is logged once per task. */
const reportedUnclaimable = new Set<string>();

/** Spawn one executor per eligible queued claim, up to the cap on live dynamic executors. */
export async function spawnForEligibleClaims(
  boardDir: string,
  deps: EphemeralDeps,
  now: () => Date,
  out: EphemeralReport,
): Promise<void> {
  const live = dynamicExecutors(boardDir);
  const cap = deps.cap(live.length);
  // AISDLC-1997: at cap one, a second executor may start, for an open-PR repair only.
  let repairMayStart = deps.repairSlot?.(live.length)?.open === true;
  const limit = repairMayStart ? Math.max(cap, 2) : cap;
  let running = live.length;
  if (running >= limit) return;
  const liveTasks = new Set(live.map((e) => e.taskId));
  // AISDLC-1121: a spawned executor claims as an in-session agent; a task it cannot claim would
  // cost a session start for a refused claim, so it is skipped here and reported once.
  const claimable = peekQueueOrder(boardDir, now, 'in-session-agent');
  const claimableIds = new Set(claimable.map((q) => q.taskId));
  for (const { taskId } of peekQueueOrder(boardDir, now)) {
    if (claimableIds.has(taskId)) continue;
    const key = `${boardDir}|${taskId}`;
    if (reportedUnclaimable.has(key)) continue;
    reportedUnclaimable.add(key);
    (out.unclaimable ??= []).push({
      taskId,
      reason: 'its workerKind is not claimable by an in-session executor; not spawning',
    });
  }
  // AISDLC-1330: the claim allows one holder per sequence group, so start only the first queued
  // member of a group, and none when an executor already started for that group is unclaimed.
  const startedGroups = new Set<string>();
  for (const { taskId, sequenceGroup } of claimable) {
    if (sequenceGroup && liveTasks.has(taskId.toUpperCase())) startedGroups.add(sequenceGroup);
  }
  for (const { taskId, sequenceGroup } of claimable) {
    if (running >= limit) break;
    if (sequenceGroup && !liveTasks.has(taskId.toUpperCase()) && startedGroups.has(sequenceGroup)) {
      continue;
    }
    if (liveTasks.has(taskId.toUpperCase())) continue;
    const repair = repairMayStart && isOpenPrRepair(boardDir, taskId);
    if (running >= cap && !repair) continue;
    try {
      await deps.spawn(taskId);
      out.spawned.push(taskId);
      running += 1;
      // One repair at a time: once one runs, the extra slot is shut.
      if (repair) repairMayStart = false;
      if (sequenceGroup) startedGroups.add(sequenceGroup);
    } catch (err) {
      out.spawnErrors.push({ taskId, error: err instanceof Error ? err.message : String(err) });
    }
  }
}

/**
 * AISDLC-1083: down the surplus above the cap, only executors named in `idle` (no inflight
 * task), never the one in the extra repair slot (AISDLC-1997). Returns how many were downed.
 */
export async function downIdleSurplus(
  boardDir: string,
  deps: EphemeralDeps,
  idle: ReadonlySet<string>,
  out: EphemeralReport,
): Promise<number> {
  const live = dynamicExecutors(boardDir).filter(
    (e) => !out.downed.some((d) => d.name === e.name && d.ok),
  );
  let surplus = live.length - deps.cap(live.length);
  const repairing = deps.repairSlot?.(live.length)?.taskId;
  let n = 0;
  for (const entry of live) {
    if (surplus <= 0) break;
    if (!idle.has(entry.name) || entry.taskId === repairing) continue;
    await downOne(boardDir, deps, entry, 'surplus', out);
    surplus -= 1;
    n += 1;
  }
  return n;
}
