/**
 * The project registry and the service state file of the local control service (RFC-0066 phase 3,
 * AISDLC-1561). One service per machine serves every registered project. Registering is explicit; nothing
 * here scans the disk. Files live in the user's configuration directory (`$XDG_CONFIG_HOME/ai-sdlc` or
 * `~/.config/ai-sdlc`; on Windows `~` is the profile folder, see `userHome`), written with mode 0600 under a temporary name and renamed into place.
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const REGISTRY_FILE = 'projects.json';
export const SERVICE_STATE_FILE = 'control-service.json';
export const SERVICE_LOG_FILE = 'control-service.log';
export const CONTROL_SERVICE_LABEL = 'com.ai-sdlc.control-service';
/** How often a running service refreshes `lastSeenAt`. */
export const SERVICE_HEARTBEAT_MS = 30_000;
/** A `lastSeenAt` older than this means a live process that is not responding (DEC-0576). */
export const SERVICE_STALE_MS = 120_000;

/**
 * The user's home folder, by the rule the CLI, the service and the desktop app share (AISDLC-1849).
 * On Windows it is the profile folder: `HOME` is not set there, and a shell such as Git Bash that
 * sets it must not move the files.
 */
export function userHome(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  return (platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
}

/**
 * `$XDG_CONFIG_HOME/ai-sdlc` when absolute, else `<home>/.config/ai-sdlc`. On Windows absolute means
 * with a drive letter or a share: a Git Bash path such as `/c/Users/x` is ignored.
 */
export function controlConfigDir(
  env: Record<string, string | undefined> = process.env,
  home: string = userHome(env),
  platform: NodeJS.Platform = process.platform,
): string {
  const paths = platform === 'win32' ? path.win32 : path;
  const xdg = env.XDG_CONFIG_HOME;
  const usable =
    !!xdg && (platform === 'win32' ? /^([A-Za-z]:[\\/]|\\\\)/.test(xdg) : path.isAbsolute(xdg));
  return paths.join(usable ? xdg : paths.join(home, '.config'), 'ai-sdlc');
}

export const registryFilePath = (configDir: string): string => path.join(configDir, REGISTRY_FILE);
export const serviceStateFilePath = (configDir: string): string =>
  path.join(configDir, SERVICE_STATE_FILE);

function writeAtomic(file: string, text: string): void {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`);
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** The registered project roots, in registration order. A missing or unreadable file is an empty list. */
export function readRegistry(file: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { projects?: unknown };
    if (!Array.isArray(parsed.projects)) return [];
    const roots = parsed.projects
      .map((p) => (p as { root?: unknown } | null)?.root)
      .filter((r): r is string => typeof r === 'string' && path.isAbsolute(r));
    return [...new Set(roots)];
  } catch {
    return [];
  }
}

/** Adds `root` to the registry. Returns false when it was already there. */
export function registerProject(file: string, root: string): boolean {
  const abs = path.resolve(root);
  const roots = readRegistry(file);
  if (roots.includes(abs)) return false;
  roots.push(abs);
  writeAtomic(
    file,
    `${JSON.stringify({ schemaVersion: 'v1', projects: roots.map((r) => ({ root: r })) }, null, 2)}\n`,
  );
  return true;
}

/** What a running service records so a reader can tell it is up without a connection. */
export interface ServiceState {
  pid: number;
  port: number;
  serviceVersion: string;
  contractVersion: string;
  startedAt: string;
  /** The commit and time of the running build, when the build recorded them. */
  commit?: string;
  builtAt?: string;
  /** The checkout the service runs from, when it runs from one. */
  checkout?: string;
  /** Last sign of life; absent from a service that predates it, which is judged on the pid alone. */
  lastSeenAt?: string;
}

export function writeServiceState(file: string, state: ServiceState): void {
  writeAtomic(file, `${JSON.stringify(state)}\n`);
}

export function removeServiceState(file: string): void {
  rmSync(file, { force: true });
}

export function readServiceState(file: string): ServiceState | undefined {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) as Partial<ServiceState>;
    if (
      typeof s.pid === 'number' &&
      typeof s.port === 'number' &&
      typeof s.serviceVersion === 'string' &&
      typeof s.contractVersion === 'string' &&
      typeof s.startedAt === 'string'
    ) {
      return s as ServiceState;
    }
  } catch {
    /* no state */
  }
  return undefined;
}

/**
 * The launchd label. `AI_SDLC_SERVICE_LABEL` gives a second job beside an installed one (the release
 * check, AISDLC-1848); a value that is not a plain label is ignored.
 */
export function controlServiceLabel(env: Record<string, string | undefined> = process.env): string {
  const label = env.AI_SDLC_SERVICE_LABEL;
  return label && /^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(label) ? label : CONTROL_SERVICE_LABEL;
}

/** Where the launchd job's plist lives. */
export function controlServicePlistPath(home: string, label = CONTROL_SERVICE_LABEL): string {
  return path.join(home, 'Library', 'LaunchAgents', `${label}.plist`);
}

/** The copy of the registered Windows task, kept so a reader needs no process to see the job. */
export function controlServiceTaskFile(env: Record<string, string | undefined>): string {
  return path.join(controlConfigDir(env), `${controlServiceLabel(env)}.task.xml`);
}

/** Where the systemd user unit lives (Linux): beside the configuration folder. */
export function controlServiceUnitPath(env: Record<string, string | undefined>): string {
  const base = path.dirname(controlConfigDir(env));
  return path.join(base, 'systemd', 'user', `${controlServiceLabel(env)}.service`);
}

/**
 * Whether the job is installed: its plist (macOS), its task file (Windows) or its unit (Linux)
 * exists. Read-only.
 */
export function controlServiceJobInstalled(env: Record<string, string | undefined>): boolean {
  return (
    existsSync(controlServicePlistPath(env.HOME || os.homedir(), controlServiceLabel(env))) ||
    existsSync(controlServiceTaskFile(env)) ||
    existsSync(controlServiceUnitPath(env))
  );
}

/** Whether the root of a registered project is still a directory. */
export function projectAvailable(root: string): boolean {
  return existsSync(root);
}
