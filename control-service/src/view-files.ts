import type { EventSource } from '@ai-sdlc/control-contract';

/** Board directories whose files a view reads. */
const BOARD_DIRS = ['queue', 'inflight', 'blocked', 'done', 'failed', 'escalations', 'held'];
/** Files at the top of the board a view reads. */
const BOARD_FILES = ['hierarchy.json', '.hold', 'config.json'];
/** Half-written and lock files: a view reads the file they become, never them. */
const SCRATCH = /\.tmp(-[\w-]+)?$|\.lock$|\.log$/;

/**
 * Whether a change of `relPath` (relative to the watched directory of `source`) can alter what a
 * view shows. The board directory is written every few seconds by the host tick, the watchdog,
 * usage sampling, heartbeats and logs; reporting those made an idle service re-read the board
 * without end (AISDLC-1638). A new read call that reads another board file adds it here.
 * `watchdog-report.json` is left out on purpose: `hierarchy.watchdog` reads it, but every watchdog
 * run rewrites it with a new time, and no view makes that call. A client that does asks again.
 */
export function isViewFile(source: EventSource, relPath: string): boolean {
  const parts = relPath.split(/[\\/]/);
  const name = parts[parts.length - 1]!;
  if (SCRATCH.test(name)) return false;
  if (source === 'decisions') {
    if (parts[0] === 'events') return parts.length === 1 || name.endsWith('.json');
    return parts.length === 1 && name === 'events.jsonl';
  }
  if (source !== 'board') return true;
  const top = parts[0]!;
  if (parts.length === 1)
    return [...BOARD_DIRS, 'landing', 'research', 'proposals', ...BOARD_FILES].includes(top);
  // AISDLC-1662: the research request records `decisions.researchStatus` reads.
  if (top === 'research' || top === 'proposals') return name.endsWith('.json');
  if (top === 'landing') return parts.length === 2 && /^\d+\.json$/.test(name);
  // `<task>.state.json` in inflight/ is the executor's heartbeat.
  if (top === 'inflight' && name.endsWith('.state.json')) return false;
  return BOARD_DIRS.includes(top);
}
