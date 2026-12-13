/**
 * RFC-0066 phase 1: the hierarchy's read calls as library functions (`@ai-sdlc/pipeline-cli/hierarchy`).
 *
 * Every call takes the project root or board directory, never reads the caller's working directory,
 * writes no file and starts no `gh` process. A list comes back as a {@link Page}; none is unbounded.
 */

import os from 'node:os';
import path from 'node:path';

import { now as clockNow } from '../clock.js';
import { DEFAULT_HARNESS_BINARY } from '../harness-defaults.js';
import {
  DEFAULT_BOARD_DIR,
  peekQueue,
  repoRootOfBoard,
  withoutBoardWrites,
} from '../dispatch/board.js';
import type { QueueCounts } from '../dispatch/types.js';
import { readHierarchyStatus, type StatusRow } from './status.js';
import { holdDates } from './hold-until.js';
import { listLanding, recordLastActionAt } from './reconcile.js';
import { readRosterChecked } from './roster.js';
import { systemResourceSnapshot } from './preflight.js';
import { createSystemRunner } from './system-runner.js';
import { paneTail } from './tmux.js';
import { boundWatchdogReport, readWatchdogReport, type BoundedWatchdogReport } from './watchdog.js';
import type { CommandRunner, HierarchyDeps, RosterEntry } from './types.js';

/** Where the hierarchy lives: the project root, or the board directory itself. */
export type ReadTarget =
  { projectRoot: string; boardDir?: string } | { boardDir: string; projectRoot?: string };

export interface PageOptions {
  /** Opaque cursor from the previous page's `cursor`; absent starts at the first item. */
  cursor?: string;
  /** Items per page; clamped to {@link MAX_PAGE_LIMIT}. */
  limit?: number;
}

export interface Page<T> {
  items: T[];
  /** Pass as `cursor` for the next page; null on the last page. */
  cursor: string | null;
  /** The full count of the list, not the page. */
  total: number;
}

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;
/** The most lines {@link readPaneTail} returns, whatever the caller asks for. */
export const MAX_PANE_TAIL_LINES = 200;
export const DEFAULT_PANE_TAIL_LINES = 30;

/** A held PR as the read serves it, from the landing records; `ageMs` is absent when unknown. */
export interface HeldPrRead {
  pr: number;
  state: 'open' | 'closed' | 'merged' | 'unknown';
  updatedAt?: string;
  ageMs?: number;
  holdUntil: string;
  source: 'landing-record';
}

export interface PaneTail {
  session: string;
  lines: string[];
  /** True when the pane held more lines than were returned. */
  truncated: boolean;
}

/** Slice a list into a page; an unreadable cursor starts over. */
export function paginate<T>(all: readonly T[], opts: PageOptions = {}): Page<T> {
  const limit = Math.max(
    1,
    Math.min(Math.floor(opts.limit ?? DEFAULT_PAGE_LIMIT) || DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT),
  );
  const parsed = opts.cursor === undefined ? 0 : Number(opts.cursor);
  const start = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
  const items = all.slice(start, start + limit);
  const next = start + items.length;
  return { items, cursor: next < all.length ? String(next) : null, total: all.length };
}

function resolveBoard(target: ReadTarget): { boardDir: string; root: string } {
  if (target.boardDir !== undefined) {
    const boardDir = path.resolve(target.boardDir);
    const root = target.projectRoot ?? repoRootOfBoard(boardDir) ?? path.dirname(boardDir);
    return { boardDir, root: path.resolve(root) };
  }
  if (target.projectRoot === undefined) throw new Error('a read needs projectRoot or boardDir');
  const root = path.resolve(target.projectRoot);
  return { boardDir: path.join(root, DEFAULT_BOARD_DIR), root };
}

/** `gh` is never run by a read; a call to it fails as a missing binary would. */
function noGh(run: CommandRunner): CommandRunner {
  return (file, args, options) =>
    file === 'gh'
      ? { status: 127, stdout: '', stderr: 'gh is not run by a read' }
      : run(file, args, options);
}

/** Deps for a read: the explicit root as `cwd`, a no-op log, no attach. */
export function readDeps(target: ReadTarget, run?: CommandRunner): HierarchyDeps {
  const { boardDir, root } = resolveBoard(target);
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
  const sys = noGh(run ?? createSystemRunner());
  return {
    run: sys,
    boardDir,
    cwd: root,
    registryDir: path.join(configDir, 'sessions'),
    settingsFiles: [
      path.join(configDir, 'settings.json'),
      path.join(root, '.claude', 'settings.json'),
      path.join(root, '.claude', 'settings.local.json'),
    ],
    userSettingsFile: path.join(configDir, 'settings.json'),
    resources: () => systemResourceSnapshot(sys),
    env: process.env,
    now: clockNow,
    sleep: () => Promise.resolve(),
    log: () => undefined,
    attach: () => 1,
    claudeBin: DEFAULT_HARNESS_BINARY,
    pollAttempts: 1,
    pollIntervalMs: 0,
  };
}

/** The roster, a page of entries. */
export function readRoster(target: ReadTarget, opts: PageOptions = {}): Page<RosterEntry> {
  const { boardDir } = resolveBoard(target);
  return paginate(readRosterChecked(boardDir).roster.sessions, opts);
}

/** Per-session status (roster joined with the registry, tmux and the board), a page of rows. */
export function readSessionStatus(
  target: ReadTarget,
  opts: PageOptions = {},
  run?: CommandRunner,
): Page<StatusRow> {
  return paginate(readHierarchyStatus(readDeps(target, run)).rows, opts);
}

/** Queue, inflight, done and failed counts of the board. */
export function readBoardCounts(target: ReadTarget): QueueCounts {
  const { boardDir } = resolveBoard(target);
  const { oldestQueued: _oldest, ...counts } = withoutBoardWrites(() => peekQueue(boardDir));
  return counts;
}

/**
 * PRs carrying a hold, from the landing records the scheduler keeps. Never calls `gh`: the state
 * is what the record says, `unknown` when the record has none, and the age is absent when the
 * record has no action time.
 */
export function readHeldPrs(
  target: ReadTarget,
  opts: PageOptions = {},
  now: () => Date = clockNow,
): Page<HeldPrRead> {
  const { boardDir } = resolveBoard(target);
  const dates = holdDates(boardDir);
  const rows: HeldPrRead[] = listLanding(boardDir)
    .filter((l) => dates.has(l.pr))
    .map((l) => {
      const at = recordLastActionAt(l);
      const state: HeldPrRead['state'] = l.landed ? 'merged' : l.closedUnlanded ? 'closed' : 'open';
      return {
        pr: l.pr,
        state,
        ...(at && Number.isFinite(Date.parse(at))
          ? { updatedAt: at, ageMs: Math.max(0, now().getTime() - Date.parse(at)) }
          : {}),
        holdUntil: dates.get(l.pr)!,
        source: 'landing-record' as const,
      };
    })
    .sort((a, b) => a.pr - b.pr);
  return paginate(rows, opts);
}

/** The latest watchdog report with per-row item lists capped; undefined when none was written. */
export function readWatchdogSummary(target: ReadTarget): BoundedWatchdogReport | undefined {
  const { boardDir } = resolveBoard(target);
  const report = readWatchdogReport(boardDir);
  return report ? boundWatchdogReport(report) : undefined;
}

/**
 * The last lines of a rostered session's pane, at most {@link MAX_PANE_TAIL_LINES}. Only a session
 * in the roster is read; undefined for any other name.
 */
export function readPaneTail(
  target: ReadTarget,
  session: string,
  lines: number = DEFAULT_PANE_TAIL_LINES,
  run?: CommandRunner,
): PaneTail | undefined {
  const deps = readDeps(target, run);
  const entry = readRosterChecked(deps.boardDir).roster.sessions.find((e) => e.name === session);
  if (!entry) return undefined;
  const want = Math.max(
    1,
    Math.min(Math.floor(lines) || DEFAULT_PANE_TAIL_LINES, MAX_PANE_TAIL_LINES),
  );
  const text = paneTail(deps.run, entry.tmuxSession, entry.tmuxWindow, want);
  const all = text.split('\n');
  while (all.length > 0 && all[all.length - 1] === '') all.pop();
  return { session, lines: all.slice(-want), truncated: all.length > want };
}
