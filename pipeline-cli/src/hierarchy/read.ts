/**
 * RFC-0066 phase 1: the hierarchy's read calls as library functions (`@ai-sdlc/pipeline-cli/hierarchy`).
 *
 * Every call takes the project root or board directory, never reads the caller's working directory,
 * writes no file and starts no `gh` process. A list comes back as a {@link Page}; none is unbounded.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { now as clockNow } from '../clock.js';
import { DEFAULT_HARNESS_BINARY } from '../harness-defaults.js';
import {
  DEFAULT_BOARD_DIR,
  listBoard,
  peekQueue,
  repoRootOfBoard,
  withoutBoardWrites,
} from '../dispatch/board.js';
import type { QueueCounts } from '../dispatch/types.js';
import { readHierarchyStatus, type StatusRow } from './status.js';
import { holdDates } from './hold-until.js';
import { listLanding, recordLastActionAt, type LandingRecord } from './reconcile.js';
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

export type BoardItemState = 'queued' | 'inflight' | 'done' | 'failed';

/** One task on the board, as the Issues view shows it. */
export interface BoardItem {
  taskId: string;
  state: BoardItemState;
  /** The task's title when its task file names one. */
  title?: string;
  /** A queued item that cannot be claimed now (dependencies, a cool-down, a block). */
  held?: boolean;
  /** Why a held item is held. */
  heldReason?: string;
  /** The task ids a held item waits on. */
  waitsOn?: string[];
  /** The session working an inflight item. */
  executor?: string;
  /** The verdict outcome of a done or failed item. */
  outcome?: string;
  notes?: string;
  prUrl?: string;
  /** The task's PR number, from the verdict's PR URL or a landing record naming the task. */
  prNumber?: number;
  /** The PR's state from the landing records; absent when it cannot be known. */
  prState?: BoardPrState;
  completedAt?: string;
}

/** The closed set of pull request states a board item can carry. */
export type BoardPrState =
  'checks-running' | 'checks-failing' | 'checks-green' | 'armed' | 'merged';

/**
 * The board's PR state from a landing record the scheduler already keeps. A state the closed set
 * cannot say (behind, rate-limited, infra) gives undefined: never guessed.
 */
export function boardPrStateOf(l: LandingRecord): BoardPrState | undefined {
  if (l.landed || l.state === 'merged') return 'merged';
  if (l.closedUnlanded) return undefined;
  switch (l.state) {
    case 'pending':
      return 'checks-running';
    case 'real-failure':
    case 'needs-re-review':
    case 'stale-verdict-check':
      return 'checks-failing';
    case 'ready-to-flip':
      return 'checks-green';
    case 'armed-clean':
      return 'armed';
    default:
      return undefined;
  }
}

const prNumberOf = (url: string | undefined): number | undefined => {
  const m = url ? /(?:pull\/|#)(\d+)/.exec(url) : null;
  return m ? Number.parseInt(m[1]!, 10) : undefined;
};

export interface BoardItemsOptions extends PageOptions {
  /** One state only; absent lists queued, inflight, done and failed in that order. */
  state?: BoardItemState;
}

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const strOf = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The `title:` of a task file inside the project root, when there is one. */
function taskTitle(
  root: string,
  manifest: Record<string, unknown> | undefined,
): string | undefined {
  const spec = manifest?.spec;
  const rel =
    typeof spec === 'object' && spec !== null
      ? strOf((spec as Record<string, unknown>).taskFile)
      : undefined;
  if (rel === undefined) return undefined;
  const file = path.resolve(root, rel);
  if (file !== root && !file.startsWith(root + path.sep)) return undefined;
  try {
    const m = /^title:\s*(.+)$/m.exec(readFileSync(file, 'utf8'));
    return m ? m[1]!.trim().replace(/^(['"])(.*)\1$/, '$2') : undefined;
  } catch {
    return undefined;
  }
}

function newestFirst(dir: string, suffixes: string[]): { taskId: string; file: string }[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const rows: { taskId: string; file: string; mtime: number }[] = [];
  for (const n of names) {
    const suffix = suffixes.find((x) => n.endsWith(x));
    if (!suffix) continue;
    const file = path.join(dir, n);
    try {
      rows.push({ taskId: n.slice(0, -suffix.length), file, mtime: statSync(file).mtimeMs });
    } catch {
      // vanished between readdir and stat
    }
  }
  rows.sort((a, b) => b.mtime - a.mtime || (a.taskId < b.taskId ? -1 : 1));
  return rows;
}

/**
 * The board's items by state, a page. Queued items carry why they are held and what they wait
 * on, inflight items their executor, done and failed items the verdict notes and PR URL. Done and
 * failed items are newest first and only the page read is opened. Writes no file.
 */
export function readBoardItems(target: ReadTarget, opts: BoardItemsOptions = {}): Page<BoardItem> {
  const { boardDir, root } = resolveBoard(target);
  const want = (s: BoardItemState): boolean => opts.state === undefined || opts.state === s;
  const rows: (() => BoardItem)[] = [];
  let landing: { byPr: Map<number, LandingRecord>; byTask: Map<string, LandingRecord> } | undefined;
  /** Landing records are read once per call, from disk only: no `gh` call per row. */
  const prFacts = (taskId: string, prUrl?: string): Pick<BoardItem, 'prNumber' | 'prState'> => {
    if (!landing) {
      landing = { byPr: new Map(), byTask: new Map() };
      for (const l of listLanding(boardDir)) {
        landing.byPr.set(l.pr, l);
        if (l.taskId) landing.byTask.set(l.taskId, l);
      }
    }
    const fromUrl = prNumberOf(prUrl);
    const rec =
      (fromUrl === undefined ? undefined : landing.byPr.get(fromUrl)) ?? landing.byTask.get(taskId);
    const prNumber = fromUrl ?? rec?.pr;
    const prState = rec ? boardPrStateOf(rec) : undefined;
    return {
      ...(prNumber === undefined ? {} : { prNumber }),
      ...(prState === undefined ? {} : { prState }),
    };
  };
  const manifestOf = (sub: string, taskId: string) =>
    readJson(path.join(boardDir, sub, `${taskId}.dispatch.json`));
  if (want('queued')) {
    for (const e of withoutBoardWrites(() => listBoard(boardDir))) {
      if (e.state !== 'queue' && e.state !== 'blocked') continue;
      rows.push(() => {
        const m = manifestOf(e.state, e.taskId);
        const held = e.state === 'blocked' || e.eligible === false;
        const after = Array.isArray(m?.after)
          ? m.after.filter((x): x is string => typeof x === 'string')
          : [];
        const title = taskTitle(root, m);
        return {
          taskId: e.taskId,
          state: 'queued',
          ...(title ? { title } : {}),
          ...(held ? { held: true } : {}),
          ...(held && e.reason ? { heldReason: e.reason } : {}),
          ...(held && after.length > 0 ? { waitsOn: after } : {}),
          ...prFacts(e.taskId),
        };
      });
    }
  }
  if (want('inflight')) {
    for (const { taskId } of newestFirst(path.join(boardDir, 'inflight'), ['.dispatch.json'])) {
      rows.push(() => {
        const m = manifestOf('inflight', taskId);
        const title = taskTitle(root, m);
        const executor = strOf(m?.workerId);
        return {
          taskId,
          state: 'inflight',
          ...(title ? { title } : {}),
          ...(executor ? { executor } : {}),
          ...prFacts(taskId),
        };
      });
    }
  }
  for (const [state, sub, suffixes] of [
    ['done', 'done', ['.verdict.json']],
    ['failed', 'failed', ['.verdict.json', '.diagnostic.json']],
  ] as const) {
    if (!want(state)) continue;
    for (const { taskId, file } of newestFirst(path.join(boardDir, sub), [...suffixes])) {
      rows.push(() => {
        const v = readJson(file);
        const notes = strOf(v?.notes);
        const prUrl = strOf(v?.prUrl);
        const outcome = strOf(v?.outcome);
        const completedAt = strOf(v?.completedAt);
        return {
          taskId,
          state,
          ...(outcome ? { outcome } : {}),
          ...(notes ? { notes } : {}),
          ...(prUrl ? { prUrl } : {}),
          ...(completedAt ? { completedAt } : {}),
          ...prFacts(taskId, prUrl),
        };
      });
    }
  }
  const page = paginate(rows, opts);
  return { ...page, items: page.items.map((make) => make()) };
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
