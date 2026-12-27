/**
 * The warnings about the host (AISDLC-1739): their thresholds, the text of one and the file the
 * control service keeps the open ones in. The service raises and closes them, because it keeps
 * running when launchd jobs do not; the gap watchdog and `resources.limits` read them from here.
 * A warning never stops a session, holds the drain or restarts the host.
 *
 * @module hierarchy/host-warnings
 */

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { SERVICE_STALE_MS } from './control-registry.js';
import { watchdogLabel, watchdogPlistPath } from './watchdog-job.js';

export const HOST_WARNINGS_FILE = 'host-warnings.json';

const MINUTE_MS = 60_000;

export const HOST_WARNING_THRESHOLDS = {
  /** Free disk under this percentage of the volume, for {@link sustainedMs}. */
  diskFreePercent: 10,
  /** Disk and memory: how long the condition holds before the warning. */
  sustainedMs: 5 * MINUTE_MS,
  /** Load over this many times the core count, for {@link loadMs}. */
  loadPerCore: 2,
  loadMs: 15 * MINUTE_MS,
  /** Estimated process launches since the last restart of the host. */
  launches: 1_500_000_000,
  /** A launchd job with no completed run for this long. */
  jobSilentMs: 5 * MINUTE_MS,
  /** A last exit code that warns at once: the job could not be started. */
  jobExitCode: 78,
} as const;

export type HostWarningKind = 'disk' | 'memory' | 'load' | 'launches' | 'launchd' | 'transcripts';

export interface HostWarning {
  /** One open warning per id; the id is the kind. */
  id: HostWarningKind;
  /** When the condition began. */
  since: string;
  raisedAt: string;
  /** What is wrong. */
  what: string;
  value: string;
  limit: string;
  /** The next step. */
  next: string;
}

/** The sentence of a warning, without how long it has lasted. */
export const hostWarningText = (w: HostWarning): string =>
  `${w.what}: ${w.value}, limit ${w.limit}. ${w.next}`;

/** The same with how long, for a reader that shows no age of its own. */
export function hostWarningDetail(w: HostWarning, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(w.since)) / MINUTE_MS));
  return `${w.what} for ${minutes} min: ${w.value}, limit ${w.limit}. ${w.next}`;
}

export interface HostWarningsState {
  updatedAt: string;
  warnings: HostWarning[];
}

export function readHostWarningsFile(file: string): HostWarningsState | undefined {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) as Partial<HostWarningsState>;
    if (typeof s.updatedAt !== 'string' || !Array.isArray(s.warnings)) return undefined;
    return {
      updatedAt: s.updatedAt,
      warnings: s.warnings.filter(
        (w) => typeof w?.id === 'string' && typeof w.since === 'string' && !!w.raisedAt,
      ),
    };
  } catch {
    return undefined;
  }
}

/** The open warnings of a service that still writes the file; a stopped service raises nothing. */
export function readOpenHostWarnings(file: string, now: Date): HostWarning[] {
  const state = readHostWarningsFile(file);
  if (!state || now.getTime() - Date.parse(state.updatedAt) > SERVICE_STALE_MS) return [];
  return state.warnings;
}

export function writeHostWarningsFile(file: string, state: HostWarningsState): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

/**
 * The gap watchdog job of one project: its label and when it last completed a run (the time it was
 * installed when it never has). Undefined when the job is not installed. Reads files only, so it
 * works on a host that can start no process.
 */
export function watchdogLastRun(
  projectRoot: string,
  home: string,
): { label: string; at: number } | undefined {
  const boardDir = path.join(projectRoot, '.ai-sdlc', 'dispatch');
  const label = watchdogLabel(boardDir);
  let installed: number;
  try {
    installed = statSync(watchdogPlistPath(home, label)).mtimeMs;
  } catch {
    return undefined;
  }
  let at = NaN;
  try {
    const report = JSON.parse(
      readFileSync(path.join(boardDir, 'watchdog-report.json'), 'utf8'),
    ) as { startedAt?: string };
    at = Date.parse(report.startedAt ?? '');
  } catch {
    /* no run yet */
  }
  return { label, at: Number.isFinite(at) ? Math.max(at, installed) : installed };
}
