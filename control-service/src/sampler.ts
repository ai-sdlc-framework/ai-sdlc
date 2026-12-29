/**
 * The resource sampler of the control service (AISDLC-1735): every 10 seconds one reading of the
 * host and of one process listing, written as one record of the shared log and kept in memory for
 * the last hour. A record holds no command line and no environment value.
 */

import { execFile } from 'node:child_process';
import { readFile, statfs } from 'node:fs/promises';
import os from 'node:os';
import { parseMemInfo, parseVmStat } from '@ai-sdlc/pipeline-cli/hierarchy';
import type { FileLog } from '@ai-sdlc/reference/log';
import { now as clockNow } from './clock.js';
import {
  parsePs,
  placeProcesses,
  programName,
  readProjectRoots,
  type Group,
  type Proc,
} from './sample-groups.js';

export const SAMPLE_INTERVAL_MS = 10_000;
/** One hour of samples. */
export const SAMPLES_KEPT = 360;
const PS_TIMEOUT_MS = 5000;
const PS_SLOW_MS = 2000;
/** PowerShell takes longer to start than `ps` does to run. */
const WINDOWS_LIST_TIMEOUT_MS = 9000;
const WINDOWS_LIST_SLOW_MS = 5000;
const READ_TIMEOUT_MS = 2000;
const TOP_PROCESSES = 5;
/** macOS gives out process ids 100 to 99998 and then starts again. */
const DARWIN_PID_RANGE = 99_899;
/** The Linux counter is an unsigned long; 32 bits where the kernel is. */
const LINUX_COUNTER_RANGE = 2 ** 32;

const PS_ARGS = ['-axww', '-o', 'pid=,ppid=,rss=,time=,command='];

export interface Listing {
  /** The pid of the listing process itself: on macOS, the process id counter. */
  pid?: number;
  stdout: string;
  /** Used swap, where the listing reads it (Windows). */
  swapBytes?: number | null;
  /** Why the listing failed; a short text of fixed words and a code. */
  error?: string;
}

export interface HostReading {
  load: number[];
  cores: number;
  /** Busy and total processor time since the start of the host, all cores. */
  busy: number;
  total: number;
  memBytes: number;
  availBytes: number | null;
  swapBytes: number | null;
  upSec: number;
  /** Processes started since the host started (Linux only). */
  forks?: number;
}

export interface SamplerSystem {
  platform: NodeJS.Platform;
  list(): Promise<Listing>;
  host(): Promise<HostReading>;
  /** Free bytes on the volume that holds `dir`, or null. */
  diskFree(dir: string): Promise<number | null>;
}

/** `[label, CPU % of the host, resident MB, processes]`. */
export type GroupRow = [string, number, number, number];

export interface ResourceSample {
  host?: {
    load: number[];
    cores: number;
    cpu: number | null;
    memMb: number;
    availMb: number | null;
    swapMb: number | null;
    procs: number | null;
    upSec: number;
  };
  /** `sinceBootEst` is an estimate. */
  launch?: { perSec: number | null; sinceBootEst: number | null };
  /** `[CPU % of the host, resident MB, processes]`: the sum of every group. */
  total?: [number, number, number];
  /** `[project, free GB on its volume, groups]`. */
  projects?: Array<[string, number | null, GroupRow[]]>;
  /** The groups no project owns: `service`, `desktop`, `other`. */
  shared?: GroupRow[];
  /** `[group, program, pid, CPU % of the host, resident MB]` of the busiest processes. */
  top?: Array<[string, string, number, number, number]>;
  ps?: { ms: number; slow?: boolean };
  error?: string;
}

export interface TimedSample {
  ts: string;
  sample: ResourceSample;
}

export interface SamplerOptions {
  intervalMs?: number;
  system?: SamplerSystem;
  now?: () => Date;
  selfPid?: number;
  /** Told of every sample as it is recorded. */
  onSample?: (sample: ResourceSample) => void;
}

export interface Sampler {
  /** The samples of the last hour, oldest first. */
  samples(): TimedSample[];
  /** Takes one sample now; a sample still running is not overlapped. */
  tick(): Promise<void>;
  stop(): void;
}

/**
 * One line `pid ppid rssKb cpuSeconds command` for each process, as `ps` prints them, then one line
 * `swap <used MB of the page files>`. Process 0 is the idle time, not a process.
 */
export const WINDOWS_LIST_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  '$c = [Globalization.CultureInfo]::InvariantCulture',
  "Get-CimInstance Win32_Process -Filter 'ProcessId <> 0' | ForEach-Object {",
  `  $cmd = if ($_.CommandLine) { $_.CommandLine -replace '[\\r\\n]+', ' ' } else { $_.Name }`,
  "  $sec = (($_.KernelModeTime + $_.UserModeTime) / 1e7).ToString('F2', $c)",
  "  '{0} {1} {2} {3} {4}' -f $_.ProcessId, $_.ParentProcessId, [long]($_.WorkingSetSize / 1024), $sec, $cmd",
  '}',
  "'swap {0}' -f [long](Get-CimInstance Win32_PageFileUsage | Measure-Object -Sum CurrentUsage).Sum",
].join('\n');

/** Takes the swap line out of a Windows listing, and the carriage returns out of its lines. */
export function parseWindowsListing(listing: Listing): Listing {
  const stdout = listing.stdout.replace(/\r\n/g, '\n');
  const mbUsed = /^swap (\d+)$/m.exec(stdout)?.[1];
  return {
    ...listing,
    stdout,
    swapBytes: mbUsed === undefined ? null : Number(mbUsed) * 1024 ** 2,
  };
}

const run = (file: string, args: string[], timeout = PS_TIMEOUT_MS): Promise<Listing> =>
  new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { timeout, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        const name = file.split(/[/\\]/).pop()!;
        const error = !err
          ? undefined
          : err.killed
            ? `${name} timed out`
            : `${name} failed: ${err.code ?? 'unknown'}`;
        resolve({ pid: child.pid, stdout, error });
      },
    );
  });

/** `vm.swapusage: total = 2048.00M  used = 1000.50M  free = ...` as used bytes. */
export function parseSwapUsage(text: string): number | null {
  const m = /used = ([\d.]+)([KMG])/.exec(text);
  return m ? Math.round(Number(m[1]) * 1024 ** ('KMG'.indexOf(m[2]!) + 1)) : null;
}

/** Used swap of `/proc/meminfo`, in bytes. */
export function parseSwapInfo(text: string): number | null {
  const kb = (key: string) => new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(text)?.[1];
  const total = kb('SwapTotal');
  const free = kb('SwapFree');
  return total && free ? (Number(total) - Number(free)) * 1024 : null;
}

async function readMemory(
  platform: NodeJS.Platform,
): Promise<Pick<HostReading, 'availBytes' | 'swapBytes' | 'forks'>> {
  if (platform === 'darwin') {
    const [vm, swap] = await Promise.all([
      run('/usr/bin/vm_stat', []),
      run('/usr/sbin/sysctl', ['vm.swapusage']),
    ]);
    return { availBytes: parseVmStat(vm.stdout), swapBytes: parseSwapUsage(swap.stdout) };
  }
  const read = (file: string) => readFile(file, 'utf8').catch(() => '');
  const [mem, stat] = await Promise.all([read('/proc/meminfo'), read('/proc/stat')]);
  const forks = /^processes (\d+)/m.exec(stat)?.[1];
  return {
    availBytes: parseMemInfo(mem),
    swapBytes: parseSwapInfo(mem),
    forks: forks === undefined ? undefined : Number(forks),
  };
}

const listWindows = async (exec: typeof run): Promise<Listing> => {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const encoded = Buffer.from(WINDOWS_LIST_SCRIPT, 'utf16le').toString('base64');
  const listing = await exec(
    `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    WINDOWS_LIST_TIMEOUT_MS,
  );
  return parseWindowsListing(listing);
};

export function createSystemSampler(
  platform: NodeJS.Platform = process.platform,
  exec: typeof run = run,
): SamplerSystem {
  const windows = platform === 'win32';
  return {
    platform,
    list: () => (windows ? listWindows(exec) : exec('/bin/ps', PS_ARGS)),
    async host() {
      const cpus = os.cpus();
      let busy = 0;
      let total = 0;
      for (const { times } of cpus) {
        const all = times.user + times.nice + times.sys + times.idle + times.irq;
        busy += all - times.idle;
        total += all;
      }
      return {
        // Windows has no load average; Node reports zeros, which would read as an idle host.
        load: windows ? [] : os.loadavg(),
        cores: cpus.length || 1,
        busy,
        total,
        memBytes: os.totalmem(),
        upSec: os.uptime(),
        // On Windows free memory is the available memory; swap comes with the listing.
        ...(windows ? { availBytes: os.freemem(), swapBytes: null } : await readMemory(platform)),
      };
    },
    async diskFree(dir) {
      try {
        const s = await statfs(dir);
        return s.bavail * s.bsize;
      } catch {
        return null;
      }
    },
  };
}

export const systemSampler: SamplerSystem = createSystemSampler();

const round = (n: number, digits = 1): number => Number(n.toFixed(digits));
const mb = (bytes: number): number => Math.round(bytes / 1024 ** 2);

/** A project name short enough to be a label of the log. */
export const projectLabel = (id: string): string =>
  id
    .replace(/[^A-Za-z0-9 ._:-]/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 31) || 'project';

/** A volume that does not answer must not stop the sampling. */
export function within<T>(ms: number, value: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([value, late]).finally(() => clearTimeout(timer));
}

export function startSampler(
  log: FileLog,
  projects: () => ReadonlyArray<{ id: string; root: string }>,
  opts: SamplerOptions = {},
): Sampler {
  const system = opts.system ?? systemSampler;
  const now = opts.now ?? clockNow;
  const selfPid = opts.selfPid ?? process.pid;
  const kept: TimedSample[] = [];
  let stopped = false;
  let runningSince: number | undefined;
  let lastHost: { busy: number; total: number; upSec: number } | undefined;
  let lastCounter: { value: number; at: number } | undefined;
  let lastCpu: { at: number; sec: Map<number, number> } | undefined;
  let launched: number | null = null;

  function record(sample: ResourceSample): void {
    if (stopped) return;
    kept.push({ ts: now().toISOString(), sample });
    if (kept.length > SAMPLES_KEPT) kept.shift();
    const failed = sample.error !== undefined || sample.ps?.slow === true;
    log[failed ? 'warn' : 'info']('resource sample', { attrs: { sample } });
    opts.onSample?.(sample);
  }

  function launches(counter: number | undefined, range: number): ResourceSample['launch'] {
    const at = now().getTime();
    let perSec: number | null = null;
    if (counter !== undefined) {
      if (lastCounter) {
        let delta = counter - lastCounter.value;
        if (delta < 0) delta += range;
        const seconds = (at - lastCounter.at) / 1000;
        if (seconds > 0) perSec = round(delta / seconds);
        launched = (launched ?? 0) + delta;
      } else {
        // The counter has given out at least this many ids since the host started.
        launched = counter;
      }
      lastCounter = { value: counter, at };
    }
    return { perSec, sinceBootEst: launched };
  }

  /** CPU share of each process since the previous listing, in percent of the host. */
  function cpuShares(procs: readonly Proc[], cores: number): Map<number, number> {
    const at = now().getTime();
    const seconds = lastCpu ? (at - lastCpu.at) / 1000 : 0;
    const shares = new Map<number, number>();
    for (const p of procs) {
      const before = lastCpu?.sec.get(p.pid);
      // A process not listed before, or a reused pid, used all its time since then.
      const used = before === undefined || before > p.cpuSec ? p.cpuSec : p.cpuSec - before;
      shares.set(p.pid, seconds > 0 ? (used / seconds / cores) * 100 : 0);
    }
    lastCpu = { at, sec: new Map(procs.map((p) => [p.pid, p.cpuSec])) };
    return shares;
  }

  function groupsOf(
    procs: readonly Proc[],
    served: ReadonlyArray<{ id: string; root: string }>,
    cores: number,
  ) {
    const roots = served.map((p) => readProjectRoots(p.id, p.root));
    const placed = placeProcesses(procs, roots, selfPid);
    const shares = cpuShares(procs, cores);
    const names = roots.map((p) => projectLabel(p.id));
    const sums = new Map<string, { group: Group; cpu: number; rssKb: number; count: number }>();
    for (const p of procs) {
      const group = placed.get(p.pid)!;
      const key = `${group.project ?? ''}/${group.label}`;
      const sum = sums.get(key) ?? { group, cpu: 0, rssKb: 0, count: 0 };
      sum.cpu += shares.get(p.pid)!;
      sum.rssKb += p.rssKb;
      sum.count += 1;
      sums.set(key, sum);
    }
    const rows = [...sums.values()].map(({ group, cpu, rssKb, count }) => ({
      project: group.project,
      row: [group.label, round(cpu), Math.round(rssKb / 1024), count] as GroupRow,
    }));
    const rowsOf = (project: number | undefined) =>
      rows.filter((r) => r.project === project).map((r) => r.row);
    const sumOf = (i: 1 | 2 | 3) => rows.reduce((n, r) => n + r.row[i], 0);
    const weight = (p: Proc) => shares.get(p.pid)! * 100 + p.rssKb / 1024 ** 2;
    const top = [...procs]
      .sort((a, b) => weight(b) - weight(a))
      .slice(0, TOP_PROCESSES)
      .map((p): NonNullable<ResourceSample['top']>[number] => {
        const { project, label } = placed.get(p.pid)!;
        return [
          project === undefined ? label : `${names[project]}:${label}`,
          programName(p.command),
          p.pid,
          round(shares.get(p.pid)!),
          Math.round(p.rssKb / 1024),
        ];
      });
    return {
      total: [round(sumOf(1)), sumOf(2), sumOf(3)] as [number, number, number],
      rowsOf,
      top,
    };
  }

  async function take(): Promise<ResourceSample> {
    const served = projects();
    const started = now().getTime();
    let ms = 0;
    const [listing, host, disks] = await Promise.all([
      system.list().then((l) => {
        ms = now().getTime() - started;
        return l;
      }),
      system.host(),
      Promise.all(served.map((p) => within(READ_TIMEOUT_MS, system.diskFree(p.root)))),
    ]);

    if (lastHost && host.upSec < lastHost.upSec) {
      // The host restarted: nothing measured before it compares with what is read now.
      lastCounter = undefined;
      lastCpu = undefined;
      lastHost = undefined;
      launched = null;
    }
    const elapsed = lastHost ? host.total - lastHost.total : 0;
    const cpu =
      lastHost && elapsed > 0 ? round(((host.busy - lastHost.busy) / elapsed) * 100) : null;
    lastHost = { busy: host.busy, total: host.total, upSec: host.upSec };
    const linux = system.platform === 'linux';
    const windows = system.platform === 'win32';
    // Windows has no counter of started processes: a process id there says nothing about it.
    const launch = launches(
      windows ? undefined : linux ? host.forks : listing.pid,
      linux ? LINUX_COUNTER_RANGE : DARWIN_PID_RANGE,
    );
    const swapBytes = host.swapBytes ?? listing.swapBytes ?? null;

    const procs = listing.error ? [] : parsePs(listing.stdout);
    const error = listing.error ?? (procs.length === 0 ? 'ps listed no process' : undefined);
    const groups = error ? undefined : groupsOf(procs, served, host.cores);
    return {
      host: {
        load: host.load.map((n) => round(n, 2)),
        cores: host.cores,
        cpu,
        memMb: mb(host.memBytes),
        availMb: host.availBytes === null ? null : mb(host.availBytes),
        swapMb: swapBytes === null ? null : mb(swapBytes),
        procs: error ? null : procs.length,
        upSec: Math.round(host.upSec),
      },
      launch,
      total: groups?.total,
      projects: served.map((p, i) => {
        const free = disks[i] ?? null;
        return [
          projectLabel(p.id),
          free === null ? null : round(free / 1024 ** 3),
          groups?.rowsOf(i) ?? [],
        ];
      }),
      shared: groups?.rowsOf(undefined),
      top: groups?.top,
      ps: {
        ms,
        ...(ms >= (system.platform === 'win32' ? WINDOWS_LIST_SLOW_MS : PS_SLOW_MS)
          ? { slow: true }
          : {}),
      },
      error,
    };
  }

  async function tick(): Promise<void> {
    if (stopped) return;
    if (runningSince !== undefined) {
      record({ error: 'the previous sample still runs' });
      return;
    }
    runningSince = now().getTime();
    try {
      record(await take());
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      record({ error: `sample failed: ${typeof code === 'string' ? code : 'error'}` });
      log.warn('resource sample failed', { err });
    } finally {
      runningSince = undefined;
    }
  }

  const timer = setInterval(() => void tick(), opts.intervalMs ?? SAMPLE_INTERVAL_MS);
  timer.unref();
  void tick();

  return {
    samples: () => [...kept],
    tick,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
