/**
 * Liveness restarts of the gap watchdog (RFC-0064 OQ-2, AISDLC-1527): besides the four repairs of the
 * catalogue, the watchdog restarts a component whose liveness row is bad. Three components, each on
 * evidence:
 *
 * - `host` (the dispatch session): the last tick is older than three intervals or was made by the
 *   scheduler (the host missed them), or its working directory is not the project root (the stall of
 *   2026-12-03).
 * - `scheduler` (the reconcile scheduler): a recorded pid that is dead, or a recorded build that differs from
 *   the build on disk (AISDLC-1967). The build on disk must be the same as at the previous watchdog run, so a
 *   rebuild in progress restarts nothing.
 * - `webhook` (the receiver): PR activity with no delivered event while the receiver and the forwarder are
 *   alive.
 *
 * `judgment` DOWN is not a process: it is reported, never restarted.
 *
 * Rules: a restart goes through the existing `restart` code path for that one component (never `down`,
 * never `force`), keeps inflight claims, and never restarts a busy session (the gap is reported and the
 * session left). One restart per component per {@link RESTART_COOLDOWN_MS}; a component still bad after
 * {@link MAX_COMPONENT_RESTARTS} restarts is an escalation. A hold on the board does not stop these
 * restarts. Every restart is appended to `watchdog.jsonl` as `{"componentRestart": {...}}`.
 */

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { repoRootOfBoard } from '../dispatch/board.js';
import { buildIdOf } from './code-build.js';
import { readLoopState } from './dispatch-loop.js';
import { hostTickStale } from './host-liveness.js';
import { judgmentLiveness } from './judgment-liveness.js';
import { readPid, readSchedulerBuild } from './reconcile-scheduler.js';
import { readSessionRegistry } from './registry.js';
import { hierarchyRestart, isBusy, restartScheduler, restartWebhookReceiver } from './restart.js';
import { readRosterChecked } from './roster.js';
import type { HierarchyDeps } from './types.js';
import { webhookHealth, webhookStatus, type WebhookHealth } from './webhook.js';
import { WATCHDOG_LOG_FILE, watchdogLogLines } from './watchdog-log.js';

export const RESTART_COMPONENTS = ['host', 'scheduler', 'webhook'] as const;
export type RestartComponent = (typeof RESTART_COMPONENTS)[number];

/** One restart per component per this long. */
export const RESTART_COOLDOWN_MS = 30 * 60_000;
/** The build on disk as the previous watchdog run saw it, in `<board>`. */
export const WATCHDOG_BUILD_FILE = 'watchdog-build.json';
/** A component still bad after this many restarts becomes an escalation. */
export const MAX_COMPONENT_RESTARTS = 2;
/** Restarts for the same evidence inside this window count together, recovery rows between them or not. */
export const SAME_EVIDENCE_WINDOW_MS = 24 * 60 * 60_000;

export type ComponentOutcomeKind =
  'restarted' | 'failed' | 'busy' | 'cooldown' | 'escalated' | 'reported' | 'skipped';

/** What a run did about one component with a bad liveness row. */
export interface ComponentOutcome {
  component: RestartComponent | 'judgment';
  evidence: string;
  outcome: ComponentOutcomeKind;
  detail?: string;
}

/** One line of `watchdog.jsonl` about a component. */
export interface ComponentRestartRecord {
  at: string;
  component: RestartComponent;
  evidence: string;
  result: 'restarted' | 'failed' | 'escalated' | 'recovered';
  detail?: string;
}

/** What the restarts act through. The CLI wires the real ones; tests pass fakes. */
export interface ComponentActuators {
  /** True when the dispatch session is busy (a turn is running). */
  hostBusy: (name: string) => boolean;
  /** The `restart` path for the dispatch session: no `force`, no `afterTask`. */
  restartHost: (name: string) => Promise<void>;
  restartScheduler: () => void;
  /** Returns false when it left the receiver alone (no webhook secret): no restart happened. */
  restartWebhook: () => boolean | void;
}

/** The machine reads the evidence comes from; each can be replaced in tests. */
export interface ComponentReaders {
  /** Roster name of the dispatch session, or undefined when there is none. */
  hostName?: () => string | undefined;
  /** Working directory the harness registry records for the dispatch session. */
  hostCwd?: (name: string) => string | undefined;
  projectRoot?: () => string | undefined;
  webhook?: () => WebhookHealth | undefined;
  judgmentDown?: () => string | undefined;
}

function defaultHostName(deps: HierarchyDeps): string | undefined {
  try {
    return readRosterChecked(deps.boardDir).roster.sessions.find(
      (e) => e.role === 'operator-dispatch',
    )?.name;
  } catch {
    return undefined;
  }
}

function defaultHostCwd(deps: HierarchyDeps, name: string): string | undefined {
  const entry = readRosterChecked(deps.boardDir).roster.sessions.find((e) => e.name === name);
  const live = readSessionRegistry(deps.registryDir).find(
    (r) => r.name === name || (entry !== undefined && entry.pid > 0 && r.pid === entry.pid),
  );
  return live?.cwd;
}

/** The build the previous watchdog run saw on disk; undefined when none was recorded or readable. */
function readSeenBuild(boardDir: string): unknown {
  try {
    const file = path.join(boardDir, WATCHDOG_BUILD_FILE);
    return (JSON.parse(readFileSync(file, 'utf-8')) as { build?: unknown }).build;
  } catch {
    return undefined;
  }
}

/** Record what this run saw; an unreadable build records none, so the next run waits. */
function writeSeenBuild(boardDir: string, build: string | undefined): void {
  try {
    writeFileSync(path.join(boardDir, WATCHDOG_BUILD_FILE), JSON.stringify({ build }) + '\n');
  } catch {
    /* without a record the next run does not restart for the build */
  }
}

/** The components with a bad liveness row, with the evidence of each. Reads only; starts nothing. */
export function detectBadComponents(
  deps: HierarchyDeps,
  readers: ComponentReaders = {},
): { component: RestartComponent | 'judgment'; evidence: string; session?: string }[] {
  const out: { component: RestartComponent | 'judgment'; evidence: string; session?: string }[] =
    [];
  const now = deps.now();
  const isAlive =
    deps.isAlive ??
    ((pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    });

  const host = (readers.hostName ?? (() => defaultHostName(deps)))();
  if (host) {
    const root = (readers.projectRoot ?? (() => repoRootOfBoard(deps.boardDir)))();
    let cwd: string | undefined;
    try {
      cwd = (readers.hostCwd ?? ((n) => defaultHostCwd(deps, n)))(host);
    } catch {
      cwd = undefined;
    }
    if (cwd !== undefined && root !== undefined && path.resolve(cwd) !== path.resolve(root)) {
      out.push({
        component: 'host',
        session: host,
        evidence: `working directory ${cwd} is not the project root ${root}`,
      });
    } else if (
      hostTickStale(deps.boardDir, now) ||
      readLoopState(deps.boardDir).lastTickBy === 'scheduler'
    ) {
      out.push({
        component: 'host',
        session: host,
        evidence: 'the host has not ticked within three intervals',
      });
    }
  }

  const pid = readPid(deps.boardDir);
  if (pid !== undefined) {
    if (!isAlive(pid)) {
      out.push({ component: 'scheduler', evidence: `scheduler pid ${pid} is dead` });
    } else {
      const running = readSchedulerBuild(deps.boardDir);
      const onDisk = (deps.buildId ?? buildIdOf)();
      if (
        typeof running === 'string' &&
        onDisk !== undefined &&
        running !== onDisk &&
        readSeenBuild(deps.boardDir) === onDisk
      ) {
        out.push({
          component: 'scheduler',
          // No pid: restarts for the same pair of builds count together.
          evidence: `the scheduler runs build ${running}, the build on disk is ${onDisk}`,
        });
      }
    }
  }

  try {
    const health =
      readers.webhook !== undefined
        ? readers.webhook()
        : webhookStatus(deps).state === 'up'
          ? webhookHealth(deps)
          : undefined;
    const s = health?.signals;
    if (
      s &&
      s.receiver &&
      s.forwarder === 'alive' &&
      s.prActivityWithoutEvent &&
      s.hookDelivery !== 'failing'
    ) {
      out.push({
        component: 'webhook',
        evidence:
          'no event delivered although PRs changed and the receiver and forwarder are alive',
      });
    }
  } catch {
    /* an unreadable webhook is not evidence */
  }

  const j = (
    readers.judgmentDown ??
    (() => {
      const artifacts =
        deps.env['ARTIFACTS_DIR'] ??
        path.join(path.dirname(path.resolve(deps.boardDir)), 'artifacts');
      const l = judgmentLiveness(artifacts, now);
      return l.state === 'down' ? l.reason : undefined;
    })
  )();
  if (j !== undefined) out.push({ component: 'judgment', evidence: `judgment down: ${j}` });
  return out;
}

/** The records of one component, oldest first. */
function historyOf(boardDir: string, component: RestartComponent): ComponentRestartRecord[] {
  const out: ComponentRestartRecord[] = [];
  for (const line of watchdogLogLines(boardDir)) {
    if (!line.includes('"componentRestart"')) continue;
    try {
      const r = (JSON.parse(line) as { componentRestart?: ComponentRestartRecord })
        .componentRestart;
      if (r && r.component === component) out.push(r);
    } catch {
      /* a bad line contributes nothing */
    }
  }
  return out;
}

function record(boardDir: string, r: ComponentRestartRecord): void {
  appendFileSync(
    path.join(boardDir, WATCHDOG_LOG_FILE),
    JSON.stringify({ componentRestart: r }) + '\n',
  );
}

/** Restart attempts since the component was last seen good. */
function attemptsSinceGood(history: ComponentRestartRecord[]): ComponentRestartRecord[] {
  const out: ComponentRestartRecord[] = [];
  for (const r of history) {
    if (r.result === 'recovered') out.length = 0;
    else if (r.result === 'restarted' || r.result === 'failed') out.push(r);
  }
  return out;
}

/**
 * Restart every component whose liveness row is bad, under the rules in the module comment. The caller
 * passes the result to the watchdog report. Never throws: a failing restart is an outcome.
 */
export async function runComponentRestarts(
  deps: HierarchyDeps,
  actuators: ComponentActuators,
  readers: ComponentReaders = {},
  now: Date = deps.now(),
): Promise<ComponentOutcome[]> {
  const boardDir = deps.boardDir;
  const outcomes: ComponentOutcome[] = [];
  let bad: ReturnType<typeof detectBadComponents>;
  // One read per run: detection and the record for the next run see the same build.
  const onDisk = (deps.buildId ?? buildIdOf)();
  try {
    bad = detectBadComponents({ ...deps, buildId: () => onDisk }, readers);
  } catch {
    return outcomes;
  }
  writeSeenBuild(boardDir, onDisk);
  const at = now.toISOString();

  for (const component of RESTART_COMPONENTS) {
    const finding = bad.find((b) => b.component === component);
    const history = historyOf(boardDir, component);
    if (!finding) {
      const last = history.at(-1);
      if (last && last.result !== 'recovered') {
        record(boardDir, {
          at,
          component,
          evidence: 'liveness row is good again',
          result: 'recovered',
        });
      }
      continue;
    }
    const evidence = finding.evidence;
    const attempts = attemptsSinceGood(history);
    const sameEvidence = history.filter(
      (r) =>
        (r.result === 'restarted' || r.result === 'failed') &&
        r.evidence === evidence &&
        now.getTime() - Date.parse(r.at) < SAME_EVIDENCE_WINDOW_MS,
    );
    // The cooldown reads the whole history: a flapping row that recovers between restarts still waits.
    const lastAttempt = history
      .filter((r) => r.result === 'restarted' || r.result === 'failed')
      .at(-1);
    if (lastAttempt && now.getTime() - Date.parse(lastAttempt.at) < RESTART_COOLDOWN_MS) {
      outcomes.push({
        component,
        evidence,
        outcome: 'cooldown',
        detail: `restarted at ${lastAttempt.at}`,
      });
      continue;
    }
    const count = Math.max(attempts.length, sameEvidence.length);
    if (count >= MAX_COMPONENT_RESTARTS) {
      const detail = `still bad after ${count} restarts; needs a person`;
      const lastForEvidence = history
        .filter(
          (r) =>
            r.result === 'escalated' ||
            ((r.result === 'restarted' || r.result === 'failed') && r.evidence === evidence),
        )
        .at(-1);
      if (lastForEvidence?.result !== 'escalated') {
        record(boardDir, { at, component, evidence, result: 'escalated', detail });
      }
      outcomes.push({ component, evidence, outcome: 'escalated', detail });
      continue;
    }
    try {
      if (component === 'host') {
        const name = finding.session as string;
        if (actuators.hostBusy(name)) {
          outcomes.push({
            component,
            evidence,
            outcome: 'busy',
            detail: `'${name}' is busy; left running`,
          });
          continue;
        }
        await actuators.restartHost(name);
      } else if (component === 'scheduler') {
        actuators.restartScheduler();
      } else {
        if (actuators.restartWebhook() === false) {
          outcomes.push({
            component,
            evidence,
            outcome: 'skipped',
            detail: 'no webhook secret; not restarted',
          });
          continue;
        }
      }
      record(boardDir, { at, component, evidence, result: 'restarted' });
      outcomes.push({ component, evidence, outcome: 'restarted' });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      // A restart rule that refuses (busy, pending question) leaves the session alone and is no attempt.
      if (component === 'host' && detail.startsWith('refusing to restart')) {
        outcomes.push({ component, evidence, outcome: 'busy', detail });
        continue;
      }
      record(boardDir, { at, component, evidence, result: 'failed', detail });
      outcomes.push({ component, evidence, outcome: 'failed', detail });
    }
  }

  const j = bad.find((b) => b.component === 'judgment');
  if (j) {
    outcomes.push({
      component: 'judgment',
      evidence: j.evidence,
      outcome: 'reported',
      detail: 'not a process; nothing to restart',
    });
  }
  return outcomes;
}

/** The real actuators: each goes through the existing `restart` code path for its one component. */
export function createComponentActuators(deps: HierarchyDeps): ComponentActuators {
  return {
    hostBusy: (name) => {
      const entry = readRosterChecked(deps.boardDir).roster.sessions.find((e) => e.name === name);
      return entry !== undefined && isBusy(deps, entry);
    },
    // No `force` and no `afterTask`: a refusal is reported, never overridden.
    // AISDLC-1552: the session starts in the project root of the board, whatever directory the job runs in.
    restartHost: async (name) => {
      const root = repoRootOfBoard(deps.boardDir);
      await hierarchyRestart(
        { session: name, lockHolder: 'watchdog' },
        root === undefined ? deps : { ...deps, cwd: root },
      );
    },
    restartScheduler: () => restartScheduler(deps),
    restartWebhook: () => restartWebhookReceiver(deps),
  };
}
