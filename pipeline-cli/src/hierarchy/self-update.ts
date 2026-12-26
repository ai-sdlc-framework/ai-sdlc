/**
 * Rebuilds the control service, the desktop app and the packages they are built from after a sync of
 * the main checkout changed their sources (AISDLC-1768).
 *
 * The sync asks with {@link requestUpdate}, which never waits for a build. One detached worker
 * ({@link runUpdate}) builds in a side clone of the checkout, in dependency order, and replaces the
 * checkout's output only when every build succeeded.
 */

import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import { now as clock } from '../clock.js';
import { stripGitRedirects } from './git-env.js';
import {
  NOT_A_SOURCE,
  autoUpdateEnabled,
  gitOutput,
  processAlive,
  readUpdateState,
  updatePaths,
  writeJson,
  type UpdateState,
} from './self-update-state.js';

/** What is run, or restarted: the build covers these and every workspace package they use. */
const TARGETS = ['@ai-sdlc/control-service', '@ai-sdlc/desktop-app'];
const APP = '@ai-sdlc/desktop-app';
const APP_BINARY = 'desktop-app/src-tauri/target/release/ai-sdlc-desktop';
/** Sources a package's build reads outside its own directory. */
const EXTRA_SOURCES: Record<string, string[]> = { '@ai-sdlc/reference': ['spec/schemas'] };
const ERROR_TAIL = 4000;

export interface WorkspacePackage {
  name: string;
  dir: string;
  /** Workspace packages it depends on. */
  deps: string[];
}

/**
 * The targets and every workspace package they use, each after the packages it depends on. Empty
 * when `root` is not a checkout of this repository.
 */
export function buildOrder(root: string): WorkspacePackage[] {
  const byName = new Map<string, WorkspacePackage>();
  let workspace: string;
  try {
    workspace = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
  } catch {
    return [];
  }
  for (const line of workspace.split('\n')) {
    const dir = /^\s*-\s*['"]?([^'"#\s]+)/.exec(line)?.[1];
    if (!dir) continue;
    try {
      const pkg = JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8')) as {
        name: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })
        .filter(([, v]) => v.startsWith('workspace:'))
        .map(([n]) => n);
      byName.set(pkg.name, { name: pkg.name, dir, deps });
    } catch {
      /* a listed directory without a package */
    }
  }
  if (!TARGETS.every((t) => byName.has(t))) return [];
  const order: WorkspacePackage[] = [];
  const seen = new Set<string>();
  const visit = (name: string): void => {
    const pkg = byName.get(name);
    if (!pkg || seen.has(name)) return;
    seen.add(name);
    pkg.deps.forEach(visit);
    order.push(pkg);
  };
  TARGETS.forEach(visit);
  return order;
}

const sourceDirs = (pkg: WorkspacePackage): string[] => [
  pkg.dir,
  ...(EXTRA_SOURCES[pkg.name] ?? []),
];

/** Whether any changed file is a source of a package of `order`. */
export function changesSources(changed: string[], order: WorkspacePackage[]): boolean {
  const dirs = order.flatMap(sourceDirs);
  return changed.some((f) => !NOT_A_SOURCE.test(f) && dirs.some((d) => f.startsWith(`${d}/`)));
}

export interface RequestInput {
  root: string;
  /** The commits the sync moved between. */
  from: string;
  to: string;
}

export type RequestOutcome =
  'not-this-repository' | 'off' | 'nothing-built' | 'unchanged' | 'queued' | 'started';

export interface RequestDeps {
  configDir: string;
  /** Starts the detached worker. */
  startWorker: (root: string) => void;
  alive?: (pid: number) => boolean;
}

function lockHolder(lock: string): number | undefined {
  try {
    return Number(readFileSync(lock, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Asks for a build after a sync. Returns at once; the build itself runs in the worker. */
export function requestUpdate(input: RequestInput, deps: RequestDeps): RequestOutcome {
  const order = buildOrder(input.root);
  if (order.length === 0) return 'not-this-repository';
  if (!autoUpdateEnabled(deps.configDir)) return 'off';
  // Only a checkout that runs a build of its own has something to replace.
  if (!existsSync(path.join(input.root, 'control-service', 'dist'))) return 'nothing-built';
  const diff = gitOutput(input.root, ['diff', '--name-only', input.from, input.to]);
  if (diff === undefined || !changesSources(diff.split('\n'), order)) return 'unchanged';
  const paths = updatePaths(deps.configDir);
  mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  writeFileSync(paths.pending, input.to);
  const holder = lockHolder(paths.lock);
  if (holder !== undefined && (deps.alive ?? processAlive)(holder)) return 'queued';
  deps.startWorker(input.root);
  return 'started';
}

export interface CommandResult {
  status: number | null;
  output: string;
}

export type RunCommand = (
  program: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv },
) => CommandResult;

export const runCommand: RunCommand = (program, args, opts) => {
  const r = spawnSync(program, args, { ...opts, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return {
    status: r.status,
    output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}`,
  };
};

export interface WorkerDeps {
  configDir: string;
  run?: RunCommand;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  alive?: (pid: number) => boolean;
}

/** Takes the build lock; false when a live worker holds it. */
function takeLock(lock: string, alive: (pid: number) => boolean): boolean {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
      return true;
    } catch {
      const holder = lockHolder(lock);
      if (holder !== undefined && holder > 0 && alive(holder)) return false;
      rmSync(lock, { force: true });
    }
  }
  return false;
}

/** The environment of the builds: no git redirect, and the tools a background job may not have. */
function buildEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const home = base.HOME || os.homedir();
  return {
    ...stripGitRedirects(base),
    PATH: [base.PATH, path.dirname(process.execPath), path.join(home, '.cargo', 'bin')]
      .filter(Boolean)
      .join(path.delimiter),
  };
}

/** Replaces every target with its source; restores all of them when one rename fails. */
function swapOutputs(outputs: { from: string; to: string }[]): void {
  const staged = outputs.map(({ from, to }) => {
    // Under node_modules: ignored by git, and on the same volume so the rename is atomic.
    const holding = path.join(path.dirname(to), 'node_modules', '.self-update');
    mkdirSync(holding, { recursive: true });
    const next = path.join(holding, `${path.basename(to)}.new`);
    const previous = path.join(holding, `${path.basename(to)}.old`);
    rmSync(next, { recursive: true, force: true });
    rmSync(previous, { recursive: true, force: true });
    if (path.basename(to) === 'dist') cpSync(from, next, { recursive: true });
    else copyFileSync(from, next);
    return { to, next, previous };
  });
  const done: typeof staged = [];
  try {
    for (const s of staged) {
      mkdirSync(path.dirname(s.to), { recursive: true });
      if (existsSync(s.to)) renameSync(s.to, s.previous);
      done.push(s);
      renameSync(s.next, s.to);
    }
  } catch (err) {
    for (const s of done.reverse()) {
      if (!existsSync(s.previous)) continue;
      rmSync(s.to, { recursive: true, force: true });
      renameSync(s.previous, s.to);
    }
    throw err;
  }
  for (const s of staged) rmSync(s.previous, { recursive: true, force: true });
}

/** One build of the checkout's HEAD. Records the outcome; never throws for a failed build. */
function buildOnce(root: string, deps: WorkerDeps): void {
  const run = deps.run ?? runCommand;
  const now = deps.now ?? clock;
  const paths = updatePaths(deps.configDir);
  const env = buildEnv(deps.env ?? process.env);
  const previous = readUpdateState(deps.configDir);
  const state: UpdateState = previous?.root === root ? previous : { root, built: {} };
  const commit = gitOutput(root, ['rev-parse', 'HEAD']) ?? '';
  const side = path.join(
    paths.dir,
    `build-${createHash('sha1').update(root).digest('hex').slice(0, 8)}`,
  );

  const step = (program: string, args: string[], cwd: string, extra?: NodeJS.ProcessEnv): void => {
    const r = run(program, args, { cwd, env: { ...env, ...extra } });
    appendFileSync(paths.log, `$ ${program} ${args.join(' ')}\n${r.output}\n`);
    if (r.status !== 0) {
      throw new Error(`${program} ${args.join(' ')} failed:\n${r.output.slice(-ERROR_TAIL)}`);
    }
  };

  try {
    writeFileSync(paths.log, `build of ${commit}\n`);
    if (!commit) throw new Error(`cannot read HEAD of ${root}`);
    if (!existsSync(path.join(side, '.git'))) {
      rmSync(side, { recursive: true, force: true });
      step('git', ['clone', '--shared', '--no-checkout', root, side], paths.dir);
    }
    step('git', ['checkout', '--force', '--detach', commit], side);

    const order = buildOrder(side);
    if (order.length === 0) throw new Error('the workspace of the build copy has no targets');
    const trees = new Map(
      order.map((p) => [
        p.name,
        sourceDirs(p)
          .map((d) => gitOutput(side, ['rev-parse', `HEAD:${d}`]) ?? '')
          .join(' '),
      ]),
    );
    // A package is built when its source moved, its output is missing, or a dependency is built.
    const stale = new Set<string>();
    for (const p of order) {
      if (
        state.built[p.name] !== trees.get(p.name) ||
        !existsSync(path.join(root, p.dir, 'dist')) ||
        p.deps.some((d) => stale.has(d))
      ) {
        stale.add(p.name);
      }
    }
    const lock = gitOutput(side, ['rev-parse', 'HEAD:pnpm-lock.yaml']);
    const builds = order.filter((p) => stale.has(p.name));
    const outputs: { from: string; to: string }[] = [];
    let appStamp: string | undefined;
    if (builds.length > 0) {
      step(
        'pnpm',
        [
          'install',
          '--frozen-lockfile',
          '--prefer-offline',
          ...TARGETS.flatMap((t) => ['--filter', `${t}...`]),
        ],
        side,
      );
    }
    for (const p of order) {
      // A dependency that is not rebuilt still has to be there for the ones that are.
      if (!stale.has(p.name) && (builds.length === 0 || existsSync(path.join(side, p.dir, 'dist'))))
        continue;
      rmSync(path.join(side, p.dir, 'dist'), { recursive: true, force: true });
      const native = p.name === APP && existsSync(path.join(root, APP_BINARY));
      if (native) appStamp = now().toISOString();
      step(
        'pnpm',
        ['--filter', p.name, native ? 'tauri:build' : 'build'],
        side,
        native ? { AI_SDLC_APP_BUILD_STAMP: appStamp } : undefined,
      );
      if (!stale.has(p.name)) continue;
      outputs.push({ from: path.join(side, p.dir, 'dist'), to: path.join(root, p.dir, 'dist') });
      if (native) {
        outputs.push({ from: path.join(side, APP_BINARY), to: path.join(root, APP_BINARY) });
      }
    }
    // The service watches its own output, so it is replaced after everything it loads.
    outputs.sort(
      (a, b) =>
        Number(a.to === path.join(root, 'control-service', 'dist')) -
        Number(b.to === path.join(root, 'control-service', 'dist')),
    );
    if (outputs.length > 0 && lock !== state.lock) {
      step('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], root);
      state.lock = lock;
    }
    swapOutputs(outputs);
    for (const p of builds) state.built[p.name] = trees.get(p.name)!;
    if (appStamp && stale.has(APP)) state.appBuildStamp = appStamp;
    state.lastBuild = { status: 'ok', commit, at: now().toISOString() };
  } catch (err) {
    state.lastBuild = {
      status: 'failed',
      commit,
      at: now().toISOString(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
  writeJson(paths.state, state);
}

/**
 * The worker: builds while a request is pending. Requests that arrive during a build lead to one
 * more build. Returns the number of builds it ran; 0 when another worker holds the lock.
 */
export function runUpdate(root: string, deps: WorkerDeps): number {
  const paths = updatePaths(deps.configDir);
  const alive = deps.alive ?? processAlive;
  mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  let builds = 0;
  // A request written between the last look and the release of the lock is picked up here.
  while (existsSync(paths.pending) && takeLock(paths.lock, alive)) {
    try {
      while (existsSync(paths.pending)) {
        rmSync(paths.pending, { force: true });
        buildOnce(root, deps);
        builds += 1;
      }
    } finally {
      rmSync(paths.lock, { force: true });
    }
  }
  return builds;
}
