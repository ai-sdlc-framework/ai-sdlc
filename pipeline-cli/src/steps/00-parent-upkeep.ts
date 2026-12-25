/**
 * Parent-checkout upkeep (AISDLC-981).
 *
 * The parent checkout changes once per landed PR, and three executors share it
 * and one gh quota, so its repairs belong to the dispatch tick (once per tick),
 * not to every task start:
 *
 *   - orchestrator-state recovery (`check-orchestrator-state.sh`, Step 0)
 *   - worktree sweep (Step 0, AISDLC-1108: merged, closed, no-PR and stale worktrees)
 *   - untracked-file sync and stale-debris prune (Step 0.5 / 0.5b)
 *
 * The execute path only {@link assertParentClean}s, unless it runs standalone
 * (no hierarchy session) or `AI_SDLC_PARENT_UPKEEP=inline` asks for the repairs
 * ({@link parentUpkeepMode}).
 *
 * @module steps/00-parent-upkeep
 */

import { join } from 'node:path';
import type { Runner } from '../runtime/exec.js';
import type { KeptWorktree, SweepResult } from '../types.js';
import { changedPathsOf, PARENT_DIRTY_CAUSE, parentDirtyMessage } from './parent-dirty.js';

export { changedPathsOf, PARENT_DIRTY_CAUSE, parentDirtyMessage };
import { sweepMergedWorktrees } from './00-sweep.js';
import type { WorktreeSweepConfig } from './00-worktree-disposition.js';
import { pruneStaleParentDebris, syncParentUntrackedFiles } from './00-5-sync-parent.js';
import {
  isCleanRun,
  recordCleanRun,
  upkeepFingerprint,
  upkeepUnchanged,
} from './upkeep-fingerprint.js';

export interface UpkeepLogger {
  info: (msg: string) => void;
  warn: (msg: string) => void;
}

export interface ParentUpkeepOptions {
  workDir: string;
  runner: Runner;
  /** Directory holding `check-orchestrator-state.sh`. */
  pluginScriptsDir: string;
  exists: (path: string) => boolean;
  logger?: UpkeepLogger;
  /** Branches the reconciler snapshot already shows with an open PR. */
  knownOpenBranches?: ReadonlySet<string>;
  /** Worktree sweep windows (AISDLC-1108); defaults apply when absent. */
  worktreeConfig?: WorktreeSweepConfig;
  /** Skip the worktree sweep this call (every-N-ticks pacing); the rest of the upkeep runs. */
  skipSweep?: boolean;
  /**
   * Skip the orchestrator-state check while its inputs equal those of its last clean run, for at
   * most ten minutes (AISDLC-1738; the dispatch tick sets this).
   */
  skipUnchanged?: boolean;
  /** Clock for `skipUnchanged` (tests). */
  nowMs?: () => number;
  /** Called after a sweep that ran, with what it kept for unsaved work (AISDLC-1645). */
  onSwept?: (kept: readonly KeptWorktree[]) => void;
}

export type ParentUpkeepResult =
  { ok: true; swept: number; notice?: string } | { ok: false; reason: string; swept: number };

/** Where the parent mutations run for this process. */
export function parentUpkeepMode(env: NodeJS.ProcessEnv): 'inline' | 'assert' {
  if (env['AI_SDLC_PARENT_UPKEEP'] === 'inline') return 'inline';
  if (env['AI_SDLC_PARENT_UPKEEP'] === 'assert') return 'assert';
  // A hierarchy session (executor) leaves the parent to the dispatch tick.
  return env['AI_SDLC_HIERARCHY_SESSION'] ? 'assert' : 'inline';
}

/** Run the recovery script unless its inputs are unchanged; the refusal reason, or null. */
async function checkOrchestratorState(
  opts: ParentUpkeepOptions,
  script: string,
): Promise<string | null> {
  const { workDir, runner } = opts;
  const now = opts.nowMs ?? Date.now;
  // Taken before the run: what changes during or because of the run makes the next tick run again.
  const before = opts.skipUnchanged ? await upkeepFingerprint(workDir, runner, script) : undefined;
  if (before !== undefined && upkeepUnchanged(workDir, before, now())) return null;
  const heal = await runner('bash', [script], {
    cwd: workDir,
    allowFailure: true,
    timeout: 120_000,
  });
  if (heal.code !== 0) {
    return `Step 0 orchestrator-state check refused: ${(heal.stderr || heal.stdout).trim()}`;
  }
  if (before !== undefined && isCleanRun(heal)) recordCleanRun(workDir, before, now());
  return null;
}

/** Run the parent mutations once: recovery, sweep, untracked sync, debris prune. */
export async function runParentUpkeep(opts: ParentUpkeepOptions): Promise<ParentUpkeepResult> {
  const { workDir, runner, logger } = opts;

  const stateScript = join(opts.pluginScriptsDir, 'check-orchestrator-state.sh');
  const refused = opts.exists(stateScript) ? await checkOrchestratorState(opts, stateScript) : null;
  if (refused !== null) return { ok: false, swept: 0, reason: refused };
  const sweep: SweepResult = opts.skipSweep
    ? { swept: [] }
    : await sweepMergedWorktrees({
        workDir,
        runner,
        ...(opts.knownOpenBranches ? { knownOpenBranches: opts.knownOpenBranches } : {}),
        ...(opts.worktreeConfig ? { config: opts.worktreeConfig } : {}),
        ...(logger ? { logger } : {}),
      });
  if (!opts.skipSweep) {
    try {
      opts.onSwept?.(sweep.kept ?? []);
    } catch (err) {
      logger?.warn(`worktree triage dispatch failed: ${(err as Error).message}`);
    }
  }
  for (const s of sweep.swept) logger?.info(`Swept worktree: ${JSON.stringify(s)}`);
  for (const f of sweep.failed ?? []) logger?.warn(`Worktree removal failed: ${JSON.stringify(f)}`);

  // Step 0.5 — file new task files; other untracked files are only reported (AISDLC-1710).
  const sync = await syncParentUntrackedFiles({ workDir, runner });
  if (!sync.ok) {
    return {
      ok: false,
      swept: sweep.swept.length,
      reason: sync.reason ?? 'Step 0.5 sync-parent failed',
    };
  }
  const { notice, ...synced } = sync;
  if (notice) logger?.warn(notice);
  logger?.info(`[Step 0.5] ${JSON.stringify(synced)}`);
  try {
    const pruned = await pruneStaleParentDebris({ workDir, runner });
    if (!pruned.ok) logger?.warn('Step 0.5b: prune-stale-parent-debris reported failure');
  } catch (err) {
    logger?.warn(`Step 0.5b: prune failed (non-fatal): ${(err as Error).message}`);
  }
  return { ok: true, swept: sweep.swept.length, ...(notice ? { notice } : {}) };
}

const REPAIR =
  'the dispatch tick repairs the parent (cli-hierarchy tick); wait for the next tick, or run ' +
  'this command standalone with AI_SDLC_PARENT_UPKEEP=inline';

/** Read-only check: parent on main, no tracked changes, HEAD at or behind origin/main. */
export async function assertParentClean(
  workDir: string,
  runner: Runner,
): Promise<{ ok: true } | { ok: false; reason: string; cause?: string }> {
  const git = (args: string[]) => runner('git', args, { cwd: workDir, allowFailure: true });
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch.code !== 0 || branch.stdout.trim() !== 'main') {
    return {
      ok: false,
      reason: `Step 0 parent check refused: the parent is on '${branch.stdout.trim() || 'an unknown ref'}', not main; ${REPAIR}`,
    };
  }
  const status = await git(['status', '--porcelain', '--untracked-files=no']);
  if (status.code !== 0 || status.stdout.trim() !== '') {
    return {
      ok: false,
      reason: parentDirtyMessage(changedPathsOf(status.stdout)),
      cause: PARENT_DIRTY_CAUSE,
    };
  }
  const behind = await git(['merge-base', '--is-ancestor', 'HEAD', 'origin/main']);
  if (behind.code !== 0) {
    return {
      ok: false,
      reason: `Step 0 parent check refused: the parent HEAD is not at or behind origin/main; ${REPAIR}`,
    };
  }
  return { ok: true };
}

/** Workflow registry metadata (RFC-0056). */
export const PARENT_UPKEEP_STEP: import('./step-meta.js').StepMeta = {
  id: 'parent-upkeep',
  inputs: 'local:repo-state',
  outputs: 'local:repo-state',
};
