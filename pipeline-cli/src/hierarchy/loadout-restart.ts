/**
 * `Restart now` of the desktop app (AISDLC-1742): restart the sessions that run an old loadout.
 * Idle ones restart at once; a busy one (a turn running, or a claimed task) is left alone and
 * restarted when it becomes idle. Each restart is `loadout set --apply` for that one session, so
 * nothing is forced. The pending list lives in this process: when it stops, the sessions simply
 * stay listed as running the old set.
 */

import { LOADOUT_ROLES } from './loadout.js';
import { hierarchyApplyLoadout, holdsInflight, isBusy, staleLoadoutSessions } from './restart.js';
import type { HierarchyDeps, HierarchyRole, RosterEntry } from './types.js';

/** How often a busy session is looked at again. */
const POLL_MS = 5000;
/** A session still busy after this long is given up on and stays listed. */
export const LOADOUT_RESTART_WAIT_MS = 12 * 60 * 60_000;

interface Run {
  pending: Map<string, { role: HierarchyRole; until: number }>;
  /** Why a session was not restarted, by session name. */
  notes: Map<string, string>;
  active: boolean;
}

const runs = new Map<string, Run>();

function runOf(boardDir: string): Run {
  let run = runs.get(boardDir);
  if (!run) runs.set(boardDir, (run = { pending: new Map(), notes: new Map(), active: false }));
  return run;
}

/** What the screen says about restarts asked for in this process. */
export function loadoutRestartState(boardDir: string): { pending: string[]; notes: string[] } {
  const run = runs.get(boardDir);
  return {
    pending: [...(run?.pending.keys() ?? [])],
    notes: [...(run?.notes ?? [])].map(([name, why]) => `${name}: ${why}`),
  };
}

const busy = (deps: HierarchyDeps, e: RosterEntry): boolean =>
  isBusy(deps, e) || holdsInflight(deps.boardDir, e.name) !== undefined;

/** Restart one idle session; false when it turned busy and must be tried again. */
async function restartOne(
  deps: HierarchyDeps,
  role: HierarchyRole,
  name: string,
  notes: Run['notes'],
): Promise<boolean> {
  try {
    const r = await hierarchyApplyLoadout(role, { only: name, waitSec: 0 }, deps);
    if (r.failed.some((f) => f.error.includes('was still busy'))) return false;
    // A refusal is worded by the restart rules; a failure can quote a launch command, so it is not passed on.
    const refused = r.skipped[0]?.slice(name.length + 2);
    if (refused) notes.set(name, refused);
    else if (r.failed.length > 0) {
      notes.set(name, 'the restart failed; check it with cli-hierarchy status');
    }
  } catch {
    notes.set(name, 'the restart failed; check it with cli-hierarchy status');
  }
  return true;
}

async function drain(deps: HierarchyDeps, run: Run): Promise<void> {
  run.active = true;
  try {
    while (run.pending.size > 0) {
      for (const [name, { role, until }] of [...run.pending]) {
        const entry = staleLoadoutSessions(deps, role).find((e) => e.name === name);
        if (!entry) run.pending.delete(name);
        else if (!busy(deps, entry)) {
          if (await restartOne(deps, role, name, run.notes)) run.pending.delete(name);
        } else if (deps.now().getTime() >= until) {
          run.pending.delete(name);
          run.notes.set(name, 'it stayed busy, so it was not restarted');
        }
      }
      if (run.pending.size > 0) await deps.sleep(POLL_MS);
    }
  } catch {
    // The board or its configuration cannot be read: give up; the sessions stay listed.
    run.pending.clear();
  } finally {
    run.active = false;
  }
}

/** Ask for every session on an old loadout to be restarted; returns without waiting. */
export function restartLoadout(deps: HierarchyDeps): { restarting: string[]; waiting: string[] } {
  const run = runOf(deps.boardDir);
  const restarting: string[] = [];
  const waiting: string[] = [];
  const until = deps.now().getTime() + LOADOUT_RESTART_WAIT_MS;
  for (const role of LOADOUT_ROLES) {
    for (const entry of staleLoadoutSessions(deps, role)) {
      (busy(deps, entry) ? waiting : restarting).push(entry.name);
      run.notes.delete(entry.name);
      run.pending.set(entry.name, { role, until });
    }
  }
  if (!run.active) void drain(deps, run);
  return { restarting, waiting };
}
