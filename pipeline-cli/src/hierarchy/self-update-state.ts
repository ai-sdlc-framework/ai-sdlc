/**
 * What the automatic rebuild of the control service and the desktop app records, and what a reader
 * derives from it (AISDLC-1768). The files live under `update/` in the control service's
 * configuration directory. Reading here starts no build; the builder is `self-update.ts`.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { stripGitRedirects } from './git-env.js';

/** The file the control service build writes beside its output: which commit it was built from. */
export const BUILD_INFO_FILE = 'build-info.json';
/** A running version behind main for longer than this is reported by the watchdog. */
export const VERSION_BEHIND_MS = 30 * 60_000;

/** The source directories the running service is built from. */
export const SERVICE_SOURCE_DIRS = [
  'control-service',
  'control-contract',
  'pipeline-cli',
  'reference',
  'spec/schemas',
];

/** Files of those directories whose change alters no build. */
export const NOT_A_SOURCE = /\.md$|\.test\.(ts|tsx|mjs|js)$/;

export interface BuildInfo {
  commit: string;
  builtAt: string;
}

export interface LastBuild {
  status: 'ok' | 'failed';
  commit: string;
  at: string;
  error?: string;
}

export interface UpdateState {
  /** The checkout the records are of. */
  root: string;
  /** Per package name, the git tree of the source its output in the checkout was built from. */
  built: Record<string, string>;
  /** The lockfile the checkout's dependencies were last installed for. */
  lock?: string;
  lastBuild?: LastBuild;
  /** The stamp of the desktop app build put into the checkout. */
  appBuildStamp?: string;
}

export interface UpdatePaths {
  dir: string;
  state: string;
  settings: string;
  lock: string;
  pending: string;
  log: string;
}

export function updatePaths(configDir: string): UpdatePaths {
  const dir = path.join(configDir, 'update');
  return {
    dir,
    state: path.join(dir, 'state.json'),
    settings: path.join(dir, 'settings.json'),
    lock: path.join(dir, 'build.lock'),
    pending: path.join(dir, 'pending'),
    log: path.join(dir, 'build.log'),
  };
}

export function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export function readUpdateState(configDir: string): UpdateState | undefined {
  const s = readJson(updatePaths(configDir).state);
  if (!s || typeof s.root !== 'string' || typeof s.built !== 'object' || !s.built) return undefined;
  return s as unknown as UpdateState;
}

export function readBuildInfo(file: string): BuildInfo | undefined {
  const b = readJson(file);
  return b && typeof b.commit === 'string' && typeof b.builtAt === 'string'
    ? { commit: b.commit, builtAt: b.builtAt }
    : undefined;
}

/** The off switch: the automatic build runs unless the settings file says `enabled: false`. */
export function autoUpdateEnabled(configDir: string): boolean {
  return readJson(updatePaths(configDir).settings)?.enabled !== false;
}

export function setAutoUpdate(configDir: string, enabled: boolean): void {
  writeJson(updatePaths(configDir).settings, { enabled });
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Whether a live process holds the build lock. */
export function buildRunning(configDir: string, alive = processAlive): boolean {
  try {
    const pid = Number(readFileSync(updatePaths(configDir).lock, 'utf8'));
    return Number.isInteger(pid) && pid > 0 && alive(pid);
  } catch {
    return false;
  }
}

/** `git` in `root`, output trimmed; undefined when it fails. */
export function gitOutput(root: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      env: stripGitRedirects(process.env),
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    }).trim();
  } catch {
    return undefined;
  }
}

export interface VersionGap {
  main: string;
  /** True when main has source changes of the service that the running build does not. */
  behind: boolean;
  /** When the oldest of those changes was committed. */
  since?: string;
}

/** How the running commit of the service stands against main of its checkout. */
export function versionGap(checkout: string, running: string): VersionGap | undefined {
  const main = gitOutput(checkout, ['rev-parse', 'refs/heads/main']);
  if (!main) return undefined;
  const log = gitOutput(checkout, [
    'log',
    '--reverse',
    '--format=%cI',
    `${running}..${main}`,
    '--',
    ...SERVICE_SOURCE_DIRS,
    ':(exclude)*.md',
    ':(exclude)*.test.*',
  ]);
  const since = log?.split('\n')[0];
  return since ? { main, behind: true, since } : { main, behind: false };
}

export interface UpdateView {
  running?: string;
  main?: string;
  behind: boolean;
  autoUpdate: boolean;
  build: { status: 'none' | 'building' | 'ok' | 'failed'; commit?: string; error?: string };
  /** The build in the checkout's output is newer than the running one. */
  newerBuildWaiting: boolean;
  appBuildStamp?: string;
}

/** What `service status` and the app show about the running version. */
export function updateView(
  configDir: string,
  running: { commit?: string; builtAt?: string; checkout?: string },
): UpdateView {
  const state = readUpdateState(configDir);
  const gap =
    running.commit && running.checkout
      ? versionGap(running.checkout, running.commit)
      : running.checkout
        ? { main: gitOutput(running.checkout, ['rev-parse', 'refs/heads/main']), behind: false }
        : undefined;
  const onDisk = running.checkout
    ? readBuildInfo(path.join(running.checkout, 'control-service', 'dist', BUILD_INFO_FILE))
    : undefined;
  const last = state?.lastBuild;
  return {
    ...(running.commit ? { running: running.commit } : {}),
    ...(gap?.main ? { main: gap.main } : {}),
    behind: gap?.behind ?? false,
    autoUpdate: autoUpdateEnabled(configDir),
    build: buildRunning(configDir)
      ? { status: 'building' }
      : last
        ? {
            status: last.status,
            commit: last.commit,
            ...(last.error ? { error: last.error } : {}),
          }
        : { status: 'none' },
    newerBuildWaiting: onDisk !== undefined && onDisk.builtAt !== running.builtAt,
    ...(state?.appBuildStamp ? { appBuildStamp: state.appBuildStamp } : {}),
  };
}
