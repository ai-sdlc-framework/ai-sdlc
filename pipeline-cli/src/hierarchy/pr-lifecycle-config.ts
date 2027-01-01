/**
 * Reader for `.ai-sdlc/pr-lifecycle.yaml` (RFC-0054, Configuration). The file
 * holds operational keys only; a missing file or key falls back to the code
 * default. Trust constants (docs-only paths, release branch prefix, task-id
 * pattern) are code-owned and deliberately not readable from here. Every
 * Read from the BASE branch only (`git show <baseRef>:<path>`), like
 * `steps/reviewer-set.ts` and `routing/load-table.ts`: a working-tree edit has
 * no effect, so a PR cannot loosen the loop guard for its own run (RFC-0056
 * OQ-3, AISDLC-994). Every top-level `spec` key must have a reader registered in
 * {@link PR_LIFECYCLE_KEY_READERS}; a test fails the build on an unread key.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { load as yamlLoad } from 'js-yaml';

import { DEFAULT_MAX_CI_ROUNDS } from './reconcile.js';
import {
  WORKTREE_SWEEP_DEFAULTS,
  type WorktreeSweepConfig,
} from '../steps/00-worktree-disposition.js';
import { BUSY_INTERVAL_MS, IDLE_INTERVAL_MS } from './scheduler.js';

export interface PrLifecycleConfig {
  /** How many times one `(action, headSha)` may run; the next one parks to the planner. */
  maxSameHeadActions: number;
  /** AISDLC-1231: automatic CI rounds on one PR; the next one routes to the planner. */
  maxCiRounds: number;
  webhook: {
    port: number;
    debounceMs: number;
    /** Minutes without an event, with PR activity, before health is degraded (AISDLC-1157). */
    staleAfterMinutes: number;
    /** Minutes without an event, with PR activity, before health is down (AISDLC-1157). */
    downAfterMinutes: number;
  };
  reconcile: { timerOpenMs: number; timerIdleMs: number };
  /**
   * Ceiling of the retired typed executor clear (AISDLC-1000). AISDLC-1465 deleted that path; the key is
   * still parsed so the committed yaml keeps a reader, and nothing acts on it.
   */
  clear: { handshakeCeilingMs: number };
  /** `up` refuses on low memory or high load only when `resourceGate` is true (default false). */
  hierarchy: {
    resourceGate: boolean;
    worktrees: WorktreeSweepConfig;
    /** AISDLC-1522: when the operating-system job runs `restart --all`; absent means no job is installed. */
    scheduledRestart?: ScheduledRestartSchedule;
  };
  /**
   * AISDLC-1523: per-row limit overrides of the gap watchdog, in seconds, keyed by hand-off row id. Only a
   * row with no limit today reads one (see {@link WATCHDOG_OVERRIDABLE_ROWS}); the file is never edited here.
   */
  watchdog: { limitSeconds: Record<string, number> };
}

/**
 * AISDLC-1522: the schedule of the restart job. `hour` (and `minute`, default 0) runs it daily at that
 * local time; `everyHours` runs it at that interval. There is no default: no key, no job.
 */
export interface ScheduledRestartSchedule {
  hour?: number;
  minute?: number;
  everyHours?: number;
}

/** Read `hierarchy.scheduledRestart`; undefined when absent or not valid. */
function readScheduledRestart(raw: unknown): ScheduledRestartSchedule | undefined {
  const o = obj(raw);
  if (!o) return undefined;
  const int = (v: unknown, lo: number, hi: number): number | undefined =>
    typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined;
  const every = int(o.everyHours, 1, 24 * 31);
  if (every !== undefined) return { everyHours: every };
  const hour = int(o.hour, 0, 23);
  if (hour === undefined) return undefined;
  return { hour, minute: int(o.minute, 0, 59) ?? 0 };
}

/** The hand-off rows with no limit today, whose limit `watchdog.limitSeconds` may override (AISDLC-1523). */
export const WATCHDOG_OVERRIDABLE_ROWS = [
  'brief-to-queue',
  'claim-to-verdict',
  'verdict-to-dispatch',
  'failed-verdict',
  'control-line',
  'escalation-to-answer',
  'decision-to-research',
] as const;

/** Default webhook receiver port (webhook.ts re-exports it). */
export const DEFAULT_WEBHOOK_PORT = 8765;

/** Receiver debounce default (mirrors `DEFAULT_DEBOUNCE_MS` in the webhook receiver). */
const DEFAULT_WEBHOOK_DEBOUNCE_MS = 5000;
const DEFAULT_WEBHOOK_STALE_AFTER_MINUTES = 30;
const DEFAULT_WEBHOOK_DOWN_AFTER_MINUTES = 120;

export const PR_LIFECYCLE_DEFAULTS: PrLifecycleConfig = {
  maxSameHeadActions: 1,
  maxCiRounds: DEFAULT_MAX_CI_ROUNDS,
  webhook: {
    port: DEFAULT_WEBHOOK_PORT,
    debounceMs: DEFAULT_WEBHOOK_DEBOUNCE_MS,
    staleAfterMinutes: DEFAULT_WEBHOOK_STALE_AFTER_MINUTES,
    downAfterMinutes: DEFAULT_WEBHOOK_DOWN_AFTER_MINUTES,
  },
  reconcile: { timerOpenMs: BUSY_INTERVAL_MS, timerIdleMs: IDLE_INTERVAL_MS },
  clear: { handshakeCeilingMs: 30_000 },
  hierarchy: { resourceGate: false, worktrees: { ...WORKTREE_SWEEP_DEFAULTS } },
  watchdog: { limitSeconds: {} },
};

/** Each `spec` key in the yaml, mapped to the function that reads it from the loaded config. */
export const PR_LIFECYCLE_KEY_READERS: Readonly<Record<string, (c: PrLifecycleConfig) => unknown>> =
  {
    noTaskBranchPrefixes: () => undefined, // read by CI through scripts/read-pr-lifecycle.mjs
    loopGuard: (c) => [c.maxSameHeadActions, c.maxCiRounds],
    webhook: (c) => c.webhook,
    reconcile: (c) => c.reconcile,
    clear: (c) => c.clear,
    hierarchy: (c) => c.hierarchy,
    watchdog: (c) => c.watchdog,
  };

const pick = (v: unknown, d: number, int = false): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 && (!int || Number.isInteger(v)) ? v : d;

type Raw = Record<string, unknown> | undefined;
const obj = (v: unknown): Raw =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

export const PR_LIFECYCLE_PATH = '.ai-sdlc/pr-lifecycle.yaml';

/** The file text as committed on `baseRef`, or null on any failure. */
export function readPrLifecycleFromBaseRef(projectDir: string, baseRef: string): string | null {
  try {
    return execFileSync('git', ['show', `${baseRef}:${PR_LIFECYCLE_PATH}`], {
      cwd: projectDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

export function loadPrLifecycleConfig(
  projectDir: string,
  baseRef = 'origin/main',
): PrLifecycleConfig {
  const key = `${projectDir}\0${baseRef}`;
  let config = memo?.get(key);
  if (!config) {
    config = parsePrLifecycleConfig(readPrLifecycleFromBaseRef(projectDir, baseRef));
    memo?.set(key, config);
  }
  return config;
}

let memo: Map<string, PrLifecycleConfig> | undefined;

/**
 * Read the committed file once for all of `fn`'s calls (AISDLC-1838): each read starts a `git`
 * process. Synchronous only; the memo ends when `fn` returns or throws.
 */
export function withPrLifecycleMemo<T>(fn: () => T): T {
  const prior = memo;
  memo = prior ?? new Map();
  try {
    return fn();
  } finally {
    memo = prior;
  }
}

/** `hierarchy.autoUpdate` (AISDLC-1995): on when absent; `problem` means nothing may be updated. */
export type AutoUpdateSetting = { enabled: boolean } | { problem: string };

/** The setting in the file text (null: no file). Only a boolean or an absent key is accepted. */
export function parseAutoUpdate(text: string | null): AutoUpdateSetting {
  // The yaml library refuses an empty document; a file of blanks and comments sets nothing.
  if (text === null || text.split('\n').every((l) => /^\s*(#|$)/.test(l))) return { enabled: true };
  let doc: unknown;
  try {
    doc = yamlLoad(text);
  } catch {
    return { problem: `${PR_LIFECYCLE_PATH} cannot be parsed` };
  }
  let node = doc;
  for (const key of ['spec', 'hierarchy', 'autoUpdate']) {
    if (node === undefined || node === null) return { enabled: true };
    const map = obj(node);
    if (!map) return { problem: `${PR_LIFECYCLE_PATH}: the parent of '${key}' is not a mapping` };
    node = map[key];
  }
  if (node === undefined) return { enabled: true };
  if (typeof node === 'boolean') return { enabled: node };
  return { problem: `${PR_LIFECYCLE_PATH}: hierarchy.autoUpdate is not true or false` };
}

/**
 * Read the setting as committed on `baseRef`; the working tree only where that ref does not exist
 * (a repository with no remote). A file that is there but cannot be read is a problem, not absent.
 */
export function readAutoUpdateSetting(
  projectDir: string,
  baseRef = 'origin/main',
): AutoUpdateSetting {
  const git = (args: string[]): string =>
    execFileSync('git', args, {
      cwd: projectDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const unreadable = { problem: `${PR_LIFECYCLE_PATH} cannot be read` };
  let onRef = true;
  try {
    git(['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`]);
  } catch {
    onRef = false;
  }
  if (onRef) {
    try {
      if (git(['ls-tree', baseRef, '--', PR_LIFECYCLE_PATH]).trim() === '') {
        return { enabled: true };
      }
      return parseAutoUpdate(git(['show', `${baseRef}:${PR_LIFECYCLE_PATH}`]));
    } catch {
      return unreadable;
    }
  }
  try {
    return parseAutoUpdate(readFileSync(path.join(projectDir, PR_LIFECYCLE_PATH), 'utf8'));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { enabled: true } : unreadable;
  }
}

/** The overrides the watchdog block holds: a positive number of seconds for a row that may be overridden. */
function readWatchdogLimits(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const limits = obj(obj(raw)?.limitSeconds);
  for (const id of WATCHDOG_OVERRIDABLE_ROWS) {
    const v = limits?.[id];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[id] = v;
  }
  return out;
}

/** Parse the file text (null: absent) into a config; a bad key or bad yaml falls back to the defaults. */
export function parsePrLifecycleConfig(text: string | null): PrLifecycleConfig {
  const d = PR_LIFECYCLE_DEFAULTS;
  const defaults = (): PrLifecycleConfig => ({
    maxSameHeadActions: d.maxSameHeadActions,
    maxCiRounds: d.maxCiRounds,
    webhook: { ...d.webhook },
    reconcile: { ...d.reconcile },
    clear: { ...d.clear },
    hierarchy: { ...d.hierarchy, worktrees: { ...d.hierarchy.worktrees } },
    watchdog: { limitSeconds: {} },
  });
  if (text === null) return defaults();
  try {
    const spec = obj(obj(yamlLoad(text))?.spec);
    const webhook = obj(spec?.webhook);
    const reconcile = obj(spec?.reconcile);
    const clear = obj(spec?.clear);
    const wt = obj(obj(spec?.hierarchy)?.worktrees);
    const scheduledRestart = readScheduledRestart(obj(spec?.hierarchy)?.scheduledRestart);
    const w = d.hierarchy.worktrees;
    return {
      maxSameHeadActions: pick(
        obj(spec?.loopGuard)?.maxSameHeadActions,
        d.maxSameHeadActions,
        true,
      ),
      maxCiRounds: pick(obj(spec?.loopGuard)?.maxCiRounds, d.maxCiRounds, true),
      webhook: {
        port: pick(webhook?.port, d.webhook.port, true),
        debounceMs: pick(webhook?.debounceMs, d.webhook.debounceMs),
        staleAfterMinutes: pick(webhook?.staleAfterMinutes, d.webhook.staleAfterMinutes),
        downAfterMinutes: pick(webhook?.downAfterMinutes, d.webhook.downAfterMinutes),
      },
      reconcile: {
        timerOpenMs: pick(reconcile?.timerOpenMs, d.reconcile.timerOpenMs),
        timerIdleMs: pick(reconcile?.timerIdleMs, d.reconcile.timerIdleMs),
      },
      clear: {
        handshakeCeilingMs: pick(clear?.handshakeCeilingMs, d.clear.handshakeCeilingMs, true),
      },
      hierarchy: {
        resourceGate: obj(spec?.hierarchy)?.resourceGate === true,
        worktrees: {
          sweepEveryTicks: pick(wt?.sweepEveryTicks, w.sweepEveryTicks, true),
          ceiling: pick(wt?.ceiling, w.ceiling, true),
          noPrGraceMs: pick(wt?.noPrGraceMs, w.noPrGraceMs),
          staleMs: pick(wt?.staleMs, w.staleMs),
          sentinelMs: pick(wt?.sentinelMs, w.sentinelMs),
          triageThreshold: pick(wt?.triageThreshold, w.triageThreshold, true),
        },
        ...(scheduledRestart ? { scheduledRestart } : {}),
      },
      watchdog: { limitSeconds: readWatchdogLimits(spec?.watchdog) },
    };
  } catch {
    return defaults();
  }
}
