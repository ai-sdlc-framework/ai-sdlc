/**
 * RFC-0066 phase 5: the hierarchy's write calls as library functions (`@ai-sdlc/pipeline-cli/hierarchy`).
 *
 * `up`, `down`, `restart`, `hold` and `resume` are the functions `cli-hierarchy` calls for those
 * subcommands, with the project given explicitly. The local control service calls the same ones: it
 * adds no write path the CLI lacks, and the records they write (roster, board, hold flag and log)
 * are the ones the CLI writes.
 */

import { now } from '../clock.js';
import { boardRecoveryHint } from '../dispatch/board-recovery.js';
import { backupMemory, backupRepoMemory, memoryBackupHint } from '../memory-dream/backup.js';
import { resolveMemoryDir } from '../memory-dream/resolve-dir.js';
import { hierarchyDown, type DownResult } from './down.js';
import { clearHold, writeHold } from './hold.js';
import {
  changedSettings,
  loadoutDeps,
  readSessionsSection,
  writeRoleLoadout,
  type LoadoutChange,
} from './loadout.js';
export { restartLoadout } from './loadout-restart.js';
import { markCanaryDue } from './loop-canary.js';
import { resolvePlannerModel } from './model-fallback.js';
import { readDeps, type ReadTarget } from './read.js';
import {
  hierarchyRestart,
  hierarchyRestartAll,
  type RestartAllResult,
  type RestartResult,
} from './restart.js';
import { createSystemRunner } from './system-runner.js';
import type { CommandRunner, HierarchyDeps, HierarchyRole } from './types.js';
import { hierarchyUp, type UpOptions, type UpResult } from './up.js';

/** Deps for a write: a read's paths with the real runner (`gh` included), a real clock and polling. */
export function writeDeps(target: ReadTarget, run?: CommandRunner): HierarchyDeps {
  const base = readDeps(target, run);
  return {
    ...base,
    run: run ?? createSystemRunner(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    pollAttempts: 20,
    pollIntervalMs: 500,
  };
}

/** What `up` takes; every field the CLI has a flag for, with the CLI's defaults. */
export interface UpRequest extends Partial<
  Omit<UpOptions, 'plannerModel' | 'plannerFallbackLine'>
> {
  /** An explicit planner model; absent resolves the routed model with its fallback. */
  plannerModel?: string;
}

/**
 * Start the hierarchy (`cli-hierarchy up`): the empty-board hint, the daily memory backup, the
 * planner model, the sessions, and the loop canary's first run.
 */
export async function up(deps: HierarchyDeps, req: UpRequest = {}): Promise<UpResult> {
  // AISDLC-1130: an empty board beside completed tasks gets a hint; the rebuild is never run unasked.
  const hint = boardRecoveryHint(deps.boardDir, deps.cwd);
  if (hint) deps.log(hint);
  // AISDLC-1131: warn when memory is gone but a backup exists, else take the daily backup.
  try {
    const memoryDir = resolveMemoryDir({ projectDir: deps.cwd });
    const lost = memoryBackupHint({ memoryDir, projectDir: deps.cwd });
    if (lost) deps.log(lost);
    else backupMemory({ memoryDir, projectDir: deps.cwd, now: deps.now() });
    // DEC-0370: the repo's untracked .claude/memory/ notes get their own daily copy.
    backupRepoMemory({ projectDir: deps.cwd, now: deps.now() });
  } catch {
    /* memory backup is best effort and never blocks up */
  }
  const planner = resolvePlannerModel(req.plannerModel, deps);
  const { plannerModel: _explicit, ...rest } = req;
  const result = await hierarchyUp(
    {
      executors: '0',
      dispatchModel: 'sonnet',
      executorModel: 'sonnet',
      noPlanner: false,
      attach: false,
      vscodeTasks: true,
      rebuild: false,
      verifyModule: true,
      ...rest,
      plannerModel: planner.model,
      ...(planner.line ? { plannerFallbackLine: planner.line } : {}),
    },
    deps,
  );
  // AISDLC-1102: the loop canary runs on the first tick after `up`.
  markCanaryDue(deps.boardDir);
  return result;
}

/** Stop sessions (`cli-hierarchy down [session]`); no `role` stops them all. */
export function down(
  deps: HierarchyDeps,
  req: { role?: string; callerName?: string } = {},
): Promise<DownResult> {
  return hierarchyDown(req, deps);
}

/** What `restart` takes: one session, or `all`. */
export interface RestartRequest {
  /** Roster name, tmux window or unqualified name of the session; required unless `all`. */
  session?: string;
  all?: boolean;
  afterTask?: boolean;
  force?: boolean;
  waitSec?: number;
  callerName?: string;
  includePlanner?: boolean;
}

/** Recycle one session, or every session but the planner (`cli-hierarchy restart <session>|--all`). */
export async function restart(
  deps: HierarchyDeps,
  req: RestartRequest,
): Promise<RestartResult | RestartAllResult> {
  const common = {
    ...(req.waitSec === undefined ? {} : { waitSec: req.waitSec }),
    ...(req.callerName ? { callerName: req.callerName } : {}),
  };
  if (req.all) {
    return hierarchyRestartAll(
      { ...common, ...(req.includePlanner ? { includePlanner: true } : {}) },
      deps,
    );
  }
  if (!req.session) throw new Error('restart needs a session name or all');
  return hierarchyRestart(
    {
      session: req.session,
      afterTask: req.afterTask === true,
      ...(req.force ? { force: true } : {}),
      ...common,
    },
    deps,
  );
}

export type HoldResult =
  { ok: true; held: { reason: string; by: string } } | { ok: false; reason: string };

/** The longest hold reason; the flag is read by every tick. */
export const MAX_HOLD_REASON = 1000;

/** Pause the drain (`cli-hierarchy hold --reason`): writes the flag and logs it. */
export function hold(
  target: { boardDir: string; now?: () => Date },
  input: { reason: string; by: string },
): HoldResult {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason === '' || reason === 'true')
    return { ok: false, reason: '--reason <text> is required' };
  if (reason.length > MAX_HOLD_REASON) {
    return { ok: false, reason: `the reason is longer than ${MAX_HOLD_REASON} characters` };
  }
  const since = (target.now ?? now)().toISOString();
  writeHold(target.boardDir, { reason, since, by: input.by });
  return { ok: true, held: { reason, by: input.by } };
}

export interface ResumeResult {
  ok: true;
  /** False when the board was not held. */
  resumed: boolean;
}

/** Lift the hold (`cli-hierarchy resume`). */
export function resume(
  target: { boardDir: string; now?: () => Date },
  input: { by: string },
): ResumeResult {
  const at = (target.now ?? now)().toISOString();
  const lifted = clearHold(target.boardDir, input.by, at);
  return { ok: true, resumed: lifted !== null };
}

/** One switch of the loadout, as `cli-hierarchy loadout set` takes it. */
export interface LoadoutSwitch {
  role: HierarchyRole;
  kind: 'server' | 'plugin' | 'connectors';
  /** Server or plugin name; not used for connectors. */
  name?: string;
  on: boolean;
}

/**
 * Switch one item for one role (`cli-hierarchy loadout set`): the same checks, file and record.
 * @throws with the reason when the change is refused; nothing is written then.
 */
export function setLoadout(deps: HierarchyDeps, req: LoadoutSwitch, by: string): void {
  let change: LoadoutChange;
  if (req.kind === 'connectors') change = { kind: 'connectors', on: req.on };
  else if (req.name) {
    change = { kind: req.kind === 'server' ? 'mcp' : 'plugin', name: req.name, on: req.on };
  } else throw new Error(`loadout: a ${req.kind} switch needs a name`);
  const current = readSessionsSection(deps.boardDir)[req.role] ?? {};
  const { next } = changedSettings(loadoutDeps(deps), req.role, current, [change]);
  writeRoleLoadout(deps.boardDir, req.role, next, {
    at: deps.now().toISOString(),
    by,
    changes: [change],
  });
}
