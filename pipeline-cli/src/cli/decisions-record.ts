/**
 * The one writer of decision events for every subcommand, loaded only by the subcommands that write
 * (AISDLC-1658).
 *
 * @module cli/decisions-record
 */

import type { DecisionEvent } from '../decisions/decision-record.js';
import { fileDecision } from './file.js';
import { persistDecisionLog } from '../decisions/remote-persist.js';
import { appendLocally, fail } from './decisions-ledger.js';

// AISDLC-1161: one writer for every subcommand; --file hands the in-memory events to cli-file.
export const recordEvents = (
  argv: Record<string, unknown>,
  workDir: string,
  decisionId: string,
  events: DecisionEvent[],
  persist = false,
  files: Array<{ rel: string; content: string }> = [],
  requireOpen = false,
): { path: string; filed: boolean; noPrBranch?: string } => {
  if (argv.file) {
    const taskId =
      (typeof argv['task-id'] === 'string' && argv['task-id'].trim()) ||
      process.env.AI_SDLC_ACTIVE_TASK_ID?.trim() ||
      'planner';
    try {
      const r = fileDecision(workDir, decisionId, {
        taskId,
        pr: Boolean(argv.pr),
        events: events as unknown as Array<Record<string, unknown>>,
        ...(files.length > 0 ? { files } : {}),
        ...(requireOpen ? { requireOpen } : {}),
      });
      return r.prUrl === null
        ? { path: r.branch, filed: true, noPrBranch: r.branch }
        : { path: r.prUrl, filed: true };
    } catch (e) {
      return fail((e as Error).message);
    }
  }
  const path = appendLocally(events, workDir);
  if (persist) persistDecisionLog({ workDir });
  return { path, filed: false };
};
