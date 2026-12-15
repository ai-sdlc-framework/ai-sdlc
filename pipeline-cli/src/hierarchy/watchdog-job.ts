/**
 * The gap watchdog as an operating-system job of its own (RFC-0064, AISDLC-1524). One launchd job per
 * repository runs `cli-hierarchy watchdog run --board-dir <absolute path>` every 30 seconds (the host
 * tick interval). Nothing the watchdog watches (the host, the tick, the reconcile scheduler) starts it.
 *
 * `up` installs and loads it, `down` (the whole hierarchy) unloads and removes it, `restart` leaves it
 * alone, and `doctor`, `status` and the tick read it back. Without launchd the line to schedule is printed.
 *
 * Git environment (AISDLC-1129): launchd spawns the job, never a git hook. The installer may run from a
 * hook-spawned process, so the plist environment carries `PATH` and nothing else: none of `GIT_DIR`,
 * `GIT_WORK_TREE`, `GIT_INDEX_FILE` or `GIT_PREFIX` can reach the job.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { repoRootOfBoard } from '../dispatch/board.js';
import type { HierarchyDeps } from './types.js';

export const WATCHDOG_LABEL_PREFIX = 'com.ai-sdlc.watchdog';
/** Seconds between runs: the host tick interval. */
export const WATCHDOG_INTERVAL_SEC = 30;
/** A report older than three intervals means the job is not running. */
export const WATCHDOG_STALE_SEC = 3 * WATCHDOG_INTERVAL_SEC;
/** The chat webhook URL (AISDLC-1528). A secret: read from the job's environment, never from a committed file. */
export const WATCHDOG_WEBHOOK_ENV = 'AI_SDLC_WATCHDOG_WEBHOOK_URL';
export const WATCHDOG_JOB_LOG_FILE = 'watchdog-job.log';

const uid = (): number => (typeof process.getuid === 'function' ? process.getuid() : 0);
const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Strip leading and trailing dashes without a backtracking regex (linear). */
export function trimDashes(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === '-') start++;
  while (end > start && s[end - 1] === '-') end--;
  return s.slice(start, end);
}

/** `com.ai-sdlc.watchdog.<board dir name>-<hash of its absolute path>`: one per project (AISDLC-1256). */
export function watchdogLabel(boardDir: string): string {
  const abs = path.resolve(boardDir);
  const hash = createHash('sha1').update(abs).digest('hex').slice(0, 8);
  const slug = path
    .basename(abs)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  const name = trimDashes(slug);
  return `${WATCHDOG_LABEL_PREFIX}.${name ? `${name}-` : ''}${hash}`;
}

export function watchdogPlistPath(home: string, label: string): string {
  return path.join(home, 'Library', 'LaunchAgents', `${label}.plist`);
}

/** The argv of the job: the real node, the CLI and the absolute board directory. */
export function watchdogArgs(nodePath: string, cliPath: string, boardDir: string): string[] {
  return [nodePath, cliPath, 'watchdog', 'run', '--board-dir', path.resolve(boardDir)];
}

export function renderWatchdogPlist(
  label: string,
  args: string[],
  logPath: string,
  envPath: string,
  webhookUrl?: string,
  workDir?: string,
): string {
  const work = workDir ? `\n  <key>WorkingDirectory</key><string>${xml(workDir)}</string>` : '';
  const webhook = webhookUrl
    ? `<key>${WATCHDOG_WEBHOOK_ENV}</key><string>${xml(webhookUrl)}</string>`
    : '';
  const argv = args.map((a) => `    <string>${xml(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${argv}
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(envPath)}</string>${webhook}</dict>${work}
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>${WATCHDOG_INTERVAL_SEC}</integer>
  <key>StandardOutPath</key><string>${xml(logPath)}</string>
  <key>StandardErrorPath</key><string>${xml(logPath)}</string>
</dict>
</plist>
`;
}

/** The line to schedule on a platform without launchd. */
export function watchdogScheduleLine(nodePath: string, cliPath: string, boardDir: string): string {
  const cmd = watchdogArgs(nodePath, cliPath, boardDir).join(' ');
  return `no launchd here: schedule the gap watchdog every ${WATCHDOG_INTERVAL_SEC} seconds with your own scheduler (systemd timer, cron, a loop):\n  ${cmd}`;
}

export type WatchdogInstall = 'installed' | 'unchanged' | 'printed';

const home = (deps: HierarchyDeps): string => deps.env.HOME || os.homedir();

const isUnder = (child: string, parent: string): boolean => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

const sessionPath = (deps: HierarchyDeps): string =>
  deps.env.PATH || '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin';

/**
 * AISDLC-1528: the webhook URL the installer's own environment carries, or undefined. It goes into the
 * user-local plist (`~/Library/LaunchAgents`, mode 0600, never inside a repository) and nowhere else; a
 * value that is not an HTTPS URL is dropped with a line that does not echo it.
 */
function webhookFromEnv(deps: HierarchyDeps): string | undefined {
  const url = deps.env[WATCHDOG_WEBHOOK_ENV];
  if (!url) return undefined;
  if (webhookUrlProblem(url)) {
    deps.log(`${WATCHDOG_WEBHOOK_ENV} is set but is not an HTTPS URL; the job gets no webhook`);
    return undefined;
  }
  return url;
}

/** Why a webhook URL is refused, or undefined. The message never carries the value. */
export function webhookUrlProblem(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'the webhook URL is not a valid URL';
  }
  return parsed.protocol === 'https:' ? undefined : 'the webhook URL is not HTTPS';
}

const isLoaded = (deps: HierarchyDeps, label: string): boolean => {
  try {
    return (
      deps.run('launchctl', ['print', `gui/${uid()}/${label}`], { cwd: deps.cwd })?.status === 0
    );
  } catch {
    return false;
  }
};

/**
 * Install and load the job. A second call with the same board directory and CLI path changes nothing; a
 * changed one rewrites the plist and reloads it. Prints the line to schedule where there is no launchd.
 * @throws when launchd refuses the job.
 */
export function installWatchdogJob(
  deps: HierarchyDeps,
  platform: NodeJS.Platform = process.platform,
): WatchdogInstall {
  const realHome = deps.realHome ?? os.homedir();
  const cliPath = deps.binPath ?? process.argv[1] ?? '';
  // AISDLC-1578: a job that cannot name the real CLI, or whose plist would not live under the real user's
  // home (a sandbox HOME), is never loaded into the login session: a deleted sandbox leaves it firing forever.
  if (!/^cli-hierarchy(\.m?js)?$/.test(path.basename(cliPath))) {
    deps.log(`watchdog job not installed: ${cliPath || '(no path)'} is not cli-hierarchy`);
    return 'printed';
  }
  if (!isUnder(home(deps), realHome)) {
    deps.log(
      `watchdog job not installed: ${home(deps)} is not under the real home directory ${realHome}`,
    );
    return 'printed';
  }
  const args = watchdogArgs(process.execPath, cliPath, deps.boardDir);
  if (platform !== 'darwin') {
    deps.log(watchdogScheduleLine(process.execPath, cliPath, deps.boardDir));
    return 'printed';
  }
  const label = watchdogLabel(deps.boardDir);
  const plist = watchdogPlistPath(home(deps), label);
  const body = renderWatchdogPlist(
    label,
    args,
    path.join(path.resolve(deps.boardDir), WATCHDOG_JOB_LOG_FILE),
    sessionPath(deps),
    webhookFromEnv(deps),
    repoRootOfBoard(deps.boardDir) ?? deps.cwd,
  );
  let existing: string | undefined;
  try {
    existing = readFileSync(plist, 'utf-8');
  } catch {
    /* not installed */
  }
  if (existing === body && isLoaded(deps, label)) return 'unchanged';
  mkdirSync(path.dirname(plist), { recursive: true });
  mkdirSync(deps.boardDir, { recursive: true });
  writeFileSync(plist, body, { mode: 0o600 });
  const dom = `gui/${uid()}/${label}`;
  deps.run('launchctl', ['bootout', dom], { cwd: deps.cwd });
  const r = deps.run('launchctl', ['bootstrap', `gui/${uid()}`, plist], { cwd: deps.cwd });
  if (r?.status !== 0) {
    throw new Error(
      `launchctl bootstrap failed, the watchdog job is NOT installed:\n${(r?.stderr ?? '').trim()}\nplist: ${plist}`,
    );
  }
  deps.log(`watchdog job ${label} loaded (every ${WATCHDOG_INTERVAL_SEC}s)`);
  return 'installed';
}

/** Unload the job and delete its plist. Best effort; returns whether a plist was there. */
export function removeWatchdogJob(deps: HierarchyDeps): boolean {
  const label = watchdogLabel(deps.boardDir);
  const plist = watchdogPlistPath(home(deps), label);
  let had = true;
  try {
    readFileSync(plist);
  } catch {
    had = false;
  }
  deps.run('launchctl', ['bootout', `gui/${uid()}/${label}`], { cwd: deps.cwd });
  rmSync(plist, { force: true });
  return had;
}

/** Whether the job is expected here: its plist is installed. */
export function watchdogJobInstalled(deps: Pick<HierarchyDeps, 'boardDir' | 'env'>): boolean {
  try {
    readFileSync(watchdogPlistPath(deps.env.HOME || os.homedir(), watchdogLabel(deps.boardDir)));
    return true;
  } catch {
    return false;
  }
}

/**
 * The stale-watchdog line for `status` and the tick, or undefined. Only a job that is expected (installed)
 * can be stale: a job never installed is silent.
 */
export function watchdogStaleLine(
  boardDir: string,
  now: Date,
  expected: boolean,
): string | undefined {
  if (!expected) return undefined;
  // Read here, not through watchdog.ts: that module reaches the tick, and the tick imports this one.
  let startedAt: unknown;
  try {
    startedAt = (
      JSON.parse(readFileSync(path.join(boardDir, 'watchdog-report.json'), 'utf8')) as {
        startedAt?: unknown;
      }
    ).startedAt;
  } catch {
    /* no report */
  }
  const report = typeof startedAt === 'string' ? startedAt : undefined;
  const at = report ? Date.parse(report) : NaN;
  if (!report || !Number.isFinite(at)) {
    return `watchdog stale: the job is installed but there is no watchdog-report.json (expected a run every ${WATCHDOG_INTERVAL_SEC}s)`;
  }
  const age = Math.max(0, Math.round((now.getTime() - at) / 1000));
  return age > WATCHDOG_STALE_SEC
    ? `watchdog stale: last run ${age}s ago, limit ${WATCHDOG_STALE_SEC}s (${WATCHDOG_INTERVAL_SEC}s interval); is the job loaded? run \`cli-hierarchy up\``
    : undefined;
}
