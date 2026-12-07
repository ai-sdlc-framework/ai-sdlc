/**
 * Scheduler hook (AISDLC-1513). When `scheduler.url` is set in `<board-dir>/config.json`, each dispatch
 * tick loads a scheduler plugin resolved from the adopter's install and calls it once with a read-only
 * board view. Upstream ships only the hook and its contract; the plugin is adopter code and is never
 * imported by name here. Contract: `docs/operations/scheduler-hook.md`.
 *
 * With `scheduler.url` unset nothing here touches the board: one read of `config.json` (the same file
 * the context thresholds already use), no module resolution, no writes.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { collectVerdicts, listBoard } from '../dispatch/board.js';
import { extractBlockedReasonFromFile, findTaskFileRelative } from '../dor/dispatch-readiness.js';
import type { EnqueueEntry } from '../dispatch/enqueue.js';
import { isDispatchableFalse } from './held-triage.js';
import { readHold } from './hold.js';
import { configPath } from './thresholds.js';

/** Time limit for one plugin call when `scheduler.timeoutMs` is not set. */
export const DEFAULT_SCHEDULER_TIMEOUT_MS = 10_000;

/** The `scheduler` block of `<board-dir>/config.json`. */
export interface SchedulerConfig {
  /** The scheduler service address. Setting it turns the hook on. */
  url: string;
  /** Package name or path of the plugin, resolved from the adopter's install (relative paths from the repo root). */
  plugin?: string;
  /** Time limit for one plugin call, in milliseconds. */
  timeoutMs: number;
}

/** One board entry in the read-only view. */
export interface SchedulerBoardEntry {
  taskId: string;
}

/** A verdict in the read-only view. */
export interface SchedulerVerdictView {
  taskId: string;
  outcome: string;
}

/** What a plugin sees each tick: ids and states only, never manifests or file paths. */
export interface SchedulerBoardView {
  queue: readonly SchedulerBoardEntry[];
  blocked: readonly SchedulerBoardEntry[];
  inflight: readonly SchedulerBoardEntry[];
  verdicts: readonly SchedulerVerdictView[];
}

/** The one call a plugin gets each tick. */
export interface SchedulerTickContext {
  /** Read-only snapshot taken just before the call. */
  board: SchedulerBoardView;
  /** The roster's dispatch worker id (the scheduler's own name when it ticks as the scheduler). */
  workerId: string;
  /** The configured `scheduler.url`. */
  url: string;
  /**
   * Enqueue manifests through the validation of `cli-dispatch enqueue`. Refused while the board is
   * held, and for a task with `dispatchable: false` or a `blocked.reason`. Throws on a refusal; nothing
   * is written for a refused batch.
   */
  enqueue(entries: EnqueueEntry[]): string[];
}

/** What an adopter's plugin module exports: a function `tick` (named export or default export). */
export interface SchedulerPlugin {
  tick(ctx: SchedulerTickContext): void | Promise<void>;
}

/** Outcome of one hook run, as written to `scheduler-hook.json` and read by `status`. */
export interface SchedulerHookState {
  at: string;
  status: 'ok' | 'failed';
  /** First line of the failure; set only when `status` is `failed`. */
  reason?: string;
}

export interface SchedulerHookDeps {
  boardDir: string;
  workerId: string;
  /** Repo root: plugin resolution and task-file lookup start here. */
  workDir: string;
  now: () => Date;
  /** The tick's enqueue (`enqueueTasks` with the tick's defaults). */
  enqueue: (entries: EnqueueEntry[]) => string[];
  /** Test seam: loads the plugin module. Default resolves `spec` from `workDir` and imports it. */
  loadPlugin?: (spec: string, workDir: string) => Promise<unknown>;
}

const STATE_FILE = 'scheduler-hook.json';
const LOG_FILE = 'scheduler-hook-events.jsonl';

/** The `scheduler` block when `scheduler.url` is set; undefined otherwise (the hook is off). */
export function readSchedulerConfig(boardDir: string): SchedulerConfig | undefined {
  try {
    const file = configPath(boardDir);
    if (!existsSync(file)) return undefined;
    const doc = JSON.parse(readFileSync(file, 'utf-8')) as { scheduler?: unknown };
    const s = doc.scheduler;
    if (!s || typeof s !== 'object') return undefined;
    const block = s as Record<string, unknown>;
    const url = block['url'];
    if (typeof url !== 'string' || url.trim() === '') return undefined;
    const plugin = block['plugin'];
    const timeout = block['timeoutMs'];
    return {
      url,
      ...(typeof plugin === 'string' && plugin.trim() !== '' ? { plugin } : {}),
      timeoutMs:
        typeof timeout === 'number' && Number.isInteger(timeout) && timeout > 0
          ? timeout
          : DEFAULT_SCHEDULER_TIMEOUT_MS,
    };
  } catch {
    return undefined;
  }
}

/** True when the hook is configured. `hostWatchCheck` uses it to tick an empty queue. */
export function schedulerHookConfigured(boardDir: string): boolean {
  return readSchedulerConfig(boardDir) !== undefined;
}

/** Resolve `spec` from the adopter's install (or as a path from the repo root) and import it. */
async function importFromInstall(spec: string, workDir: string): Promise<unknown> {
  const isPath = spec.startsWith('.') || path.isAbsolute(spec);
  const resolved = isPath
    ? path.resolve(workDir, spec)
    : createRequire(path.join(workDir, 'package.json')).resolve(spec);
  return import(pathToFileURL(resolved).href);
}

function pluginOf(mod: unknown): SchedulerPlugin | undefined {
  const m = mod as { tick?: unknown; default?: unknown } | null;
  if (m && typeof m.tick === 'function') return m as SchedulerPlugin;
  const d = m?.default as { tick?: unknown } | undefined;
  if (d && typeof d.tick === 'function') return d as SchedulerPlugin;
  return undefined;
}

function boardView(boardDir: string, now: () => Date): SchedulerBoardView {
  const entries = listBoard(boardDir, now);
  const of = (state: string): SchedulerBoardEntry[] =>
    entries.filter((e) => e.state === state).map((e) => ({ taskId: e.taskId }));
  return {
    queue: of('queue'),
    blocked: of('blocked'),
    inflight: of('inflight'),
    verdicts: collectVerdicts(boardDir).map((v) => ({ taskId: v.taskId, outcome: v.outcome })),
  };
}

/** Throws when the board is held or any entry names a task the board must not queue. */
function guardEnqueue(deps: SchedulerHookDeps, entries: readonly EnqueueEntry[]): EnqueueEntry[] {
  const held = readHold(deps.boardDir);
  if (held) throw new Error(`board is held (${held.reason}); nothing was enqueued`);
  const clean: EnqueueEntry[] = [];
  for (const e of entries) {
    const rel = findTaskFileRelative(e.taskId, deps.workDir);
    if (rel) {
      const abs = path.join(deps.workDir, rel);
      let raw = '';
      try {
        raw = readFileSync(abs, 'utf-8');
      } catch {
        /* enqueueTasks reports an unreadable or missing task file */
      }
      if (isDispatchableFalse(raw)) {
        throw new Error(`task ${e.taskId} is dispatchable: false; nothing was enqueued`);
      }
      const blocked = extractBlockedReasonFromFile(abs);
      if (blocked !== null) {
        throw new Error(`task ${e.taskId} has blocked.reason (${blocked}); nothing was enqueued`);
      }
    }
    // Only the ordering fields cross the boundary; the manifest itself is built by enqueueTasks.
    clean.push({
      taskId: e.taskId,
      ...(e.after ? { after: [...e.after] } : {}),
      ...(e.sequenceGroup ? { sequenceGroup: e.sequenceGroup } : {}),
      ...(e.priority !== undefined ? { priority: e.priority } : {}),
      ...(e.wave !== undefined ? { wave: e.wave } : {}),
    });
  }
  return clean;
}

function record(deps: SchedulerHookDeps, state: SchedulerHookState): void {
  try {
    mkdirSync(deps.boardDir, { recursive: true });
    const target = path.join(deps.boardDir, STATE_FILE);
    const tmp = `${target}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf-8');
    renameSync(tmp, target);
    if (state.status === 'failed') {
      appendFileSync(
        path.join(deps.boardDir, LOG_FILE),
        JSON.stringify({ event: 'scheduler-hook-failed', worker: deps.workerId, ...state }) + '\n',
        'utf-8',
      );
    }
  } catch {
    /* the record is observability; it must never stop the tick */
  }
}

async function callPlugin(
  deps: SchedulerHookDeps,
  cfg: SchedulerConfig,
  plugin: SchedulerPlugin,
): Promise<void> {
  const ctx: SchedulerTickContext = {
    board: boardView(deps.boardDir, deps.now),
    workerId: deps.workerId,
    url: cfg.url,
    enqueue: (entries) => deps.enqueue(guardEnqueue(deps, entries)),
  };
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`scheduler plugin exceeded ${cfg.timeoutMs} ms`)),
      cfg.timeoutMs,
    );
    timer.unref();
  });
  try {
    await Promise.race([Promise.resolve().then(() => plugin.tick(ctx)), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run the hook for one tick. Returns undefined when `scheduler.url` is unset (nothing is read beyond the
 * config, nothing is written). Never throws: a plugin that fails to resolve, throws or times out is
 * recorded and skipped.
 */
export async function runSchedulerHook(
  deps: SchedulerHookDeps,
): Promise<SchedulerHookState | undefined> {
  const cfg = readSchedulerConfig(deps.boardDir);
  if (!cfg) return undefined;
  let state: SchedulerHookState;
  try {
    if (!cfg.plugin) throw new Error('scheduler.url is set but scheduler.plugin is not');
    let mod: unknown;
    try {
      mod = await (deps.loadPlugin ?? importFromInstall)(cfg.plugin, deps.workDir);
    } catch (err) {
      throw new Error(
        `scheduler plugin '${cfg.plugin}' did not resolve: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
    const plugin = pluginOf(mod);
    if (!plugin)
      throw new Error(`scheduler plugin '${cfg.plugin}' does not export a tick function`);
    await callPlugin(deps, cfg, plugin);
    state = { at: deps.now().toISOString(), status: 'ok' };
  } catch (err) {
    const reason = (err instanceof Error ? err.message : String(err)).split('\n')[0] ?? 'unknown';
    state = { at: deps.now().toISOString(), status: 'failed', reason };
  }
  record(deps, state);
  return state;
}

/** The last recorded hook run, for `status`; undefined when the hook is off or has not run. */
export function readSchedulerHookState(boardDir: string): SchedulerHookState | undefined {
  if (!schedulerHookConfigured(boardDir)) return undefined;
  try {
    const raw = JSON.parse(
      readFileSync(path.join(boardDir, STATE_FILE), 'utf-8'),
    ) as Partial<SchedulerHookState>;
    if (raw.status !== 'ok' && raw.status !== 'failed') return undefined;
    return {
      at: typeof raw.at === 'string' ? raw.at : '',
      status: raw.status,
      ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}),
    };
  } catch {
    return undefined;
  }
}

/** The `status` line: failure named, ok quiet-but-visible, never silent while configured. */
export function formatSchedulerHook(boardDir: string): string | undefined {
  const cfg = readSchedulerConfig(boardDir);
  if (!cfg) return undefined;
  if (!cfg.plugin)
    return 'scheduler hook: FAILED (scheduler.url is set but scheduler.plugin is not)';
  const s = readSchedulerHookState(boardDir);
  if (!s) return `scheduler hook: configured (${cfg.plugin}), not run yet`;
  return s.status === 'failed'
    ? `scheduler hook: FAILED at ${s.at}: ${s.reason ?? 'unknown'}`
    : `scheduler hook: ok (${cfg.plugin}, last run ${s.at})`;
}
