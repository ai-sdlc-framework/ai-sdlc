/**
 * What the hierarchy holds on disk, per board and per machine, against a stated
 * limit for each figure (AISDLC-1646). Read by `ai-sdlc doctor` (live) and by the
 * `disk-growth` watchdog row, which reads the file the dispatch tick refreshes, so
 * the watchdog itself walks nothing and starts no process.
 *
 * Sizes are allocated blocks, each inode counted once. `node_modules` is reported
 * apart: pnpm clones share blocks with the store and `stat` cannot tell, so its
 * size is an upper bound and no limit counts it. A walk that runs out of time is
 * `partial`, and its sizes are lower bounds.
 *
 * @module hierarchy/disk-report
 */

import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { LOG_LIMITS, resolveLogDir } from '@ai-sdlc/reference/log';
import { now as clockNow } from '../clock.js';
import { WORKTREE_SWEEP_DEFAULTS } from '../steps/00-worktree-disposition.js';
import {
  readTranscriptLimitGb,
  readTranscriptSize,
  TRANSCRIPT_GB,
  TRANSCRIPT_LIMIT_DEFAULT_GB,
  TRANSCRIPT_MEASURE_INTERVAL_MS,
  transcriptsDir,
} from './transcripts.js';

export const DISK_REPORT_FILE = 'disk-report.json';
/** The tick measures again once the report is older than this. */
export const DISK_REPORT_MAX_AGE_MS = 60 * 60 * 1000;
const WALK_BUDGET_MS = 20_000;
const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const DAY_MS = 86_400_000;
/** A younger process may end by itself (AISDLC-1891). */
const OLD_PROCESS_MIN_AGE_MS = 10 * 60 * 1000;

export const DISK_LIMITS = {
  worktreeCount: WORKTREE_SWEEP_DEFAULTS.ceiling,
  worktreeBytes: 10 * GIB,
  worktreeAgeDays: 14,
  logBytes: 500 * MIB,
  sharedLogBytes: LOG_LIMITS.maxDirBytes,
  boardBackupBytes: 2 * GIB,
  pipelineBuildBytes: 1 * GIB,
  usageBytes: 1 * GIB,
  pluginVersions: 3,
  oldProcesses: 0,
  /** The default; the limit set in the app replaces it. */
  transcriptBytes: TRANSCRIPT_LIMIT_DEFAULT_GB * TRANSCRIPT_GB,
} as const;

export type DiskUnit = 'bytes' | 'count' | 'days';

export const DISK_UNITS: Readonly<Record<keyof typeof DISK_LIMITS, DiskUnit>> = {
  worktreeCount: 'count',
  worktreeBytes: 'bytes',
  worktreeAgeDays: 'days',
  logBytes: 'bytes',
  sharedLogBytes: 'bytes',
  boardBackupBytes: 'bytes',
  pipelineBuildBytes: 'bytes',
  usageBytes: 'bytes',
  pluginVersions: 'count',
  oldProcesses: 'count',
  transcriptBytes: 'bytes',
};

export interface DiskMetric {
  key: keyof typeof DISK_LIMITS;
  scope: 'board' | 'machine';
  label: string;
  path: string;
  value: number;
  limit: number;
  unit: DiskUnit;
  detail?: string;
}

export interface OldProcess {
  pid: number;
  version: string;
  /** The version installed for the process's project; absent when no install was found. */
  installed?: string;
  path: string;
  /** The folder of the project whose board the process serves. */
  project: string;
  /** The process serves the project that was measured. */
  own: boolean;
  /** Another project whose own board measures its disk, so the process is reported there. */
  reportedThere: boolean;
  restart?: string;
}

export interface DiskReport {
  measuredAt: string;
  /** The walk ran out of time: sizes are lower bounds. */
  partial: boolean;
  metrics: DiskMetric[];
  oldProcesses: OldProcess[];
  /** Cache versions no install names and no process runs. */
  prunableVersions: string[];
}

export interface DiskReportOptions {
  repoRoot: string;
  boardDir: string;
  home: string;
  /** `ps -axo pid=,etime=,command=` output; empty when it could not be read. */
  psOutput: string;
  now?: Date;
  budgetMs?: number;
}

interface Size {
  bytes: number;
  nodeModulesBytes: number;
}

interface Walk {
  deadline: number;
  partial: boolean;
  seen: Set<string>;
}

/** Allocated bytes under `root`; symlinks are never followed. */
function walk(root: string, w: Walk): Size {
  const size: Size = { bytes: 0, nodeModulesBytes: 0 };
  const stack: Array<{ path: string; dep: boolean }> = [{ path: root, dep: false }];
  while (stack.length > 0) {
    if (clockNow().getTime() > w.deadline) {
      w.partial = true;
      break;
    }
    const { path, dep } = stack.pop()!;
    let st;
    try {
      st = lstatSync(path);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      let names: string[] = [];
      try {
        names = readdirSync(path);
      } catch {
        // unreadable: counts as empty
      }
      for (const n of names) {
        stack.push({ path: join(path, n), dep: dep || n === 'node_modules' });
      }
    } else if (st.nlink > 1) {
      const id = `${st.dev}:${st.ino}`;
      if (w.seen.has(id)) continue;
      w.seen.add(id);
    }
    const allocated = (st.blocks ?? 0) * 512;
    if (dep) size.nodeModulesBytes += allocated;
    else size.bytes += allocated;
  }
  return size;
}

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const dirs = (dir: string): string[] =>
  names(dir).filter((n) => {
    try {
      return lstatSync(join(dir, n)).isDirectory();
    } catch {
      return false;
    }
  });

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

interface Install {
  marketplace: string;
  scope: string;
  version: string;
  projectPath?: string;
  /** When this version was installed; NaN when the registry does not say. */
  at: number;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The `ai-sdlc@*` entries of the plugin registry. */
function readInstalls(home: string): Install[] {
  try {
    const reg = JSON.parse(
      readFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8'),
    ) as { plugins?: Record<string, Array<Record<string, unknown>>> };
    return Object.entries(reg.plugins ?? {})
      .filter(([k]) => k.startsWith('ai-sdlc@'))
      .flatMap(([k, records]) =>
        records.flatMap((e) => {
          const version = text(e.version);
          if (version === undefined) return [];
          return [
            {
              marketplace: k.slice('ai-sdlc@'.length),
              scope: text(e.scope) ?? 'user',
              version,
              projectPath: text(e.projectPath),
              at: Date.parse(text(e.lastUpdated) ?? text(e.installedAt) ?? ''),
            },
          ];
        }),
      );
  } catch {
    return [];
  }
}

/** The install a session of `boardDir` loads: its project or local one, else the user one. */
function installFor(
  installs: Install[],
  boardDir: string,
  marketplace: string,
): Install | undefined {
  const board = resolve(boardDir);
  const holds = (i: Install): boolean => {
    if (i.scope === 'user' || i.projectPath === undefined) return false;
    const project = resolve(i.projectPath);
    return board === project || board.startsWith(project + sep);
  };
  const rank = (a: Install, b: Install): number =>
    (b.projectPath?.length ?? 0) - (a.projectPath?.length ?? 0) ||
    Number(b.scope === 'local') - Number(a.scope === 'local') ||
    Number(b.marketplace === marketplace) - Number(a.marketplace === marketplace) ||
    compareVersions(b.version, a.version);
  const project = installs.filter(holds).sort(rank)[0];
  return project ?? installs.filter((i) => i.scope === 'user').sort(rank)[0];
}

/** The project folder of a board at `<root>/.ai-sdlc/dispatch`, else the board folder. */
function projectOf(boardDir: string): string {
  const board = resolve(boardDir);
  const tail = `${sep}.ai-sdlc${sep}dispatch`;
  return board.endsWith(tail) ? board.slice(0, -tail.length) : board;
}

/** Whether the board's own tick measured the disk within the last day. */
function measuresItself(boardDir: string, now: Date): boolean {
  const at = Date.parse(readDiskReport(boardDir)?.measuredAt ?? '');
  return now.getTime() - at < DAY_MS;
}

/** Whether the text names a `cli-<name>.mjs` script; linear, no backtracking. */
function namesCli(text: string): boolean {
  return text
    .split('.mjs')
    .slice(0, -1)
    .some((part) => {
      const name = part.split(/[^\w-]/).pop()!;
      const at = name.indexOf('cli-');
      return at !== -1 && at + 'cli-'.length < name.length;
    });
}

/** The plugin cache directory and version a process token runs a CLI from. */
function cacheProcess(token: string): { path: string; version: string } | undefined {
  const parts = token.split('/');
  for (let i = parts.length - 6; i >= 0; i--) {
    const version = parts[i + 4]!;
    if (
      parts[i]!.endsWith('plugins') &&
      parts[i + 1] === 'cache' &&
      parts[i + 2] !== '' &&
      parts[i + 3] === 'ai-sdlc' &&
      /^\d+\.\d+\.\d+$/.test(version)
    ) {
      // Only the last cache directory is tried, which keeps the scan linear.
      if (!namesCli(parts.slice(i + 5).join('/'))) return undefined;
      return { path: parts.slice(0, i + 5).join('/'), version };
    }
  }
  return undefined;
}

/** The value of the first `--board-dir`, up to the next ` --` flag. */
function boardDirArg(line: string): string | undefined {
  const flag = '--board-dir';
  for (let at = line.indexOf(flag); at !== -1; at = line.indexOf(flag, at + 1)) {
    const sep = line[at + flag.length];
    const start = at + flag.length + 1;
    if ((sep !== ' ' && sep !== '=') || start >= line.length) continue;
    const end = line.indexOf(' --', start + 1);
    return line.slice(start, end === -1 ? undefined : end);
  }
  return undefined;
}

/** A `ps` `etime` value, `[[dd-]hh:]mm:ss`, in milliseconds. */
function elapsedMs(etime: string): number {
  const [days, clock] = etime.includes('-') ? etime.split('-') : ['0', etime];
  const seconds = clock!.split(':').reduce((n, part) => n * 60 + Number(part), 0);
  return Number(days) * DAY_MS + seconds * 1000;
}

/** Board-serving plugin processes, with the version each runs and, when `ps` gives it, its age. */
export function parsePluginProcesses(
  psOutput: string,
): Array<{ pid: number; version: string; path: string; boardDir: string; ageMs?: number }> {
  const out = [];
  for (const line of psOutput.split('\n')) {
    const pid = /^\s*(\d+)\s+(?:((?:\d+-)?(?:\d+:){1,2}\d\d)\s)?/.exec(line);
    const boardDir = boardDirArg(line);
    if (!pid || boardDir === undefined) continue;
    let found: ReturnType<typeof cacheProcess>;
    for (const token of line.split(/\s+/)) {
      found = cacheProcess(token);
      if (found) break;
    }
    if (!found) continue;
    const age = pid[2] === undefined ? {} : { ageMs: elapsedMs(pid[2]) };
    out.push({ pid: Number(pid[1]), ...found, boardDir: boardDir.trim(), ...age });
  }
  return out;
}

export function collectDiskReport(opts: DiskReportOptions): DiskReport {
  const now = opts.now ?? clockNow();
  const w: Walk = {
    deadline: clockNow().getTime() + (opts.budgetMs ?? WALK_BUDGET_MS),
    partial: false,
    seen: new Set(),
  };
  const metrics: DiskMetric[] = [];
  const add = (
    key: keyof typeof DISK_LIMITS,
    scope: DiskMetric['scope'],
    label: string,
    path: string,
    value: number,
    detail?: string,
    limit: number = DISK_LIMITS[key],
  ): void => {
    metrics.push({
      key,
      scope,
      label,
      path,
      value,
      limit,
      unit: DISK_UNITS[key],
      ...(detail ? { detail } : {}),
    });
  };
  const measured = (path: string): number => {
    const s = walk(path, w);
    return s.bytes + s.nodeModulesBytes;
  };

  // Logs and backups first: they are cheap, so a slow worktree walk never starves them.
  const logs = names(opts.boardDir).filter((n) => /\.(log|jsonl)(\.\d+)?$/.test(n));
  add(
    'logBytes',
    'board',
    'logs',
    opts.boardDir,
    logs.reduce((n, f) => n + measured(join(opts.boardDir, f)), 0),
  );
  const backups = join(opts.home, '.ai-sdlc', 'board-backups');
  add('boardBackupBytes', 'board', 'board backups', backups, measured(backups));
  const builds = join(opts.repoRoot, '.ai-sdlc', 'pipeline-builds');
  add('pipelineBuildBytes', 'board', 'pipeline builds', builds, measured(builds));
  const usage = join(opts.home, '.ai-sdlc', 'usage');
  add('usageBytes', 'machine', 'usage ledger', usage, measured(usage));

  const sharedLogs = resolveLogDir(process.env, opts.home) ?? join(opts.home, '.ai-sdlc', 'logs');
  add('sharedLogBytes', 'machine', 'shared log folder', sharedLogs, measured(sharedLogs));

  const installs = readInstalls(opts.home);
  const installed = installs.map((i) => i.version);
  const newest = [...installed].sort(compareVersions).pop();
  const processes = parsePluginProcesses(opts.psOutput);
  const cacheRoot = join(opts.home, '.claude', 'plugins', 'cache');
  const versions = dirs(cacheRoot).flatMap((m) =>
    dirs(join(cacheRoot, m, 'ai-sdlc')).map((v) => ({
      version: v,
      path: join(cacheRoot, m, 'ai-sdlc', v),
    })),
  );
  const used = new Set([...installed, ...processes.map((p) => p.version)]);
  const prunable = installed.length > 0 ? versions.filter((v) => !used.has(v.version)) : [];
  const describeVersion = (version: string): string => {
    if (installed.length === 0) return `${version} install unknown`;
    const users = [
      ...new Set(
        processes.filter((p) => p.version === version).map((p) => basename(projectOf(p.boardDir))),
      ),
    ];
    const uses = [
      ...(installed.includes(version) ? ['installed'] : []),
      ...(users.length > 0 ? [`in use (${users.join(', ')})`] : []),
    ];
    return `${version} ${uses.join(', ') || 'removable'}`;
  };
  add(
    'pluginVersions',
    'machine',
    'plugin cache versions',
    cacheRoot,
    versions.length,
    versions.map((v) => describeVersion(v.version)).join('; '),
  );
  const own = (boardDir: string): boolean =>
    resolve(boardDir) === resolve(opts.boardDir) || projectOf(boardDir) === resolve(opts.repoRoot);
  const oldProcesses: OldProcess[] = processes.flatMap((p) => {
    // A command that runs for seconds is never reported (AISDLC-1891).
    if (p.ageMs === undefined || p.ageMs < OLD_PROCESS_MIN_AGE_MS) return [];
    const marketplace = basename(resolve(p.path, '..', '..'));
    const install = installFor(installs, p.boardDir, marketplace);
    const target = install?.version ?? newest;
    if (target === undefined || compareVersions(p.version, target) >= 0) return [];
    // Started after the install: it was not left behind by that install.
    if (install && now.getTime() - p.ageMs >= install.at) return [];
    const mine = own(p.boardDir);
    return [
      {
        pid: p.pid,
        version: p.version,
        path: p.path,
        project: projectOf(p.boardDir),
        own: mine,
        reportedThere: !mine && measuresItself(p.boardDir, now),
        ...(install
          ? {
              installed: install.version,
              restart: `cli-hierarchy restart --all --board-dir ${p.boardDir}`,
            }
          : {}),
      },
    ];
  });
  add(
    'oldProcesses',
    'machine',
    'processes on an older plugin version',
    cacheRoot,
    oldProcesses.length,
  );

  const worktrees = join(opts.repoRoot, '.worktrees');
  const entries = dirs(worktrees);
  let bytes = 0;
  let deps = 0;
  let oldest = 0;
  for (const entry of entries) {
    const path = join(worktrees, entry);
    try {
      const st = lstatSync(path);
      const born = st.birthtimeMs > 0 ? Math.min(st.birthtimeMs, st.mtimeMs) : st.mtimeMs;
      oldest = Math.max(oldest, now.getTime() - born);
    } catch {
      // vanished
    }
    const s = walk(path, w);
    bytes += s.bytes;
    deps += s.nodeModulesBytes;
  }
  add('worktreeCount', 'board', 'worktrees', worktrees, entries.length);
  add(
    'worktreeBytes',
    'board',
    'worktree size without node_modules',
    worktrees,
    bytes,
    `node_modules: up to ${formatValue(deps, 'bytes')}, shared with the pnpm store where cloned`,
  );
  add('worktreeAgeDays', 'board', 'oldest worktree age', worktrees, Math.floor(oldest / DAY_MS));

  // Transcripts last: the control service measures them hourly, and that figure is used when fresh.
  const transcripts = transcriptsDir(opts.home);
  const stored = readTranscriptSize(opts.home);
  const fresh =
    stored !== undefined &&
    now.getTime() - Date.parse(stored.measuredAt) < TRANSCRIPT_MEASURE_INTERVAL_MS;
  add(
    'transcriptBytes',
    'machine',
    'agent transcripts',
    transcripts,
    fresh ? stored.bytes : measured(transcripts),
    undefined,
    readTranscriptLimitGb(opts.home) * TRANSCRIPT_GB,
  );

  return {
    measuredAt: now.toISOString(),
    partial: w.partial,
    metrics,
    oldProcesses,
    prunableVersions: prunable.map((v) => v.path),
  };
}

export function formatValue(value: number, unit: DiskUnit): string {
  if (unit === 'days') return `${value} day(s)`;
  if (unit === 'count') return String(value);
  return value >= GIB ? `${(value / GIB).toFixed(1)} GiB` : `${(value / MIB).toFixed(1)} MiB`;
}

export const isCrossed = (m: DiskMetric): boolean => m.value > m.limit;

/** One line per project, which starts with the project folder (AISDLC-1891). */
export function describeOldProcesses(group: OldProcess[]): string {
  const first = group[0]!;
  const unique = (values: string[]): string => [...new Set(values)].join(', ');
  const count = group.length === 1 ? '1 process runs' : `${group.length} processes run`;
  const whose = first.own ? '' : " (another project, not this board's)";
  const versions = unique(group.map((p) => p.version));
  const pids = `pid ${group.map((p) => p.pid).join(', ')}`;
  const advice = first.restart
    ? ` (installed ${first.installed}), ${pids}; ${first.own ? '' : 'for that project '}run ${first.restart}`
    : `, ${pids}; no install found for this project`;
  return `${basename(first.project)}${whose}: ${count} plugin ${versions}${advice}`;
}

/** `label: value (limit L) at path`, the one wording doctor and the watchdog share. */
export function describeMetric(m: DiskMetric): string {
  return `${m.label}: ${formatValue(m.value, m.unit)} (limit ${formatValue(m.limit, m.unit)}) at ${m.path}${m.detail ? `; ${m.detail}` : ''}`;
}

export function readDiskReport(boardDir: string): DiskReport | undefined {
  try {
    const r = JSON.parse(readFileSync(join(boardDir, DISK_REPORT_FILE), 'utf8')) as DiskReport;
    return Array.isArray(r.metrics) ? r : undefined;
  } catch {
    return undefined;
  }
}

/** Measure and write the report when the stored one is missing or old. */
export function refreshDiskReport(
  opts: Omit<DiskReportOptions, 'psOutput'> & { ps: () => string },
): boolean {
  const now = opts.now ?? clockNow();
  const at = Date.parse(readDiskReport(opts.boardDir)?.measuredAt ?? '');
  if (Number.isFinite(at) && now.getTime() - at < DISK_REPORT_MAX_AGE_MS) return false;
  const report = collectDiskReport({ ...opts, now, psOutput: opts.ps() });
  mkdirSync(opts.boardDir, { recursive: true });
  const target = join(opts.boardDir, DISK_REPORT_FILE);
  writeFileSync(`${target}.tmp-${process.pid}`, JSON.stringify(report) + '\n');
  renameSync(`${target}.tmp-${process.pid}`, target);
  return true;
}
