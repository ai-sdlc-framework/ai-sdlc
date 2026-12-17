/**
 * Decision-log sync from board code (AISDLC-1653). A sync that does not push, or pushes without a
 * pull request, writes one `upkeep` line with the reason to `<board>/tick-log.jsonl`, and the
 * dispatch tick runs a pending sync again.
 */
import { join } from 'node:path';

import { now as clockNow } from '../clock.js';
import {
  pendingDecisionSync,
  persistDecisionLog,
  type DurableOpts,
  type PersistResult,
} from '../decisions/remote-persist.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board.js';
import { appendUpkeepNote } from './tick-log.js';

export interface BoardSyncOpts extends DurableOpts {
  /** Defaults to the board under `workDir`. */
  boardDir?: string;
  /** Replaces {@link persistDecisionLog} (tests). */
  persist?: (opts: DurableOpts) => PersistResult;
}

export function persistBoardDecisionLog(opts: BoardSyncOpts): PersistResult {
  const { boardDir, persist = persistDecisionLog, ...durable } = opts;
  const warnings: string[] = [];
  const result = persist({ ...durable, warn: (m) => warnings.push(m) });
  const why: string[] = [];
  if (!result.persisted) why.push(`not pushed: ${result.reason ?? 'no reason given'}`);
  // `already on main` carries no commit: there is nothing to open a pull request for.
  else if (result.commit && !result.prUrl) {
    why.push(`pushed without a pull request: ${result.reason ?? 'no reason given'}`);
  }
  const msg = [...why, ...warnings].join('; ');
  if (msg) {
    appendUpkeepNote(
      boardDir ?? join(opts.workDir, DEFAULT_BOARD_DIR),
      `[decision-sync] ${msg}`,
      (opts.now ?? clockNow)(),
    );
  }
  return result;
}

/** The tick's retry. Never throws; does nothing when no sync is pending. */
export function retryDecisionSync(
  opts: BoardSyncOpts & { openBranches?: ReadonlySet<string> },
): void {
  const { openBranches, ...rest } = opts;
  const boardDir = opts.boardDir ?? join(opts.workDir, DEFAULT_BOARD_DIR);
  try {
    if (!pendingDecisionSync({ ...rest, ...(openBranches ? { openBranches } : {}) })) return;
    persistBoardDecisionLog(rest);
  } catch (err) {
    appendUpkeepNote(
      boardDir,
      `[decision-sync] retry failed: ${(err as Error).message}`,
      (opts.now ?? clockNow)(),
    );
  }
}
