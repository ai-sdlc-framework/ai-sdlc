/**
 * `cli-hierarchy restart <session>` and `cli-hierarchy register <session>`: refresh or
 * re-attach ONE executor without the full `down` plus `up` cycle, which would also stop
 * the dispatch session and return every inflight task to the queue.
 *
 * - `restart` stops the named executor and starts it again with the model, permission
 *   mode and launch environment recorded in its roster entry, then replaces that one entry
 *   (pid, pane, started time) in a single roster write. Other entries are never touched.
 *   It refuses while the executor holds a claimed task unless `afterTask` is set, which
 *   waits for the task boundary first.
 * - `register` re-records an executor that is already running again under a new pid (it was
 *   restarted by hand). It first checks the tmux pane, the ownership marker, the launch
 *   environment of the pane's command and a live harness session of that name.
 *
 * `restart` also takes `operator-dispatch` and `planner` (AISDLC-1104): the session is stopped
 * and started with its recorded model, mode and env, inflight manifests stay on the board, and
 * for dispatch the reconcile scheduler and webhook receiver are re-registered. `restartAll`
 * restarts dispatch and every idle executor, deferring busy executors to their task boundary.
 * `register` applies to executors only. Any roster session may run `restart`
 * (only dispatch may run `register`); the CLI runs the caller guard before calling in here.
 * A per-session lock (AISDLC-1110) lets any roster session or the operator restart, refusing a second caller.
 */

import { readInflightManifest, releaseInflight } from '../dispatch/board.js';
import { createSystemIdentity } from './caller-identity.js';
import { writeHandoff } from './handoff.js';
import { appendRotationLog, checkHandoffProof } from './handoff-proof.js';
import { readRotateRequest } from './rotate-request.js';
import {
  pendingOperatorQuestion,
  recordDyingTranscript,
  resolveTranscriptSource,
} from './transcript-recall.js';
import { stopSessionWindow } from './down.js';
import { listInflight } from './inflight.js';
import { loadoutDeps, readSessionsSection, resolveLoadout, sameLoadout } from './loadout.js';
import { schedulerDown, schedulerUp } from './reconcile-scheduler.js';
import { readSessionRegistry } from './registry.js';
import { recordHandoffWritten } from './stale-handoff.js';
import {
  defaultProjectForBoard,
  isLegacyLayoutEntry,
  readRosterChecked,
  writeRoster,
} from './roster.js';
import { readNvmrc } from './node-pin.js';
import { acquireRestartLock } from './restart-lock.js';
import { ownershipRefusal, paneInfo, paneStartCommand, windowLive } from './tmux.js';
import type { HierarchyDeps, HierarchyRole, Roster, RosterEntry } from './types.js';
import {
  defaultIsAlive,
  hasLaunchEnv,
  atRepositoryRoot,
  launchSession,
  recordCliBin,
  resolveProfile,
  ROLE_PROMPT,
  withProfile,
} from './up.js';
import {
  logNoFeed,
  NO_FEED_LINE,
  carriedFeed,
  readState as readWebhookState,
  webhookDown,
  webhookUp,
  waitPortReleased,
} from './webhook.js';
import { resolveWebhookSecret } from './webhook-secret.js';
import { restartModel } from './model-fallback.js';
import { assertModel, assertPermissionMode, splitSessionName } from './validate.js';

/** Options for `restart`. */
export interface RestartOptions {
  /** Roster name, tmux window or unqualified name (`executor-beta`) of the executor. */
  session: string;
  /** Wait for the task the executor holds to finish instead of refusing. */
  afterTask?: boolean;
  /** Longest wait for `afterTask`, in seconds (default 1500). */
  waitSec?: number;
  /** Roster name of the calling session; restarting it would kill this very command. */
  callerName?: string;
  /**
   * The operator's explicit `--force` (AISDLC-1150, AISDLC-1448): restart a busy session, or a
   * planner or rotating executor whose handoff is unproven. Logged as such in `rotation.log`.
   */
  force?: boolean;
  /** Who takes the restart lock (default `callerName`, else `operator`). */
  lockHolder?: string;
  /** `restart --all` already restarted the scheduler and receiver; skip the dispatch re-register. */
  servicesHandled?: boolean;
}

/** The roster fields a restart or register changes. */
interface Snapshot {
  pid: number;
  startedAt: string;
  paneId: string;
}

/** Result of `restart` and `register`. */
export interface RestartResult {
  name: string;
  before: Snapshot;
  after: Snapshot;
  /** `register` found the roster already correct and wrote nothing. */
  unchanged?: boolean;
  /** Task the executor held that `--after-task` waited for. */
  waitedFor?: string;
  /** Handoff file written just before the stop (planner, dispatch; AISDLC-1150). */
  handoff?: string;
  /** The handoff could not be written; only a `--force` restart goes ahead then. */
  handoffError?: string;
  /** Transcript of the stopped session, recorded as the next session's archived copy (AISDLC-1448). */
  dyingTranscript?: string;
  /** Task the executor claimed in the instant before the stop; returned to `queue/`. */
  requeued?: string;
}

/** Seconds `--after-task` waits for a task boundary unless `waitSec` is given. */
export const DEFAULT_AFTER_TASK_WAIT_SEC = 1500;
const AFTER_TASK_POLL_MS = 5000;

function snapshot(entry: RosterEntry): Snapshot {
  return { pid: entry.pid, startedAt: entry.startedAt, paneId: entry.paneId };
}

/** The roster entry a name selects, which must be a modern-layout executor (any role for `restart`). */
function selectExecutor(
  roster: Roster,
  session: string,
  verb: string,
  anyRole = false,
): RosterEntry {
  const entry = roster.sessions.find(
    (e) =>
      e.name === session ||
      e.tmuxWindow === session ||
      splitSessionName(e.tmuxWindow)?.bare === session,
  );
  if (!entry) {
    throw new Error(
      `no session named '${session}' in the roster; run cli-hierarchy status for the names, or cli-hierarchy up to start it`,
    );
  }
  if (!anyRole && entry.role !== 'executor') {
    throw new Error(
      `refusing to ${verb} '${entry.name}': ${verb} applies to executors only (this is the ${entry.role} session). To refresh it run cli-hierarchy down --role ${entry.name}, then cli-hierarchy up`,
    );
  }
  if (isLegacyLayoutEntry(entry)) {
    throw new Error(
      `refusing to ${verb} '${entry.name}': the roster uses the old single-session layout; run cli-hierarchy down, then cli-hierarchy up`,
    );
  }
  return entry;
}

/**
 * Replace (or, with `next` null, drop) the one roster entry named `name`, taking every
 * other entry from a fresh read so a change made during a long wait is not lost.
 */
function replaceEntry(deps: HierarchyDeps, name: string, next: RosterEntry | null): void {
  const { roster } = readRosterChecked(deps.boardDir);
  const kept = roster.sessions.map((e) => (e.name === name ? next : e));
  if (next && !roster.sessions.some((e) => e.name === name)) kept.push(next);
  writeRoster(deps.boardDir, {
    ...roster,
    sessions: kept.filter((e): e is RosterEntry => e !== null),
  });
}

/**
 * AISDLC-1258: after the roster write, read it back and compare with the new tmux window.
 * @throws naming each field that disagrees, so a stale pane never survives silently.
 */
function verifyRestarted(deps: HierarchyDeps, next: RosterEntry): void {
  const recorded = readRosterChecked(deps.boardDir).roster.sessions.find(
    (e) => e.name === next.name,
  );
  const pane = paneInfo(deps.run, next.tmuxSession, next.tmuxWindow);
  const problems: string[] = [];
  if (!recorded) problems.push('the entry is missing from the roster');
  else {
    if (!pane.paneId) problems.push('the new tmux pane cannot be read');
    else if (recorded.paneId !== pane.paneId) {
      problems.push(`paneId ${recorded.paneId || '(empty)'} but the new window is ${pane.paneId}`);
    }
    if (recorded.pid !== next.pid) problems.push(`pid ${recorded.pid} but started ${next.pid}`);
    if (recorded.startedAt !== next.startedAt) {
      problems.push(`startedAt ${recorded.startedAt} but started ${next.startedAt}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `restart of '${next.name}' left the roster inconsistent with its tmux window: ${problems.join('; ')}. Run cli-hierarchy register ${next.name} (executors) or cli-hierarchy down --role ${next.name} then up`,
    );
  }
}

/** True when `pid` is `ancestor` or one of its descendants. */
function isSelfOrDescendant(
  pid: number,
  ancestor: number,
  parentPid: (pid: number) => number | null,
): boolean {
  const seen = new Set<number>();
  let cur: number | null = pid;
  for (let i = 0; i < 32 && cur !== null && cur > 1 && !seen.has(cur); i++) {
    if (cur === ancestor) return true;
    seen.add(cur);
    cur = parentPid(cur);
  }
  return false;
}

/** The task the named session holds inflight, or undefined. */
export function holdsInflight(boardDir: string, name: string): string | undefined {
  for (const item of listInflight(boardDir)) {
    if (item.workerId === name || readInflightManifest(boardDir, item.taskId)?.workerId === name) {
      return item.taskId;
    }
  }
  return undefined;
}

/** Block until the executor holds no claimed task; returns the task it was waiting for. */
async function waitForTaskBoundary(
  entry: RosterEntry,
  opts: RestartOptions,
  deps: HierarchyDeps,
): Promise<string | undefined> {
  const first = holdsInflight(deps.boardDir, entry.name);
  if (!first) return undefined;
  const waitSec = opts.waitSec ?? DEFAULT_AFTER_TASK_WAIT_SEC;
  deps.log(`'${entry.name}' holds ${first}; waiting for the task boundary (--after-task)`);
  for (let i = 0; i < Math.ceil((waitSec * 1000) / AFTER_TASK_POLL_MS); i++) {
    await deps.sleep(AFTER_TASK_POLL_MS);
    if (!holdsInflight(deps.boardDir, entry.name)) return first;
  }
  throw new Error(
    `'${entry.name}' still holds ${holdsInflight(deps.boardDir, entry.name) ?? first} after ${waitSec} s; nothing was stopped. Run again with a larger --wait, or check the task with cli-hierarchy status`,
  );
}

/**
 * Stop one executor and start it again, replacing only its roster entry.
 * @throws when the target is not an executor, holds a task without `afterTask`, cannot be
 *   stopped safely, or cannot be started (the dead entry is then dropped from the roster).
 */
export async function hierarchyRestart(
  opts: RestartOptions,
  callerDeps: HierarchyDeps,
): Promise<RestartResult> {
  // AISDLC-1805: resolved before anything is stopped.
  const deps = atRepositoryRoot(callerDeps, 'restart');
  const { roster } = readRosterChecked(deps.boardDir);
  const entry = selectExecutor(roster, opts.session, 'restart', true);
  assertModel(entry.model, 'the roster model');
  assertPermissionMode(entry.permissionMode);
  // AISDLC-1740: a bad loadout is found before anything is stopped.
  resolveLoadout(loadoutDeps(deps), entry.role);
  if (opts.callerName && opts.callerName === entry.name) {
    throw new Error(
      `refusing to restart '${entry.name}': it is the calling session, and stopping it would kill this command before the new window starts. Ask another session (the planner for dispatch, dispatch for the planner) to run cli-hierarchy restart ${entry.name}`,
    );
  }
  // AISDLC-1448: a session waiting on an operator question counts as busy.
  const transcript = resolveTranscriptSource(deps, entry.role, entry.name);
  const asking = entry.role !== 'operator-dispatch' && pendingOperatorQuestion(transcript.file);
  if (!opts.force && asking) {
    throw new Error(
      `refusing to restart '${entry.name}': it is waiting on an operator question (AskUserQuestion has no answer yet). It rotates after the answer; pass --force to restart anyway`,
    );
  }
  // AISDLC-1448: a planner, or an executor with a rotation request, is never killed before its handoff is proven.
  const request = readRotateRequest(deps.boardDir, entry.name);
  const gated = entry.role === 'planner' || (entry.role === 'executor' && request !== undefined);
  if (gated && !opts.force) {
    if (!request) {
      throw new Error(
        `refusing to restart '${entry.name}': no rotation request is recorded, so its handoff cannot be proven written. Ask it to rotate with cli-hierarchy clear ${entry.name}, or the operator may pass --force (its unrecorded state is lost)`,
      );
    }
    const proof = checkHandoffProof(entry.role, entry.name, request.at, {
      boardDir: deps.boardDir,
      now: deps.now,
    });
    if (!proof.proven) {
      throw new Error(
        `refusing to restart '${entry.name}': its handoff is unproven (${proof.reason}). Ask it to write its RESUME HERE block, or the operator may pass --force (its unrecorded state is lost)`,
      );
    }
  }
  // Refusals above take no lock, so the operator's --force is never locked out by one.
  acquireRestartLock(
    deps.boardDir,
    entry.name,
    opts.lockHolder ?? opts.callerName ?? 'operator',
    deps.now(),
  );

  if (gated && opts.force) {
    const line = `forced restart of '${entry.name}' by operator (--force): handoff proof not checked`;
    deps.log(line);
    appendRotationLog(deps.boardDir, deps.now(), line);
  }
  const held = entry.role === 'executor' ? holdsInflight(deps.boardDir, entry.name) : undefined;
  if (held && !opts.afterTask) {
    throw new Error(
      `refusing to restart '${entry.name}': it holds ${held}, which is still inflight. Run again with --after-task to restart at the task boundary`,
    );
  }
  if (!opts.force && (entry.role === 'planner' || entry.role === 'operator-dispatch')) {
    if (isBusy(deps, entry)) {
      throw new Error(
        `refusing to restart '${entry.name}': it is busy, and stopping it would kill its running command. Ask it to rotate at the turn boundary with cli-hierarchy clear ${entry.name}, or pass --force to restart anyway`,
      );
    }
  }
  const waitedFor =
    opts.afterTask && entry.role === 'executor'
      ? await waitForTaskBoundary(entry, opts, deps)
      : undefined;

  // Preserve state before the kill so the new session's `handoff read` reflects this moment.
  let handoff: string | undefined;
  let handoffError: string | undefined;
  if (entry.role === 'planner' || entry.role === 'operator-dispatch') {
    try {
      handoff = writeHandoff({
        role: entry.role,
        name: entry.name,
        boardDir: deps.boardDir,
        now: deps.now,
      }).file;
      // AISDLC-1466: this write covers the session up to the stop, so its successor is not stale.
      try {
        recordHandoffWritten(deps.boardDir, entry.name, transcript, deps.now());
      } catch (err) {
        deps.log(`warning: handoff write not recorded: ${(err as Error).message}`);
      }
    } catch (err) {
      handoffError = err instanceof Error ? err.message : String(err);
      // AISDLC-1448: a failed write blocks the restart; only the operator's --force goes ahead.
      if (!opts.force) {
        throw new Error(
          `refusing to restart '${entry.name}': its handoff could not be written (${handoffError}). Nothing was stopped; fix the board, or the operator may pass --force`,
          { cause: err },
        );
      }
      deps.log(`warning: handoff not written before the forced restart: ${handoffError}`);
    }
  }
  // AISDLC-1448: on every restart, forced or not, the dying transcript becomes the archived copy.
  let dyingTranscript: string | undefined;
  try {
    dyingTranscript = recordDyingTranscript(
      deps.boardDir,
      entry.name,
      transcript,
      deps.now(),
    )?.file;
  } catch (err) {
    deps.log(`warning: dying transcript not recorded: ${(err as Error).message}`);
  }

  const stop = await stopSessionWindow(entry, deps);
  if ('refused' in stop) {
    throw new Error(
      `refusing to restart '${entry.name}': ${stop.refused}. Nothing was stopped; fix the session, or run cli-hierarchy down --role ${entry.name} then cli-hierarchy up`,
    );
  }

  // A manifest claimed after the last check above would be stranded by the stop.
  const stranded = listInflight(deps.boardDir).find((i) => i.workerId === entry.name);
  const requeued =
    stranded && releaseInflight(deps.boardDir, stranded.taskId) ? stranded.taskId : undefined;
  if (requeued) deps.log(`returned ${requeued} to the queue`);

  const project = entry.project ?? defaultProjectForBoard(deps.boardDir);
  const warnings: string[] = [];
  const others = roster.sessions.filter((e) => e !== entry);
  const relaunch = restartModel(entry.role, entry.model, deps);
  if (relaunch.line) deps.log(relaunch.line);
  // AISDLC-1709: the new session's module must find this CLI, not the one an earlier `up` recorded.
  recordCliBin(deps);
  const launched = await launchSession(
    {
      role: entry.role,
      name: entry.tmuxWindow,
      bare: splitSessionName(entry.tmuxWindow)?.bare ?? entry.tmuxWindow,
      model: relaunch.model,
      permissionMode: entry.permissionMode,
      prompt: ROLE_PROMPT[entry.role],
      ...(entry.taskId ? { taskId: entry.taskId } : {}),
      ...(entry.launchProfile ? withProfile(resolveProfile(deps, entry.launchProfile)) : {}),
    },
    project,
    deps,
    new Set(others.map((e) => e.name)),
    warnings,
    readNvmrc(deps.cwd),
  );
  if ('failure' in launched) {
    // The old process is gone; do not leave its dead pid in the roster.
    replaceEntry(deps, entry.name, null);
    throw new Error(
      `${launched.failure}; '${entry.name}' was stopped and dropped from the roster. Run cli-hierarchy up to start it again`,
    );
  }
  const next: RosterEntry = entry.taskId
    ? { ...launched.entry, taskId: entry.taskId }
    : launched.entry;
  replaceEntry(deps, entry.name, next);
  verifyRestarted(deps, next);
  deps.emit?.({
    type: 'HierarchySessionStarted',
    sessionName: next.name,
    sessionRole: next.role,
    sessionModel: next.model,
    sessionPermissionMode: next.permissionMode,
  });
  for (const w of warnings) deps.log(`warning: ${w}`);
  if (next.role === 'operator-dispatch' && !opts.servicesHandled) reRegisterDispatchServices(deps);
  deps.log(
    `restarted ${next.role} '${next.tmuxWindow}'${stop.forced ? ' (window closed after no exit)' : ''}; pid ${entry.pid} -> ${next.pid}`,
  );
  return {
    name: next.name,
    before: snapshot(entry),
    after: snapshot(next),
    ...(waitedFor ? { waitedFor } : {}),
    ...(requeued ? { requeued } : {}),
    ...(handoff ? { handoff } : {}),
    ...(handoffError ? { handoffError } : {}),
    ...(dyingTranscript ? { dyingTranscript } : {}),
  };
}

/** True when the harness registry reports the roster entry's session busy (a turn is running). */
export function isBusy(deps: HierarchyDeps, entry: RosterEntry): boolean {
  const registry = readSessionRegistry(deps.registryDir);
  const live =
    registry.find((r) => r.name === entry.name) ??
    registry.find((r) => r.pid === entry.pid && entry.pid > 0);
  return live?.status === 'busy';
}

/**
 * Block until the harness registry no longer reports the session busy (AISDLC-1520), so
 * `restart --all` never needs `force` for dispatch. Nothing is stopped when the wait runs out.
 * @throws when the session is still busy after `waitSec`.
 */
async function waitForIdle(
  entry: RosterEntry,
  waitSec: number,
  deps: HierarchyDeps,
): Promise<void> {
  if (!isBusy(deps, entry)) return;
  deps.log(`'${entry.name}' is busy; waiting for it to become idle (up to ${waitSec} s)`);
  for (let i = 0; i < Math.ceil((waitSec * 1000) / AFTER_TASK_POLL_MS); i++) {
    await deps.sleep(AFTER_TASK_POLL_MS);
    if (!isBusy(deps, entry)) return;
  }
  throw new Error(
    `'${entry.name}' was still busy after ${waitSec} s; nothing was stopped. Run again with a larger --wait, or check it with cli-hierarchy status`,
  );
}

/** A secret, or a secret file that `webhookUp` refuses with a message. */
function hasWebhookSecret(deps: HierarchyDeps): boolean {
  const r = resolveWebhookSecret(deps);
  return !!(r.secret || r.refusal);
}

/** After a dispatch restart: make sure the reconcile scheduler and, when there is a secret, the webhook receiver run. */
function reRegisterDispatchServices(deps: HierarchyDeps): void {
  try {
    schedulerUp(deps, deps.spawnScheduler);
  } catch (err) {
    deps.log(`warning: reconcile scheduler not started: ${(err as Error).message}`);
  }
  if (hasWebhookSecret(deps)) {
    try {
      webhookUp(deps);
      logNoFeed(deps);
    } catch (err) {
      deps.log(`warning: webhook receiver not started: ${(err as Error).message}`);
    }
  }
}

/** Stop and start the reconcile scheduler so it runs the installed code (`restart` of one component). */
export function restartScheduler(deps: HierarchyDeps): void {
  schedulerDown(deps, deps.killProcess);
  schedulerUp(deps, deps.spawnScheduler);
}

/**
 * Stop and start the webhook receiver, keeping its recorded port and feed. A no-op without a secret.
 * Down removes the supervised forwarder and the state file; the recorded feed goes back into up so the
 * forwarder is reinstalled.
 */
export function restartWebhookReceiver(deps: HierarchyDeps): boolean {
  if (!hasWebhookSecret(deps)) return false;
  const recorded = readWebhookState(deps.boardDir);
  webhookDown(deps, deps.killProcess);
  // The old receiver releases its port just after SIGTERM; wait briefly, then scan from it.
  if (recorded) waitPortReleased(deps, recorded.port);
  webhookUp(deps, undefined, undefined, recorded?.feed ? carriedFeed(recorded.feed) : undefined);
  if (!recorded?.feed) deps.log(NO_FEED_LINE);
  return true;
}

/**
 * `restart --all`: stop and start the reconcile scheduler and, when a secret is set, the webhook
 * receiver, so both run the installed code. A failure is a warning naming the process (AISDLC-1272).
 */
function restartDispatchServices(
  deps: HierarchyDeps,
  onError: (name: string, error: string) => void = () => {},
): void {
  try {
    restartScheduler(deps);
  } catch (err) {
    deps.log(`warning: reconcile scheduler not restarted: ${(err as Error).message}`);
    onError('reconcile scheduler', (err as Error).message);
  }
  try {
    restartWebhookReceiver(deps);
  } catch (err) {
    deps.log(`warning: webhook receiver not restarted: ${(err as Error).message}`);
    onError('webhook receiver', (err as Error).message);
  }
}

/** Result of `restart --all`. */
export interface RestartAllResult {
  restarted: RestartResult[];
  /** Busy executors restarted at their task boundary (waited for, as `--after-task` does). */
  deferred: string[];
  failed: { name: string; error: string }[];
  /**
   * Sessions left alone: the calling session (bare name), or the planner under
   * `--include-planner` when a restart rule is not met (`<name>: <reason>`; AISDLC-1521).
   */
  skipped: string[];
}

/**
 * Restart dispatch and every executor: dispatch first (waiting for a busy dispatch session to
 * go idle, up to `waitSec`; never `force`), idle executors next, then each busy
 * executor at its task boundary. The planner is left alone unless `includePlanner` is set (AISDLC-1521):
 * it is then restarted last, under the rules of a plain `restart <planner>` (not busy, no pending operator
 * question, handoff proven; never `--force`), and a refused planner is named in `skipped` with the reason.
 * One failure does not stop the rest.
 */
export async function hierarchyRestartAll(
  opts: {
    waitSec?: number;
    callerName?: string;
    includePlanner?: boolean;
    /** Told when the scheduler or the receiver could not be restarted (AISDLC-1996). */
    onServiceError?: (name: string, error: string) => void;
  },
  deps: HierarchyDeps,
): Promise<RestartAllResult> {
  const { roster } = readRosterChecked(deps.boardDir);
  const out: RestartAllResult = { restarted: [], deferred: [], failed: [], skipped: [] };
  restartDispatchServices(deps, opts.onServiceError);
  // The calling session cannot restart itself without killing this command; leave it for another session.
  const dispatch = roster.sessions.filter((e) => {
    if (e.role !== 'operator-dispatch') return false;
    if (opts.callerName !== e.name) return true;
    out.skipped.push(e.name);
    deps.log(
      `skipped '${e.name}': it is the calling session; ask the planner to run cli-hierarchy restart ${e.name}`,
    );
    return false;
  });
  const executors = roster.sessions.filter((e) => e.role === 'executor');
  const busy = executors.filter((e) => holdsInflight(deps.boardDir, e.name));
  const idle = executors.filter((e) => !busy.includes(e));
  const planners = opts.includePlanner
    ? roster.sessions.filter((e) => {
        if (e.role !== 'planner') return false;
        if (opts.callerName !== e.name) return true;
        out.skipped.push(e.name);
        deps.log(
          `skipped '${e.name}': it is the calling session; ask dispatch to run cli-hierarchy restart ${e.name}`,
        );
        return false;
      })
    : [];
  const plan: [RosterEntry, boolean][] = [
    ...dispatch.map((e): [RosterEntry, boolean] => [e, false]),
    ...idle.map((e): [RosterEntry, boolean] => [e, false]),
    ...busy.map((e): [RosterEntry, boolean] => [e, true]),
    ...planners.map((e): [RosterEntry, boolean] => [e, false]),
  ];
  for (const [entry, defer] of plan) {
    try {
      if (entry.role === 'operator-dispatch') {
        await waitForIdle(entry, opts.waitSec ?? DEFAULT_AFTER_TASK_WAIT_SEC, deps);
      }
      const r = await hierarchyRestart(
        {
          session: entry.name,
          afterTask: defer,
          servicesHandled: true,
          ...(opts.waitSec === undefined ? {} : { waitSec: opts.waitSec }),
        },
        deps,
      );
      out.restarted.push(r);
      if (defer) out.deferred.push(entry.name);
    } catch (err) {
      const message = (err as Error).message;
      // A planner refused by a restart rule (busy, pending question, unproven handoff) stays running.
      if (entry.role === 'planner' && message.startsWith('refusing to restart')) {
        out.skipped.push(`${entry.name}: ${message}`);
        deps.log(`skipped '${entry.name}': ${message}`);
        continue;
      }
      out.failed.push({ name: entry.name, error: message });
    }
  }
  return out;
}

/** Sessions of `role` started with a loadout other than the configured one. */
export function staleLoadoutSessions(deps: HierarchyDeps, role: HierarchyRole): RosterEntry[] {
  const wanted = readSessionsSection(deps.boardDir)[role];
  return readRosterChecked(deps.boardDir).roster.sessions.filter(
    (e) => e.role === role && !sameLoadout(e.loadout, wanted),
  );
}

/**
 * `loadout set --apply` (AISDLC-1740): restart every session of `role` that runs an old loadout,
 * idle ones first. A busy one (a turn running, or a claimed task) is waited for, up to `waitSec`;
 * it is never interrupted and never forced. The restart rules of `restart` apply to each.
 */
export async function hierarchyApplyLoadout(
  role: HierarchyRole,
  opts: { waitSec?: number; callerName?: string; only?: string },
  deps: HierarchyDeps,
): Promise<RestartAllResult> {
  const out: RestartAllResult = { restarted: [], deferred: [], failed: [], skipped: [] };
  const busy = (e: RosterEntry): boolean =>
    isBusy(deps, e) || holdsInflight(deps.boardDir, e.name) !== undefined;
  const stale = staleLoadoutSessions(deps, role).filter((e) => {
    if (opts.only !== undefined && e.name !== opts.only) return false;
    if (opts.callerName !== e.name) return true;
    out.skipped.push(`${e.name}: it is the calling session; restart it from another session`);
    return false;
  });
  const idle = stale.filter((e) => !busy(e));
  const waitSec = opts.waitSec ?? DEFAULT_AFTER_TASK_WAIT_SEC;
  for (const entry of [...idle, ...stale.filter((e) => !idle.includes(e))]) {
    try {
      const deferred = busy(entry);
      if (deferred) {
        deps.log(`'${entry.name}' is busy; restarting it at its task boundary`);
        for (let i = 0; busy(entry); i++) {
          if (i >= Math.ceil((waitSec * 1000) / AFTER_TASK_POLL_MS)) {
            throw new Error(
              `'${entry.name}' was still busy after ${waitSec} s; nothing was stopped. Run again with --apply and a larger --wait`,
            );
          }
          await deps.sleep(AFTER_TASK_POLL_MS);
        }
      }
      if (!readRosterChecked(deps.boardDir).roster.sessions.some((e) => e.name === entry.name)) {
        out.skipped.push(`${entry.name}: it ended while waiting`);
        continue;
      }
      out.restarted.push(
        await hierarchyRestart({ session: entry.name, afterTask: true, waitSec }, deps),
      );
      if (deferred) out.deferred.push(entry.name);
    } catch (err) {
      const message = (err as Error).message;
      if (message.startsWith('refusing to restart')) out.skipped.push(`${entry.name}: ${message}`);
      else out.failed.push({ name: entry.name, error: message });
    }
  }
  return out;
}

/**
 * Re-record an executor whose process was restarted by hand, after checking that the tmux
 * pane is ours and a live harness session of that name exists.
 * @throws with the failed check and the next step.
 */
export function hierarchyRegister(opts: { session: string }, deps: HierarchyDeps): RestartResult {
  const { roster } = readRosterChecked(deps.boardDir);
  const entry = selectExecutor(roster, opts.session, 'register');
  const refuse = (why: string, next: string): never => {
    throw new Error(`refusing to register '${entry.name}': ${why}. ${next}`);
  };
  const restartHint = `Start it with cli-hierarchy restart ${entry.name}`;

  if (!windowLive(deps.run, entry.tmuxSession, entry.tmuxWindow)) {
    return refuse(`its tmux window '${entry.tmuxWindow}' is not open`, restartHint);
  }
  const unowned = ownershipRefusal(deps.run, entry);
  if (unowned) return refuse(unowned, restartHint);
  const pane = paneInfo(deps.run, entry.tmuxSession, entry.tmuxWindow);
  if (!pane.paneId) return refuse('its tmux pane cannot be read', restartHint);
  const command = paneStartCommand(deps.run, entry.tmuxSession, entry.tmuxWindow);
  if (!hasLaunchEnv(command, entry.tmuxWindow, entry.role)) {
    return refuse(
      "the pane's command does not carry this session's AI_SDLC_HIERARCHY_SESSION and AI_SDLC_HIERARCHY_ROLE",
      restartHint,
    );
  }
  const isAlive = deps.isAlive ?? defaultIsAlive;
  const live = readSessionRegistry(deps.registryDir)
    .filter(
      (s) =>
        (s.name === entry.name || s.name === entry.tmuxWindow) &&
        isAlive(s.pid) &&
        (s.cwd === undefined || s.cwd === deps.cwd),
    )
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  if (!live) {
    return refuse(
      `no live harness session is registered as '${entry.name}'`,
      `Wait for it to start, or run cli-hierarchy restart ${entry.name}`,
    );
  }
  if (roster.sessions.some((e) => e !== entry && e.pid === live.pid)) {
    return refuse(
      `pid ${live.pid} already belongs to another roster entry`,
      'Check cli-hierarchy status',
    );
  }
  const parentPid = deps.parentPid ?? createSystemIdentity(deps.boardDir).parentPid;
  if (!pane.panePid || !isSelfOrDescendant(live.pid, pane.panePid, parentPid)) {
    return refuse(
      `pid ${live.pid} is not the tmux pane's process (pid ${pane.panePid}) or one of its descendants`,
      restartHint,
    );
  }
  if (live.pid === entry.pid && pane.paneId === entry.paneId && entry.status === 'running') {
    deps.log(`'${entry.name}' is already registered (pid ${entry.pid}); nothing changed`);
    return { name: entry.name, before: snapshot(entry), after: snapshot(entry), unchanged: true };
  }
  const next: RosterEntry = {
    ...entry,
    pid: live.pid,
    paneId: pane.paneId,
    startedAt:
      live.startedAt > 0 ? new Date(live.startedAt).toISOString() : deps.now().toISOString(),
    status: 'running',
  };
  replaceEntry(deps, entry.name, next);
  deps.log(`registered executor '${next.tmuxWindow}'; pid ${entry.pid} -> ${next.pid}`);
  return { name: next.name, before: snapshot(entry), after: snapshot(next) };
}
