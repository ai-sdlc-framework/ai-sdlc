/**
 * AISDLC-1543: repair a dynamic executor's stale roster pane id from its live tmux session.
 */

import path from 'node:path';

import { readRosterChecked, writeRoster } from './roster.js';
import { paneInfo, sessionBoardTag, windowLive } from './tmux.js';
import type { HierarchyDeps, RosterEntry } from './types.js';
import { isSpawnedExecutorNameOf } from './validate.js';

/**
 * AISDLC-1543: re-read the live pane of a dynamic executor whose roster pane id is stale and
 * record it (as `register` does), so a teardown can reach it. Acts only when the session is the
 * executor's own (name match) and carries this board's `AI_SDLC_BOARD_DIR` tag; a foreign or
 * untagged session is left alone. Mutates `entry` and rewrites the roster.
 * @returns true when the pane id was updated.
 */
export function healStaleExecutorPane(deps: HierarchyDeps, entry: RosterEntry): boolean {
  if (entry.role !== 'executor' || entry.taskId === undefined) return false;
  if (!isSpawnedExecutorNameOf(entry.name, entry.taskId) || entry.tmuxSession !== entry.name) {
    return false;
  }
  if (!windowLive(deps.run, entry.tmuxSession, entry.tmuxWindow)) return false;
  if (sessionBoardTag(deps.run, entry.tmuxSession) !== path.resolve(deps.boardDir)) return false;
  const { paneId } = paneInfo(deps.run, entry.tmuxSession, entry.tmuxWindow);
  if (!paneId || paneId === entry.paneId) return false;
  const fresh = readRosterChecked(deps.boardDir).roster;
  const current = fresh.sessions.find((s) => s.name === entry.name);
  if (current) {
    current.paneId = paneId;
    writeRoster(deps.boardDir, fresh);
  }
  deps.log(`'${entry.name}': roster pane ${entry.paneId || '(empty)'} -> live pane ${paneId}`);
  entry.paneId = paneId;
  return true;
}
