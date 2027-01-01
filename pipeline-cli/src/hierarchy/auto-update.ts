/**
 * AISDLC-1996: a running hierarchy takes a new plugin release and restarts between tasks. The
 * watchdog job starts this as a detached process; no model takes part. The order is: install and
 * prove, hold, wait until nothing is in flight, restart, check the dispatch module, release.
 *
 * Every step is written to `<board>/auto-update.json` first, so a later run finishes or ends a
 * run that was cut off and no hold with `by: auto-update` stays behind.
 */

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { BUDGET_HOLD_PREFIX } from './budget.js';
import { clearHold, readHold, writeHold } from './hold.js';
import { listInflight } from './inflight.js';
import { writeMessageRequest } from './message-request.js';
import { MODULE_WAIT_MS, readModuleHealth } from './module-health.js';
import {
  applyPluginUpdate,
  builtInRepo,
  checkMarketplace,
  findPluginInstall,
  installedCli,
  isNewerVersion,
  proveInstall,
  restoreRecord,
  type PluginInstall,
} from './plugin-update.js';
import { readAutoUpdateSetting } from './pr-lifecycle-config.js';
import { hierarchyRestart, hierarchyRestartAll } from './restart.js';
import { readRosterChecked } from './roster.js';
import type { TickJobSpawn } from './tick-jobs.js';
import { windowLive } from './tmux.js';
import type { HierarchyDeps, RosterEntry } from './types.js';
import { recordCliBin } from './up.js';
import { installWatchdogJob } from './watchdog-job.js';

export const AUTO_UPDATE_BY = 'auto-update';
export const AUTO_UPDATE_STATE_FILE = 'auto-update.json';
export const AUTO_UPDATE_LOG_FILE = 'auto-update.log';
/** How often the watchdog job starts a check. */
export const AUTO_UPDATE_CHECK_MS = 5 * 60_000;
/** The longest the hold waits for the tasks in flight. */
export const AUTO_UPDATE_HOLD_LIMIT_MS = 3 * 60 * 60_000;
/** No new hold after a hold that ran out; no new try of a version that failed. */
export const AUTO_UPDATE_BACKOFF_MS = 24 * 60 * 60_000;
const POLL_MS = 30_000;
const MODULE_POLL_MS = 5_000;

export type AutoUpdateStep = 'install' | 'hold' | 'wait' | 'restart' | 'check' | 'release';

export interface AutoUpdateState {
  /** Absent: no update is under way. */
  step?: AutoUpdateStep;
  stepAt?: string;
  pid?: number;
  checkedAt?: string;
  from?: string;
  to?: string;
  /** The install before the update, to take back a version that a cut-off run never proved. */
  previous?: PluginInstall;
  holdSince?: string;
  /** Whether the hold on the board at the last look was this update's own. */
  ownHold?: boolean;
  noHoldUntil?: string;
  blocked?: { version: string; until: string };
  /** The version the sessions still run, kept until they restarted. */
  staleFrom?: string;
  /** A planner notice that could not be queued yet. */
  notice?: { text: string; needsAction: boolean };
  last?: { at: string; ok: boolean; text: string };
}

export interface AutoUpdateOps {
  /** Dispatch, the executors, the scheduler and the receiver; returns what failed. */
  restartSessions: (deps: HierarchyDeps) => Promise<{ name: string; error: string }[]>;
  reloadWatchdog: (deps: HierarchyDeps) => void;
  /** @throws when the planner was not restarted. */
  restartPlanner: (deps: HierarchyDeps, name: string) => Promise<void>;
  /** Why the dispatch module does not run the new version, or undefined. */
  checkModule: (deps: HierarchyDeps, install: PluginInstall, since: Date) => Promise<unknown>;
  /** Called after each step is written (tests). */
  onStep?: (step: AutoUpdateStep) => void;
}

/** The hooks module build an install ships; undefined when unreadable. */
function installedHooksBuild(installPath: string): number | undefined {
  try {
    const src = readFileSync(path.join(installPath, 'hooks', 'hierarchy', 'executor.ts'), 'utf8');
    const m = /export const HOOKS_MODULE_BUILD = (\d+);/.exec(src);
    return m ? Number(m[1]) : undefined;
  } catch {
    return undefined;
  }
}

/** Waits for a heartbeat of the dispatch module written after the restart, of the installed build. */
export async function checkDispatchModule(
  deps: HierarchyDeps,
  install: PluginInstall,
  since: Date,
): Promise<string | undefined> {
  const version = findPluginInstall(deps)?.version;
  if (version !== install.version) {
    return `the install is at ${version ?? 'nothing'}, not ${install.version}`;
  }
  const hosts = readRosterChecked(deps.boardDir).roster.sessions.filter(
    (e) => e.role === 'operator-dispatch',
  );
  const build = installedHooksBuild(install.installPath);
  const attempts = Math.ceil(MODULE_WAIT_MS / MODULE_POLL_MS);
  for (let i = 0; ; i++) {
    const bad = hosts.find((e) => {
      const h = readModuleHealth(deps.boardDir, e, deps.now());
      return !(
        h.state === 'loaded' &&
        Date.parse(h.at ?? '') >= since.getTime() &&
        (build === undefined || h.build === build)
      );
    });
    if (!bad) return undefined;
    if (i >= attempts) {
      return `the dispatch module of '${bad.name}' did not report loaded from version ${install.version}`;
    }
    await deps.sleep(MODULE_POLL_MS);
  }
}

export function defaultAutoUpdateOps(platform?: NodeJS.Platform): AutoUpdateOps {
  return {
    restartSessions: async (deps) => {
      const services: { name: string; error: string }[] = [];
      const r = await hierarchyRestartAll(
        { onServiceError: (name, error) => services.push({ name, error }) },
        deps,
      );
      return [...services, ...r.failed];
    },
    reloadWatchdog: (deps) => {
      installWatchdogJob(deps, platform);
    },
    restartPlanner: async (deps, name) => {
      await hierarchyRestart({ session: name }, deps);
    },
    checkModule: checkDispatchModule,
  };
}

const stateFile = (boardDir: string): string => path.join(boardDir, AUTO_UPDATE_STATE_FILE);

export function readAutoUpdateState(boardDir: string): AutoUpdateState {
  try {
    const doc: unknown = JSON.parse(readFileSync(stateFile(boardDir), 'utf8'));
    return doc !== null && typeof doc === 'object' ? (doc as AutoUpdateState) : {};
  } catch {
    return {};
  }
}

function writeState(boardDir: string, state: AutoUpdateState): void {
  mkdirSync(boardDir, { recursive: true });
  const tmp = `${stateFile(boardDir)}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  renameSync(tmp, stateFile(boardDir));
}

const alive = (deps: HierarchyDeps, pid: number): boolean => {
  if (deps.isAlive) return deps.isAlive(pid);
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The status line of the update, or undefined when there is nothing to say. */
export function formatAutoUpdateStatus(boardDir: string): string | undefined {
  const s = readAutoUpdateState(boardDir);
  if (s.step) {
    return `auto-update: ${s.from ?? '?'} -> ${s.to ?? '?'}, step ${s.step} since ${s.stepAt}`;
  }
  return s.last ? `auto-update: ${s.last.text} (${s.last.at})` : undefined;
}

/**
 * Called by every watchdog run: starts `auto-update run` detached when a run is due or one was cut
 * off. It reads board files only, so the watchdog run stays short. Returns whether it started one.
 */
export function startAutoUpdate(deps: HierarchyDeps, spawn: TickJobSpawn): boolean {
  const state = readAutoUpdateState(deps.boardDir);
  if (state.pid !== undefined && alive(deps, state.pid)) return false;
  const cutOff = state.step !== undefined || readHold(deps.boardDir)?.by === AUTO_UPDATE_BY;
  const age = deps.now().getTime() - Date.parse(state.checkedAt ?? '');
  if (!cutOff && age >= 0 && age < AUTO_UPDATE_CHECK_MS) return false;
  // Written before the spawn, and merged after it: the child writes this file too.
  writeState(deps.boardDir, { ...state, checkedAt: deps.now().toISOString() });
  const pid = spawn(['auto-update', 'run', '--board-dir', deps.boardDir], deps.cwd);
  const current = readAutoUpdateState(deps.boardDir);
  if (pid !== undefined && current.pid === state.pid) {
    writeState(deps.boardDir, { ...current, pid });
  }
  return pid !== undefined;
}

/** One lock per install for the machine; returns the release, or undefined when it is taken. */
function lockInstall(deps: HierarchyDeps, install: PluginInstall): (() => void) | undefined {
  const key = createHash('sha1')
    .update(`${install.id}\n${install.scope}\n${String(install.record.projectPath ?? '')}`)
    .digest('hex')
    .slice(0, 12);
  const dir = path.join(path.dirname(deps.userSettingsFile), 'ai-sdlc');
  const file = path.join(dir, `auto-update-${key}.lock`);
  mkdirSync(dir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => rmSync(file, { force: true });
    } catch {
      let holder = NaN;
      try {
        holder = Number(readFileSync(file, 'utf8'));
      } catch {
        /* just removed */
      }
      if (holder > 0 && alive(deps, holder)) return undefined;
      rmSync(file, { force: true });
    }
  }
  return undefined;
}

/** Lift the hold only when it is this update's own. */
function releaseHold(deps: HierarchyDeps): void {
  if (readHold(deps.boardDir)?.by === AUTO_UPDATE_BY) {
    clearHold(deps.boardDir, AUTO_UPDATE_BY, deps.now().toISOString());
  }
}

/** Live roster sessions that started before the install was last written. */
function olderSessions(
  deps: HierarchyDeps,
  sessions: readonly RosterEntry[],
  install: PluginInstall,
): RosterEntry[] {
  const at = Date.parse(String(install.record.lastUpdated ?? install.record.installedAt ?? ''));
  return sessions.filter((e) => Date.parse(e.startedAt) < at);
}

const isRefusal = (err: unknown): boolean =>
  (err as Error).message.startsWith('refusing to restart');

/** One update run of one board. */
class Run {
  constructor(
    private readonly deps: HierarchyDeps,
    private readonly ops: AutoUpdateOps,
    private state: AutoUpdateState,
  ) {}

  save(patch: Partial<AutoUpdateState>): void {
    this.state = { ...this.state, ...patch };
    writeState(this.deps.boardDir, this.state);
  }

  private step(step: AutoUpdateStep, patch: Partial<AutoUpdateState> = {}): void {
    this.save({ ...patch, step, stepAt: this.deps.now().toISOString(), pid: process.pid });
    this.ops.onStep?.(step);
  }

  private after(ms: number): string {
    return new Date(this.deps.now().getTime() + ms).toISOString();
  }

  /** Queue the pending planner notice; it stays in the state until it is queued. */
  deliverNotice(): void {
    const notice = this.state.notice;
    if (!notice) return;
    try {
      const planner = readRosterChecked(this.deps.boardDir).roster.sessions.find(
        (e) => e.role === 'planner' && e.status === 'running',
      );
      if (!planner) return;
      writeMessageRequest(
        this.deps.boardDir,
        planner.name,
        notice.text,
        this.deps.now(),
        notice.needsAction,
      );
      this.save({ notice: undefined });
    } catch (err) {
      this.deps.log(`warning: planner notice not queued: ${(err as Error).message}`);
    }
  }

  /** Release the hold and close the run, with one notice for the planner. */
  private end(ok: boolean, text: string, patch: Partial<AutoUpdateState> = {}): void {
    releaseHold(this.deps);
    const line = text.replace(/\s+/g, ' ').slice(0, 600);
    this.deps.log(line);
    this.save({
      ...patch,
      step: undefined,
      stepAt: undefined,
      pid: undefined,
      from: undefined,
      to: undefined,
      previous: undefined,
      holdSince: undefined,
      ownHold: undefined,
      last: { at: this.deps.now().toISOString(), ok, text: line },
      notice: { text: `auto-update: ${line}`, needsAction: !ok },
    });
    this.deliverNotice();
  }

  private fail(version: string, reason: string): void {
    this.end(
      false,
      `the update to ${version} failed, not tried again for 24 hours: ${reason}. See docs/operations/cli-hierarchy.md, 'Restarting after a plugin upgrade'`,
      { blocked: { version, until: this.after(AUTO_UPDATE_BACKOFF_MS) } },
    );
  }

  private liveSessions(): RosterEntry[] {
    return readRosterChecked(this.deps.boardDir).roster.sessions.filter((e) =>
      windowLive(this.deps.run, e.tmuxSession, e.tmuxWindow),
    );
  }

  async run(install: PluginInstall): Promise<void> {
    let target = this.state.to ?? install.version;
    try {
      if (this.state.step === 'release') {
        this.end(true, `the hierarchy runs plugin ${target}`);
        return;
      }
      if (this.state.step && this.state.step !== 'install') {
        await this.holdAndRestart(install);
        return;
      }

      const sessions = this.liveSessions();
      if (sessions.length === 0) {
        this.save({ step: undefined, previous: undefined, pid: undefined });
        return;
      }
      const { latest } = checkMarketplace(this.deps, install.marketplace);
      const newer = latest !== undefined && isNewerVersion(latest, install.version);
      const older = olderSessions(this.deps, sessions, install);
      target = newer ? latest : install.version;
      const blocked = this.state.blocked;
      const isBlocked =
        blocked?.version === target && this.deps.now().getTime() < Date.parse(blocked.until);
      // A cut-off install step is looked at again even when no session is older.
      if (isBlocked || (!newer && older.length === 0 && !this.state.step)) {
        this.save({ step: undefined, pid: undefined });
        return;
      }
      if (!newer && !this.state.step && older.every((e) => e.role === 'planner')) {
        await this.retryPlanner(older, target);
        return;
      }
      if (this.noNewHold() && listInflight(this.deps.boardDir).length > 0) return;

      const proven = this.installAndProve(install, newer, target);
      if (proven) await this.holdAndRestart(proven);
    } catch (err) {
      this.fail(target, (err as Error).message);
    }
  }

  private noNewHold(): boolean {
    return this.deps.now().getTime() < Date.parse(this.state.noHoldUntil ?? '');
  }

  /** Step 1, while the old sessions still run. Returns the proven install. */
  private installAndProve(
    install: PluginInstall,
    newer: boolean,
    target: string,
  ): PluginInstall | undefined {
    const previous = this.state.previous;
    const from =
      previous?.version ?? (newer ? install.version : (this.state.staleFrom ?? 'an older build'));
    this.step('install', {
      from,
      to: target,
      ...(newer ? { previous: install, staleFrom: install.version } : {}),
    });
    if (newer) {
      const r = applyPluginUpdate(this.deps, install);
      if ('after' in r) return r.after;
      this.fail(target, r.failure);
      return undefined;
    }
    const unproven = proveInstall(this.deps, install.installPath);
    if (!unproven) return install;
    // A run cut off between the update and its proof: take the unproven version back.
    if (previous) restoreRecord(this.deps, previous);
    this.fail(target, unproven);
    return undefined;
  }

  /**
   * Keep the board held for this update. A hold of anyone else stays; a budget hold is replaced,
   * because the pacer sets it again. Returns false when this update's own hold was lifted.
   */
  private keepHeld(): boolean {
    const held = readHold(this.deps.boardDir);
    if (held?.by === AUTO_UPDATE_BY) {
      this.save({ ownHold: true });
      return true;
    }
    if (!held && this.state.ownHold) return false;
    if (held && !(held.by === 'pacer' && held.reason.startsWith(BUDGET_HOLD_PREFIX))) {
      this.save({ ownHold: false });
      return true;
    }
    if (this.noNewHold()) return true;
    writeHold(this.deps.boardDir, {
      reason: `updating the plugin from ${this.state.from} to ${this.state.to}; no new task is claimed until the sessions restarted`,
      since: this.deps.now().toISOString(),
      by: AUTO_UPDATE_BY,
    });
    this.save({ ownHold: true });
    return true;
  }

  /** Steps 2 to 6. */
  private async holdAndRestart(install: PluginInstall): Promise<void> {
    const target = this.state.to ?? install.version;
    const lifted = (): void =>
      this.end(false, `the update to ${target} stopped: its hold was lifted by someone else`, {
        blocked: { version: target, until: this.after(AUTO_UPDATE_BACKOFF_MS) },
      });

    this.step('hold', { holdSince: this.state.holdSince ?? this.deps.now().toISOString() });
    if (!this.keepHeld()) return lifted();
    this.step('wait');
    const deadline = Date.parse(this.state.holdSince!) + AUTO_UPDATE_HOLD_LIMIT_MS;
    while (listInflight(this.deps.boardDir).length > 0) {
      if (this.noNewHold()) {
        // A task was claimed after the check; without a hold there is nothing to wait out.
        this.save({ step: undefined, stepAt: undefined, holdSince: undefined });
        return;
      }
      if (this.deps.now().getTime() >= deadline) {
        this.end(
          true,
          `tasks were still in flight after 3 hours, so the hold was released; the update to ${target} runs when nothing is in flight`,
          { noHoldUntil: this.after(AUTO_UPDATE_BACKOFF_MS) },
        );
        return;
      }
      await this.deps.sleep(POLL_MS);
      if (!this.keepHeld()) return lifted();
    }

    // The jobs, the receiver and the sessions' module run the new CLI from here on.
    const deps = builtInRepo(this.deps)
      ? this.deps
      : { ...this.deps, binPath: installedCli(install.installPath) };
    const since = deps.now();
    this.step('restart');
    recordCliBin(deps);
    const failed = await this.ops.restartSessions(deps);
    if (failed.length > 0) {
      return this.fail(target, failed.map((f) => `${f.name}: ${f.error}`).join('; '));
    }
    try {
      this.ops.reloadWatchdog(deps);
    } catch (err) {
      try {
        this.ops.reloadWatchdog(this.deps);
      } catch {
        /* reported below */
      }
      return this.fail(target, (err as Error).message);
    }
    let waiting = '';
    for (const e of this.liveSessions().filter((s) => s.role === 'planner')) {
      try {
        await this.ops.restartPlanner(deps, e.name);
      } catch (err) {
        if (!isRefusal(err)) return this.fail(target, (err as Error).message);
        waiting = `; the planner keeps running and is tried again: ${(err as Error).message}`;
      }
    }
    this.step('check');
    const unloaded = await this.ops.checkModule(deps, install, since);
    if (unloaded) return this.fail(target, String(unloaded));
    const from = this.state.from;
    this.step('release');
    this.end(true, `plugin updated from ${from} to ${target} and restarted${waiting}`, {
      blocked: undefined,
      staleFrom: undefined,
    });
  }

  /** Only the planner is behind: try it alone, with no hold. */
  private async retryPlanner(planners: RosterEntry[], target: string): Promise<void> {
    for (const e of planners) {
      try {
        await this.ops.restartPlanner(this.deps, e.name);
      } catch (err) {
        if (!isRefusal(err)) return this.fail(target, (err as Error).message);
        this.deps.log((err as Error).message);
        continue;
      }
      this.end(true, `the planner restarted on plugin ${target}`);
    }
  }
}

/** `cli-hierarchy auto-update run`: finish a cut-off update, or start one that is due. */
export async function runAutoUpdate(
  callerDeps: HierarchyDeps,
  ops: AutoUpdateOps = defaultAutoUpdateOps(),
): Promise<void> {
  const log = path.join(callerDeps.boardDir, AUTO_UPDATE_LOG_FILE);
  const deps: HierarchyDeps = {
    ...callerDeps,
    log: (line) => {
      mkdirSync(callerDeps.boardDir, { recursive: true });
      appendFileSync(log, `${callerDeps.now().toISOString()} ${line}\n`);
      callerDeps.log(line);
    },
  };
  const state = readAutoUpdateState(deps.boardDir);
  const run = new Run(deps, ops, state);
  run.deliverNotice();
  const setting = readAutoUpdateSetting(deps.cwd);
  const install = findPluginInstall(deps);
  if ('problem' in setting || !setting.enabled || !install) {
    // Nothing is checked or changed; only what an earlier run of this update left is ended.
    releaseHold(deps);
    if (state.step) run.save({ step: undefined, pid: undefined, ownHold: undefined });
    return;
  }
  const unlock = lockInstall(deps, install);
  if (!unlock) {
    // Another board updates this install. A hold a cut-off run left here must not wait for it.
    releaseHold(deps);
    if (state.step) run.save({ step: undefined, pid: undefined, ownHold: undefined });
    return;
  }
  try {
    if (!state.step) releaseHold(deps);
    run.save({ pid: process.pid });
    await run.run(install);
    run.save({ pid: undefined });
  } finally {
    unlock();
  }
}
