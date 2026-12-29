/**
 * The local control service as an operating-system job (RFC-0066 phase 3, AISDLC-1561). One launchd agent
 * per machine runs `@ai-sdlc/control-service` for every registered project. `cli-hierarchy service install`
 * writes and loads it, `remove` unloads it and leaves the registry, `status` reads it back. `up` registers
 * the project with it when it is installed and never installs it. The job's working directory is the user's
 * home directory; nothing uses it to find a project. On Windows the job is a scheduled task of the
 * current user (AISDLC-1849, `control-service-windows.ts`); on Linux it is a systemd user unit
 * (AISDLC-1850, `control-service-systemd.ts`).
 *
 * `@ai-sdlc/control-service` is found by resolving it; pipeline-cli has no dependency on it.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { repoRootOfBoard } from '../dispatch/board.js';
import {
  CONTROL_SERVICE_LABEL,
  SERVICE_LOG_FILE,
  controlConfigDir,
  controlServiceJobInstalled,
  controlServiceLabel,
  controlServicePlistPath,
  controlServiceUnitPath,
  projectAvailable,
  readRegistry,
  readServiceState,
  registerProject,
  registryFilePath,
  serviceStateFilePath,
  userHome,
} from './control-registry.js';
import {
  installSystemdJob,
  removeSystemdJob,
  userManagerAnswers,
} from './control-service-systemd.js';
import {
  disableWindowsTask,
  installWindowsJob,
  removeWindowsJob,
} from './control-service-windows.js';
import { updateView, type UpdateView } from './self-update-state.js';
import {
  findServiceRelease,
  placeServiceRelease,
  serviceDataDir,
  type ServiceRelease,
} from './service-release.js';
import type { HierarchyDeps } from './types.js';

export const CONTROL_SERVICE_PACKAGE = '@ai-sdlc/control-service';

const uid = (): number => (typeof process.getuid === 'function' ? process.getuid() : 0);
const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const homeOf = (deps: Pick<HierarchyDeps, 'env'>, platform?: NodeJS.Platform): string =>
  userHome(deps.env, platform);

/** The monorepo sibling `control-service/`, found by walking up from `startDir`. */
function findCheckoutSibling(startDir: string): string | undefined {
  let dir = path.resolve(startDir);
  for (;;) {
    const pkg = path.join(dir, 'control-service', 'package.json');
    if (existsSync(pkg)) {
      try {
        const name = (JSON.parse(readFileSync(pkg, 'utf-8')) as { name?: unknown }).name;
        if (name === CONTROL_SERVICE_PACKAGE) return path.join(dir, 'control-service');
      } catch {
        /* not our package */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/**
 * The service entry point (`dist/main.js`): the resolvable package first, then the checkout sibling.
 * Undefined when neither exists.
 * @throws when the checkout sibling exists but is not built.
 */
export function resolveControlServiceMain(
  startDir: string = path.dirname(fileURLToPath(import.meta.url)),
  resolvePackage: (name: string) => string = (name) => createRequire(import.meta.url).resolve(name),
): string | undefined {
  try {
    const entry = resolvePackage(CONTROL_SERVICE_PACKAGE);
    return path.join(path.dirname(entry), 'main.js');
  } catch {
    /* not resolvable: try the checkout */
  }
  const sibling = findCheckoutSibling(startDir);
  if (!sibling) return undefined;
  const main = path.join(sibling, 'dist', 'main.js');
  if (!existsSync(main)) {
    throw new Error(
      `${sibling} is not built: nothing was written. Run \`pnpm --filter @ai-sdlc/control-service build\`, then \`cli-hierarchy service install\` again.`,
    );
  }
  return main;
}

/**
 * Registers the git work tree root of the working directory when it has a `.ai-sdlc/` directory.
 * Returns the root, or undefined when the working directory is not in such a tree.
 */
export function registerCurrentProject(deps: HierarchyDeps): string | undefined {
  let root = '';
  try {
    root = (
      deps.run('git', ['rev-parse', '--show-toplevel'], { cwd: deps.cwd })?.stdout ?? ''
    ).trim();
  } catch {
    /* not a git work tree */
  }
  if (!root || !existsSync(path.join(root, '.ai-sdlc'))) {
    deps.log(
      'no ai-sdlc project here, so none was registered; add one later from the desktop app (add project) or run `cli-hierarchy service install` inside the project',
    );
    return undefined;
  }
  const added = registerProject(registryFilePath(controlConfigDir(deps.env, homeOf(deps))), root);
  deps.log(added ? `registered ${root}` : `${root} already registered`);
  return root;
}

/** The argv of the job: the real node, the service entry and the absolute registry file. */
export function controlServiceArgs(nodePath: string, mainPath: string, registry: string): string[] {
  return [nodePath, mainPath, '--registry', registry];
}

export function renderControlServicePlist(
  args: string[],
  logPath: string,
  envPath: string,
  home: string,
  label: string = CONTROL_SERVICE_LABEL,
): string {
  const argv = args.map((a) => `    <string>${xml(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${argv}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>${xml(home)}</string>
    <key>PATH</key><string>${xml(envPath)}</string>
  </dict>
  <key>WorkingDirectory</key><string>${xml(home)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(logPath)}</string>
  <key>StandardErrorPath</key><string>${xml(logPath)}</string>
</dict>
</plist>
`;
}

/** The line to schedule where no service manager this command knows is there. */
export function controlServiceScheduleLine(args: string[]): string {
  return `no launchd and no systemd user manager here, so nothing was installed. Run the control service under your own supervisor (a login script, another init system):\n  ${args.join(' ')}`;
}

export type ControlServiceInstall = 'installed' | 'unchanged' | 'printed';

/** What `service install` needs besides the hierarchy deps; injected by tests. */
export interface ServiceJobOptions {
  platform?: NodeJS.Platform;
  /** Replaces resolving `@ai-sdlc/control-service`. */
  resolveMain?: () => string | undefined;
  /** Replaces the search for the release archive this code is part of. */
  findRelease?: () => ServiceRelease | undefined;
}

const isLoaded = (deps: HierarchyDeps): boolean => {
  try {
    return (
      deps.run('launchctl', ['print', `gui/${uid()}/${controlServiceLabel(deps.env)}`], {
        cwd: homeOf(deps),
      })?.status === 0
    );
  } catch {
    return false;
  }
};

/**
 * Install and load the job. Writes nothing when the service package cannot be resolved.
 * @throws when the package is not installed or launchd refuses the job.
 */
export function installControlServiceJob(
  deps: HierarchyDeps,
  opts: ServiceJobOptions = {},
): ControlServiceInstall {
  const platform = opts.platform ?? process.platform;
  const windows = platform === 'win32';
  const home = homeOf(deps, platform);
  const release = (opts.findRelease ?? findServiceRelease)();
  let main: string | undefined;
  let node = process.execPath;
  let placed: { root: string; copied: boolean } | undefined;
  if (release) {
    placed = placeServiceRelease(release, serviceDataDir(deps.env, home), () => {
      if (windows) disableWindowsTask(deps, home);
    });
    main = path.join(placed.root, 'control-service', 'dist', 'main.js');
    node = path.join(placed.root, 'node', 'bin', windows ? 'node.exe' : 'node');
    deps.log(
      `control service ${release.version} is in ${placed.root}; the download can be deleted. Later: ${path.join(placed.root, windows ? 'ai-sdlc-service.cmd' : 'ai-sdlc-service')} status|remove`,
    );
  } else {
    main = (opts.resolveMain ?? resolveControlServiceMain)();
  }
  if (!main) {
    throw new Error(
      `${CONTROL_SERVICE_PACKAGE} is not installed: nothing was written. Install the package, then run \`cli-hierarchy service install\` again.`,
    );
  }
  const configDir = controlConfigDir(deps.env, home);
  const args = controlServiceArgs(node, main, registryFilePath(configDir));
  const port = Number(deps.env.AI_SDLC_SERVICE_PORT);
  if (Number.isInteger(port) && port > 0 && port <= 65535) args.push('--port', String(port));
  if (windows) {
    return installWindowsJob(deps, {
      args,
      home,
      configDir,
      logPath: path.join(configDir, SERVICE_LOG_FILE),
      copied: placed?.copied ?? false,
    });
  }
  // The archive's node comes last: it is only for a machine that has none of its own.
  const withRuntime = (userPath: string): string =>
    release ? `${userPath}:${path.dirname(node)}` : userPath;
  if (platform === 'linux' && userManagerAnswers(deps, home)) {
    const xdg = deps.env.XDG_CONFIG_HOME;
    return installSystemdJob(deps, {
      args,
      env: {
        HOME: home,
        PATH: withRuntime(deps.env.PATH || '/usr/local/bin:/usr/bin:/bin'),
        // The service and this command must use the same configuration folder.
        ...(xdg && path.isAbsolute(xdg) ? { XDG_CONFIG_HOME: xdg } : {}),
        // Says that something starts it again, so it stops for a new build.
        AI_SDLC_SERVICE_JOB: controlServiceLabel(deps.env),
      },
      home,
      configDir,
      logPath: path.join(configDir, SERVICE_LOG_FILE),
      copied: placed?.copied ?? false,
    });
  }
  if (platform !== 'darwin') {
    deps.log(controlServiceScheduleLine(args));
    return 'printed';
  }
  const label = controlServiceLabel(deps.env);
  const userPath = deps.env.PATH || '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin';
  const body = renderControlServicePlist(
    args,
    path.join(configDir, SERVICE_LOG_FILE),
    withRuntime(userPath),
    home,
    label,
  );
  const plist = controlServicePlistPath(home, label);
  let existing: string | undefined;
  try {
    existing = readFileSync(plist, 'utf-8');
  } catch {
    /* not installed */
  }
  if (existing === body && !placed?.copied && isLoaded(deps)) return 'unchanged';
  mkdirSync(path.dirname(plist), { recursive: true });
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  writeFileSync(plist, body, { mode: 0o600 });
  chmodSync(plist, 0o600);
  const dom = `gui/${uid()}/${label}`;
  deps.run('launchctl', ['bootout', dom], { cwd: home });
  const r = deps.run('launchctl', ['bootstrap', `gui/${uid()}`, plist], { cwd: home });
  if (r?.status !== 0) {
    throw new Error(
      `launchctl bootstrap failed, the control service job is NOT installed:\n${(r?.stderr ?? '').trim()}\nplist: ${plist}`,
    );
  }
  deps.log(`control service job ${label} loaded`);
  return 'installed';
}

/** Unload the job and delete its file; the registry stays. Returns whether a job was there. */
export function removeControlServiceJob(
  deps: HierarchyDeps,
  opts: ServiceJobOptions = {},
): boolean {
  const platform = opts.platform ?? process.platform;
  const home = homeOf(deps, platform);
  const had = controlServiceJobInstalled(deps.env);
  if (platform === 'win32') {
    removeWindowsJob(deps, home);
    return had;
  }
  // A unit file can be here on another platform, in a configuration folder shared with Linux.
  if (platform === 'linux' && existsSync(controlServiceUnitPath(deps.env))) {
    removeSystemdJob(deps, home);
    return had;
  }
  const label = controlServiceLabel(deps.env);
  deps.run('launchctl', ['bootout', `gui/${uid()}/${label}`], { cwd: home });
  rmSync(controlServicePlistPath(home, label), { force: true });
  return had;
}

/**
 * `up` registers the project when the job is installed; without it nothing is written and nothing is
 * installed. Returns whether the project was added.
 */
export function registerWithService(deps: HierarchyDeps): boolean {
  if (!controlServiceJobInstalled(deps.env)) return false;
  const root = repoRootOfBoard(deps.boardDir) ?? deps.cwd;
  const added = registerProject(registryFilePath(controlConfigDir(deps.env, homeOf(deps))), root);
  if (added) deps.log(`registered ${root} with the control service`);
  return added;
}

export interface ControlServiceStatus {
  installed: boolean;
  answering: boolean;
  serviceVersion?: string;
  contractVersion?: string;
  /** The running commit, main and the last automatic build. */
  update?: UpdateView;
  projects: { root: string; available: boolean }[];
}

/** Whether something accepts a connection on the loopback port. */
export function probeLoopback(port: number, timeoutMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const done = (ok: boolean): void => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** The update view, when there is anything to say. */
function updateOf(configDir: string, running: Parameters<typeof updateView>[1]) {
  const update = updateView(configDir, running);
  const quiet = !update.running && update.build.status === 'none' && update.autoUpdate;
  return quiet ? {} : { update };
}

/** Installed or not, answering or not, versions and registered projects. */
export async function controlServiceStatus(
  deps: Pick<HierarchyDeps, 'env'>,
  probe: (port: number) => Promise<boolean> = probeLoopback,
): Promise<ControlServiceStatus> {
  const configDir = controlConfigDir(deps.env, homeOf(deps));
  const state = readServiceState(serviceStateFilePath(configDir));
  const answering = state ? await probe(state.port) : false;
  return {
    installed: controlServiceJobInstalled(deps.env),
    answering,
    ...(answering && state
      ? { serviceVersion: state.serviceVersion, contractVersion: state.contractVersion }
      : {}),
    // A running service with no checkout and no commit is an installed one: it follows nothing.
    ...(answering && state && !state.checkout && !state.commit
      ? {}
      : updateOf(configDir, (answering && state) || {})),
    projects: readRegistry(registryFilePath(configDir)).map((root) => ({
      root,
      available: projectAvailable(root),
    })),
  };
}

const short = (sha: string | undefined): string => sha?.slice(0, 9) ?? 'unknown';

function formatUpdate(u: UpdateView | undefined): string[] {
  if (!u) return [];
  const lines: string[] = [];
  if (u.running || u.main) {
    lines.push(
      `commit: running ${short(u.running)}, main ${short(u.main)}${u.behind ? ' (behind)' : ''}`,
    );
  }
  if (u.newerBuildWaiting) {
    lines.push('a newer build is waiting: restart the service to run it');
  }
  if (!u.autoUpdate) lines.push('automatic rebuild: off');
  if (u.build.status === 'building') lines.push('build: running');
  if (u.build.status === 'failed') {
    lines.push(`build: failed at ${short(u.build.commit)}`, u.build.error ?? '');
  }
  return lines;
}

/** The status as lines for the terminal. */
export function formatControlServiceStatus(s: ControlServiceStatus): string[] {
  const lines = [
    `job: ${s.installed ? 'installed' : 'not installed'}`,
    `service: ${s.answering ? 'answering' : 'not answering'}`,
  ];
  if (s.serviceVersion) {
    lines.push(`versions: service ${s.serviceVersion}, contract ${s.contractVersion}`);
  }
  lines.push(...formatUpdate(s.update));
  lines.push(`projects: ${s.projects.length}`);
  for (const p of s.projects) lines.push(`  ${p.root}${p.available ? '' : ' (unavailable)'}`);
  return lines;
}
