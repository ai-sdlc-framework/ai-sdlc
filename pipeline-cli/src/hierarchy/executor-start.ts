/**
 * `cli-hierarchy executor-start`: everything an executor does before it has a
 * task, in one deterministic call that costs no model calls while it waits.
 *
 *  1. Identify the session: the nearest ancestor process that is a running,
 *     claude-process roster entry, and it must be an executor. The name is used
 *     exactly as the roster has it.
 *  2. Check the working directory is the repository of the roster's project.
 *  3. When the board is held (`cli-hierarchy hold`), print the reason and claim nothing.
 *     Otherwise claim the next eligible task under that name, once and without waiting: the
 *     hierarchy hooks module wakes an idle executor on an enqueue message (RFC-0058, AISDLC-1034).
 *     The board claim is the authority (RFC-0051): no sender flag and no start token.
 *  4. Write `inflight/<task>.state.json` naming the worker, before returning and so
 *     before any model call: the lease-push hook binds an executor to its task by
 *     that heartbeat, so it must hold from the first push. A write failure throws.
 *  Under `AI_SDLC_EXECUTOR_TASK=<id>` (a spawned executor, RFC-0059) step 3 claims exactly that
 *  task and never polls: `--wait` is refused. A task already in `done/`, or only in `retired/` as
 *  landed (AISDLC-1836), returns `finished`, and a
 *  queued one that is not eligible, or a held board, returns `held` (AISDLC-1689); both are
 *  ordinary results, not errors. A task inflight elsewhere, in `failed/` or not on the board
 *  exits non-zero with the reason.
 *  5. Run the lease-push preflight (AISDLC-798) on the new claim and print what the
 *     PreToolUse hook would refuse later (missing launch env, a second claim, a missing
 *     heartbeat), so a misconfigured executor is caught at claim time.
 *
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { now } from '../clock.js';
import {
  boardStateOf,
  claimNext,
  listBoard,
  loadEligibilityContext,
  writeHeartbeat,
} from '../dispatch/board.js';
import { claimWithWait } from '../dispatch/claim-wait.js';
import { isRetiredLanded } from '../dispatch/retire-landed.js';
import { changedPathsOf, PARENT_DIRTY_CAUSE, parentDirtyMessage } from '../steps/parent-dirty.js';
import { formatResumeFeedback } from '../dispatch/resume.js';
import type { DispatchManifest, WorkerKind } from '../dispatch/types.js';
import { resolveCaller, type IdentityDeps } from './caller-identity.js';
import { claimPreflight, type LeasePreflight } from './lease-preflight.js';
import { readHold } from './hold.js';
import { readModuleHealth } from './module-health.js';
import { checkRepoMatch, rosterProject } from './peer-guard.js';
import { readRosterChecked } from './roster.js';
import { readStartRecord, writeStartRecord } from './start-record.js';
import { isValidTaskId } from './validate.js';
import type { GitRunner } from './trusted-root.js';
import { createPlannerSend } from './watchdog-notify.js';

/** Seconds an idle executor hibernates when it cannot clear itself (`emptyQueueHibernateSec`). */
export const DEFAULT_EMPTY_QUEUE_HIBERNATE_SEC = 1800;

/** Inputs of {@link executorStart}. */
export interface ExecutorStartOptions {
  boardDir: string;
  cwd: string;
  /** `--wait <sec>`: refused (AISDLC-1065) unless this session has a loaded hooks-module heartbeat. */
  waitSec?: number;
}

/** A second idle `executor-start` inside this window, with no new enqueue, is a repeat. */
export const REPEAT_WINDOW_MS = 60_000;

function queueSignature(boardDir: string): string {
  try {
    return readdirSync(path.join(boardDir, 'queue')).sort().join('|');
  } catch {
    return '';
  }
}

function lastIdleStart(boardDir: string, name: string): { at: number; queue: string } | undefined {
  const r = readStartRecord(boardDir, name);
  const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
  if (Number.isNaN(at) || typeof r.queue !== 'string') return undefined;
  return { at, queue: r.queue };
}

function recordStart(boardDir: string, name: string, idle: boolean, queue: string): void {
  writeStartRecord(boardDir, name, idle ? { at: now().toISOString(), queue } : {});
}

/**
 * True when the pinned task has finished: it is in `done/`, its queued manifest has landed, or
 * it is on the board only as a `retired/` record of a landed task.
 */
function isFinished(boardDir: string, taskId: string): boolean {
  const state = boardStateOf(boardDir, taskId);
  if (state === 'done') return true;
  if (state === undefined) return isRetiredLanded(boardDir, taskId);
  return state === 'queue' && loadEligibilityContext(boardDir).doneTaskIds.has(taskId);
}

/** Why a task that is queued (or parked in `blocked/`) cannot be claimed now; undefined otherwise. */
function waitingReason(boardDir: string, taskId: string): string | undefined {
  const state = boardStateOf(boardDir, taskId);
  if (state !== 'queue' && state !== 'blocked') return undefined;
  const reason = listBoard(boardDir, now).find(
    (e) => e.taskId === taskId && e.state === state,
  )?.reason;
  if (reason) return reason;
  return state === 'blocked'
    ? 'parked in blocked/'
    : 'not claimable by this session now (worker kind or budget floor)';
}

/** One marker per dirty file set the planner was told about (AISDLC-1678). */
export const PARENT_DIRTY_NOTICE_DIR = 'parent-dirty-notices';

/**
 * Queue one line to the running planner naming the dirty files, once per file set: the marker is the state,
 * so nothing is timed. Returns false when nothing could be queued, so the next call tries again.
 */
function reportDirtyParent(
  boardDir: string,
  files: readonly string[],
  log: ((line: string) => void) | undefined,
): boolean {
  const sorted = [...files].sort();
  const key = createHash('sha256').update(sorted.join('\n')).digest('hex').slice(0, 16);
  const dir = path.join(boardDir, PARENT_DIRTY_NOTICE_DIR);
  const marker = path.join(dir, key);
  try {
    mkdirSync(dir, { recursive: true });
    for (const other of readdirSync(dir)) {
      if (other !== key) rmSync(path.join(dir, other), { force: true });
    }
    try {
      // Exclusive create: of executors calling at once, one queues.
      writeFileSync(marker, sorted.join('\n'), { flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return true;
      throw err;
    }
    createPlannerSend(
      boardDir,
      now(),
    )(`[executor] PARENT DIRTY (${PARENT_DIRTY_CAUSE}): ${parentDirtyMessage(sorted)}`);
    return true;
  } catch (err) {
    log?.(
      `[executor] nothing queued for the planner about the dirty parent: ${err instanceof Error ? err.message : String(err)}`,
    );
    try {
      rmSync(marker, { force: true });
    } catch {
      // The refusal must stand whatever the board does.
    }
    return false;
  }
}

/** The parent was seen clean: the same file set is news again. */
function forgetDirtyParent(boardDir: string): void {
  try {
    rmSync(path.join(boardDir, PARENT_DIRTY_NOTICE_DIR), { recursive: true, force: true });
  } catch {
    // Advisory: a failure here must never block a claim.
  }
}

/** Tracked changes of the parent; undefined when git cannot say, which is not the same as clean. */
function gitParentChanges(cwd: string): string[] | undefined {
  try {
    const out = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    });
    return changedPathsOf(out);
  } catch {
    return undefined;
  }
}

/** Collaborators; every one is replaceable in tests. */
export interface ExecutorStartDeps {
  identity: IdentityDeps;
  repoGit?: GitRunner;
  /** Replaces the claim (tests). */
  claim?: typeof claimWithWait;
  /** Replaces the heartbeat write (tests). */
  heartbeat?: typeof writeHeartbeat;
  /** Replaces the lease-push preflight (tests). */
  preflight?: typeof claimPreflight;
  /** Tracked files changed in the parent checkout (default: `git status`); empty when clean, undefined when unreadable. */
  parentChanges?: (cwd: string) => string[] | undefined;
  /** The session env the hook would see (default process.env). */
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
}

/** What {@link executorStart} found. */
export interface ExecutorStartResult {
  name: string;
  project: string;
  /** The dispatch session's roster name, or '' when there is none. */
  dispatch: string;
  /** The claimed task, or null when nothing is eligible or the board is held. */
  taskId: string | null;
  /** Why nothing was claimed: the board hold (AISDLC-899), a dirty parent, or a pinned task's wait. */
  held?: string;
  /** True when the pinned task of this executor is already finished (AISDLC-1689). */
  finished?: boolean;
  /** True when this idle session called again within a minute with no new enqueue (AISDLC-1065). */
  repeat?: boolean;
  manifest?: DispatchManifest;
  /** The lease-push preflight of the claim; absent when nothing was claimed. */
  leasePreflight?: LeasePreflight;
}

/**
 * @throws when this session is not a running executor of the roster, the roster
 *   is unusable, or the working directory is not the project's repository.
 */
export async function executorStart(
  opts: ExecutorStartOptions,
  deps: ExecutorStartDeps,
): Promise<ExecutorStartResult> {
  const self = resolveCaller(deps.identity);
  if (!self || self.role !== 'executor') {
    throw new Error('this session is not a running executor in the roster');
  }
  const pinned = (deps.env ?? process.env).AI_SDLC_EXECUTOR_TASK;
  if (pinned !== undefined && pinned !== '') {
    if (!isValidTaskId(pinned)) {
      throw new Error(`AI_SDLC_EXECUTOR_TASK '${pinned}' is not a valid task id`);
    }
    if (opts.waitSec !== undefined && opts.waitSec > 0) {
      throw new Error(
        `--wait ${opts.waitSec} refused: this executor was spawned for ${pinned} (AI_SDLC_EXECUTOR_TASK) and claims once without polling`,
      );
    }
  }
  if (opts.waitSec !== undefined && opts.waitSec > 0) {
    const health = readModuleHealth(opts.boardDir, { name: self.name, role: self.role }, now());
    if (health.state !== 'loaded') {
      throw new Error(
        `--wait ${opts.waitSec} refused: this session has no hooks-module heartbeat, and waiting in a model turn is pure cost; end the turn with '[executor] idle' (AISDLC-1065)`,
      );
    }
  }
  const { roster } = readRosterChecked(opts.boardDir);
  const dispatch =
    roster.sessions.find((s) => s.role === 'operator-dispatch' && s.status === 'running')?.name ??
    '';
  const project = rosterProject(roster.sessions);
  if (!project.ok) throw new Error(project.reason);
  const repo = checkRepoMatch({
    cwd: opts.cwd,
    boardDir: opts.boardDir,
    project: project.project,
    ...(deps.repoGit ? { git: deps.repoGit } : {}),
  });
  if (!repo.ok) throw new Error(repo.reason);
  // The identity line is how `cli-hierarchy clear` sees an executor report back.
  deps.log?.(
    `[executor] I am '${self.name}' (project '${project.project}'); dispatch session is '${dispatch || 'none'}'`,
  );
  const pinnedTask = pinned !== undefined && pinned !== '' ? pinned : undefined;
  const queue = queueSignature(opts.boardDir);
  const last = pinnedTask ? undefined : lastIdleStart(opts.boardDir, self.name);
  if (last && now().getTime() - last.at < REPEAT_WINDOW_MS && last.queue === queue) {
    deps.log?.('[executor] already idle; stop the turn');
    return { name: self.name, project: project.project, dispatch, taskId: null, repeat: true };
  }
  const idle = { name: self.name, project: project.project, dispatch, taskId: null };
  const waitFor = (taskId: string, reason: string): ExecutorStartResult => {
    writeStartRecord(opts.boardDir, self.name, { at: now().toISOString(), waiting: taskId });
    deps.log?.(`[executor] WAITING for ${taskId}: ${reason}`);
    return { ...idle, held: reason };
  };
  if (pinnedTask && isFinished(opts.boardDir, pinnedTask)) {
    writeStartRecord(opts.boardDir, self.name, {
      at: now().toISOString(),
      finished: pinnedTask,
    });
    deps.log?.(`[executor] FINISHED: ${pinnedTask} is done; not claiming.`);
    return { ...idle, finished: true };
  }
  const hold = readHold(opts.boardDir);
  if (hold && pinnedTask) {
    if (waitingReason(opts.boardDir, pinnedTask) === undefined) {
      throw new Error(`cannot claim ${pinnedTask}: the board is held: ${hold.reason}`);
    }
    return waitFor(pinnedTask, hold.reason);
  }
  if (hold) {
    recordStart(opts.boardDir, self.name, true, queue);
    deps.log?.(`[executor] BOARD HELD: ${hold.reason} (since ${hold.since}); not claiming.`);
    return { name: self.name, project: project.project, dispatch, taskId: null, held: hold.reason };
  }
  // A dirty parent refuses every claim at Step 0: tell this pane and the planner, and claim nothing.
  const dirty = (deps.parentChanges ?? gitParentChanges)(opts.cwd);
  if (dirty?.length === 0) forgetDirtyParent(opts.boardDir);
  if (dirty && dirty.length > 0) {
    const reason = parentDirtyMessage(dirty);
    const told = reportDirtyParent(opts.boardDir, dirty, deps.log);
    if (pinnedTask) throw new Error(`cannot claim ${pinnedTask}: ${reason}`);
    // Not idle when the planner was not told: a repeat guard would skip the retry.
    recordStart(opts.boardDir, self.name, told, queue);
    deps.log?.(`[executor] PARENT DIRTY (${PARENT_DIRTY_CAUSE}): ${reason}`);
    return { name: self.name, project: project.project, dispatch, taskId: null, held: reason };
  }
  const result = await (deps.claim ?? claimWithWait)(opts.boardDir, 'in-session-agent', {
    waitSec: 0,
    workerId: self.name,
    ...(pinnedTask
      ? {
          claim: (dir: string, kind: WorkerKind, workerId?: string) =>
            claimNext(dir, kind, undefined, {
              onlyTaskId: pinnedTask,
              ...(workerId === undefined ? {} : { workerId }),
            }),
        }
      : {}),
  });
  if (pinnedTask && !(result.claimed && result.manifest)) {
    const reason = waitingReason(opts.boardDir, pinnedTask);
    if (reason !== undefined) return waitFor(pinnedTask, reason);
    throw new Error(
      `cannot claim ${pinnedTask}: it is not in the queue or not eligible (held by another session, cooling down, blocked by a dependency or its sequence group)`,
    );
  }
  // A resumed task (AISDLC-738) carries a feedback note: surface it before the
  // executor runs the task, ahead of the final JSON line.
  if (result.claimed && result.manifest?.resume) {
    deps.log?.(
      `[executor] RESUMED TASK ${result.manifest.taskId} - feedback to address:\n${formatResumeFeedback(result.manifest.resume)}`,
    );
  }
  if (result.claimed && result.manifest) {
    const stamp = now().toISOString();
    try {
      (deps.heartbeat ?? writeHeartbeat)(opts.boardDir, {
        taskId: result.manifest.taskId,
        workerId: self.name,
        workerKind: 'in-session-agent',
        currentStep: 'claimed',
        startedAt: stamp,
        lastHeartbeat: stamp,
      });
    } catch (err) {
      throw new Error(
        `claimed ${result.manifest.taskId} but could not write its inflight heartbeat (the lease-push hook binds this session to the task by it): ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
  }
  recordStart(opts.boardDir, self.name, !(result.claimed && result.manifest), queue);
  const { traceId, previousTraceId } = result.manifest ?? {};
  if (result.claimed && traceId) {
    deps.log?.(
      `[executor] trace id ${traceId}${previousTraceId ? ` (previous run ${previousTraceId})` : ''}`,
    );
  }
  let leasePreflight: LeasePreflight | undefined;
  if (result.claimed && result.manifest) {
    leasePreflight = (deps.preflight ?? claimPreflight)(
      opts.boardDir,
      result.manifest.taskId,
      deps.env ?? process.env,
      [opts.cwd],
    );
    deps.log?.(`[executor] ${leasePreflight.message}`);
  }
  return {
    name: self.name,
    project: project.project,
    dispatch,
    taskId: result.claimed && result.manifest ? result.manifest.taskId : null,
    ...(result.claimed && result.manifest ? { manifest: result.manifest } : {}),
    ...(leasePreflight ? { leasePreflight } : {}),
  };
}
