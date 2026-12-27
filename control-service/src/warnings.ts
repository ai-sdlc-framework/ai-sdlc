/**
 * The warnings about the host (AISDLC-1739). Each sample of the sampler is checked here; a warning
 * is raised once, when its condition has held long enough, and closed when a reading shows that the
 * condition ended. A reading that could not be made changes nothing. Nothing is stopped or held.
 */

import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import os from 'node:os';
import {
  HOST_WARNING_THRESHOLDS as LIMITS,
  MIN_AVAILABLE_BYTES,
  readHostWarningsFile,
  TRANSCRIPT_GB,
  TRANSCRIPT_WARN_PERCENT,
  watchdogLastRun,
  writeHostWarningsFile,
  type HostWarning,
  type HostWarningKind,
  type TranscriptStatus,
} from '@ai-sdlc/pipeline-cli/hierarchy';
import type { FileLog } from '@ai-sdlc/reference/log';
import { now as clockNow } from './clock.js';
import { within, type ResourceSample } from './sampler.js';

const MINUTE_MS = 60_000;
/** A longer pause between two readings (a sleeping host) starts the duration again. */
const MAX_READING_GAP_MS = 2 * MINUTE_MS;
/** A silent job is confirmed this long, so a host that just woke raises nothing. */
const SILENT_CONFIRM_MS = MINUTE_MS;
const READ_TIMEOUT_MS = 2000;
const MAX_NAMED_JOBS = 3;
const JOB_PREFIX = 'com.ai-sdlc.';

export interface LaunchJob {
  label: string;
  /** The last exit code; negative is the signal that ended it. */
  exitCode: number;
}

export interface WarningSystem {
  platform: NodeJS.Platform;
  /** Free space of the volume that holds `dir`, in percent; null when not read. */
  diskFreePercent(dir: string): Promise<number | null>;
  /** The loaded launchd jobs of ai-sdlc; null when they cannot be listed. */
  launchJobs(): Promise<LaunchJob[] | null>;
  /** The watchdog job of a project and its last completed run, when installed. */
  lastRun(projectRoot: string): { label: string; at: number } | undefined;
}

/** Reads `launchctl list`: `PID<tab>Status<tab>Label`. */
export function parseLaunchctlList(stdout: string): LaunchJob[] {
  return stdout
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((c) => c.length === 3 && c[2]!.startsWith(JOB_PREFIX))
    .map((c) => ({ label: c[2]!, exitCode: Number(c[1]) }));
}

export const systemWarnings: WarningSystem = {
  platform: process.platform,
  async diskFreePercent(dir) {
    try {
      const s = await within(READ_TIMEOUT_MS, statfs(dir));
      return s && s.blocks > 0 ? (s.bavail / s.blocks) * 100 : null;
    } catch {
      return null;
    }
  },
  launchJobs: () =>
    new Promise((resolve) => {
      try {
        execFile('/bin/launchctl', ['list'], { timeout: 5000 }, (err, stdout) =>
          resolve(err ? null : parseLaunchctlList(stdout)),
        );
      } catch {
        resolve(null);
      }
    }),
  lastRun: (root) => watchdogLastRun(root, os.homedir()),
};

type Text = Pick<HostWarning, 'what' | 'value' | 'limit' | 'next'>;
/** The condition holds (and for how long it must), has ended, or was not read (absent). */
type Reading = { holds: true; forMs: number; text: Text } | { holds: false };
type Readings = Partial<Record<HostWarningKind, Reading>>;

const percent = (n: number): string => `${Number(n.toFixed(1))}%`;
const gib = (mb: number): string => `${(mb / 1024).toFixed(1)} GiB`;

function hostReadings(sample: ResourceSample, open: HostWarning[], at: number): Readings {
  const out: Readings = {};
  const { host } = sample;
  if (!host) return out;

  if (host.availMb !== null && host.swapMb !== null) {
    const floorMb = MIN_AVAILABLE_BYTES / 1024 ** 2;
    out.memory =
      host.swapMb > 0 && host.availMb < floorMb
        ? {
            holds: true,
            forMs: LIMITS.sustainedMs,
            text: {
              what: 'memory is low and swap is in use',
              value: `${gib(host.availMb)} available, ${gib(host.swapMb)} swap`,
              limit: `${gib(floorMb)} available`,
              next: 'Stop executors or close programs.',
            },
          }
        : { holds: false };
  }

  const load = host.load[0];
  if (load !== undefined) {
    const max = LIMITS.loadPerCore * host.cores;
    out.load =
      load > max
        ? {
            holds: true,
            forMs: LIMITS.loadMs,
            text: {
              what: 'load is high',
              value: `${load}`,
              limit: `${max} (${host.cores} cores)`,
              next: 'Check the busiest processes and lower the executor count.',
            },
          }
        : { holds: false };
  }

  const launched = sample.launch?.sinceBootEst;
  if (typeof launched === 'number' && launched > LIMITS.launches) {
    out.launches = {
      holds: true,
      forMs: 0,
      text: {
        what: 'many processes were started since the last restart',
        value: `about ${(launched / 1e9).toFixed(2)} billion`,
        limit: `${LIMITS.launches / 1e9} billion`,
        next: 'Restart the host when convenient; this limit is suspected, not proven.',
      },
    };
  } else {
    // The estimate starts again with the service, so only a restart of the host ends this.
    const raised = open.find((w) => w.id === 'launches');
    if (raised && at - host.upSec * 1000 > Date.parse(raised.raisedAt)) {
      out.launches = { holds: false };
    }
  }
  return out;
}

async function diskReading(
  system: WarningSystem,
  projects: ReadonlyArray<{ id: string; root: string }>,
): Promise<Reading | undefined> {
  const read = await Promise.all(
    projects.map(async (p) => ({ id: p.id, free: await system.diskFreePercent(p.root) })),
  );
  const least = read
    .filter((r): r is { id: string; free: number } => r.free !== null)
    .sort((a, b) => a.free - b.free)[0];
  if (!least) return undefined;
  if (least.free >= LIMITS.diskFreePercent) return { holds: false };
  return {
    holds: true,
    forMs: LIMITS.sustainedMs,
    text: {
      what: `free disk is low on the volume of ${least.id}`,
      value: `${percent(least.free)} free`,
      limit: `${LIMITS.diskFreePercent}% free`,
      next: 'Free space: run cli-hierarchy sweep-worktrees and ai-sdlc doctor.',
    },
  };
}

async function launchdReading(
  system: WarningSystem,
  projects: ReadonlyArray<{ root: string }>,
  at: number,
): Promise<Reading | undefined> {
  if (system.platform !== 'darwin') return undefined;
  const jobs = await system.launchJobs();
  const refused = (jobs ?? []).filter((j) => j.exitCode === LIMITS.jobExitCode);
  const silent = projects
    .map((p) => system.lastRun(p.root))
    .filter((r) => r !== undefined)
    .filter((r) => at - r.at > LIMITS.jobSilentMs - SILENT_CONFIRM_MS);
  if (refused.length === 0 && silent.length === 0) {
    return jobs ? { holds: false } : undefined;
  }
  const short = (label: string): string => label.slice(JOB_PREFIX.length);
  const named = new Map<string, string>(
    refused.map((j) => [j.label, `${short(j.label)} exit code ${j.exitCode}`]),
  );
  for (const r of silent) {
    const code = jobs?.find((j) => j.label === r.label)?.exitCode;
    named.set(
      r.label,
      `${short(r.label)} no completed run for ${Math.floor((at - r.at) / MINUTE_MS)} min, ` +
        `exit code ${code ?? 'unknown'}`,
    );
  }
  const list = [...named.values()];
  const more = list.length - MAX_NAMED_JOBS;
  return {
    holds: true,
    forMs: refused.length > 0 ? 0 : SILENT_CONFIRM_MS,
    text: {
      what: `${list.length} launchd job(s) of ai-sdlc fail`,
      value: list.slice(0, MAX_NAMED_JOBS).join('; ') + (more > 0 ? `; and ${more} more` : ''),
      limit: `a completed run every ${LIMITS.jobSilentMs / MINUTE_MS} min, no exit code ${LIMITS.jobExitCode}`,
      next: 'New processes may be failing on the whole host: try a new command, then restart the host.',
    },
  };
}

const gb = (bytes: number): string => `${(bytes / TRANSCRIPT_GB).toFixed(1)} GB`;

/** The stored figures against the stored limit (AISDLC-1815). The warning deletes nothing. */
function transcriptReading(status: TranscriptStatus | undefined): Reading | undefined {
  if (!status || status.bytes === null) return undefined;
  const limit = status.limitGb * TRANSCRIPT_GB;
  const near = status.bytes >= (limit * TRANSCRIPT_WARN_PERCENT) / 100;
  const expected = status.expectedBytes;
  if (!near && (expected === null || expected <= limit)) return { holds: false };
  return {
    holds: true,
    forMs: 0,
    text: {
      what: near
        ? 'agent transcripts are near their size limit'
        : 'agent transcripts are expected to pass their size limit',
      value: `${gb(status.bytes)} now${expected === null ? '' : `, ${gb(expected)} expected at ${status.days} days`}`,
      limit: `${status.limitGb} GB (warns from ${TRANSCRIPT_WARN_PERCENT}%)`,
      next: 'In Settings, keep fewer days or raise the limit; nothing is deleted by the limit.',
    },
  };
}

export interface WarningMonitorOptions {
  /** The figures of the transcripts of this machine. */
  transcripts?: () => TranscriptStatus;
  /** Where the open warnings are kept; the gap watchdog reads it. */
  file: string;
  log: FileLog;
  projects: () => ReadonlyArray<{ id: string; root: string }>;
  /** A warning was raised or closed. */
  onChange?: () => void;
  system?: WarningSystem;
  now?: () => Date;
}

export interface WarningMonitor {
  /** The open warnings. */
  open(): HostWarning[];
  /** Checks one sample; a check still running is not overlapped. */
  check(sample: ResourceSample): Promise<void>;
}

export function createWarningMonitor(opts: WarningMonitorOptions): WarningMonitor {
  const system = opts.system ?? systemWarnings;
  const now = opts.now ?? clockNow;
  // A restarted service keeps what was open, so the planner is not told again.
  const open = new Map((readHostWarningsFile(opts.file)?.warnings ?? []).map((w) => [w.id, w]));
  const pending = new Map<HostWarningKind, { since: number; last: number }>();
  let running = false;

  function apply(id: HostWarningKind, reading: Reading, at: number): boolean {
    const raised = open.get(id);
    if (!reading.holds) {
      pending.delete(id);
      if (!raised) return false;
      open.delete(id);
      opts.log.info('host warning closed', { attrs: { id } });
      return true;
    }
    const before = pending.get(id);
    const since = before && at - before.last <= MAX_READING_GAP_MS ? before.since : at;
    pending.set(id, { since, last: at });
    if (raised) {
      open.set(id, { ...raised, ...reading.text });
      return false;
    }
    if (at - since < reading.forMs) return false;
    open.set(id, {
      id,
      since: new Date(since).toISOString(),
      raisedAt: new Date(at).toISOString(),
      ...reading.text,
    });
    opts.log.warn('host warning raised', { attrs: { id, ...reading.text } });
    return true;
  }

  return {
    open: () => [...open.values()],
    async check(sample) {
      if (running) return;
      running = true;
      try {
        const at = now().getTime();
        const projects = opts.projects();
        const [disk, launchd] = await Promise.all([
          diskReading(system, projects),
          launchdReading(system, projects, at),
        ]);
        const readings: Readings = {
          ...hostReadings(sample, [...open.values()], at),
          disk,
          launchd,
          transcripts: transcriptReading(opts.transcripts?.()),
        };
        let changed = false;
        for (const [id, reading] of Object.entries(readings) as [HostWarningKind, Reading?][]) {
          if (reading && apply(id, reading, at)) changed = true;
        }
        writeHostWarningsFile(opts.file, {
          updatedAt: new Date(at).toISOString(),
          warnings: [...open.values()],
        });
        if (changed) opts.onChange?.();
      } catch (err) {
        // A full disk or an unreadable project must not end the service; the next sample tries again.
        opts.log.warn('host warning check failed', { err });
      } finally {
        running = false;
      }
    },
  };
}
