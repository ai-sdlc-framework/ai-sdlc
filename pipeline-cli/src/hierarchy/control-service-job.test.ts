import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runHierarchyCli } from '../cli/hierarchy.js';
import {
  controlConfigDir,
  controlServicePlistPath,
  controlServiceUnitPath,
  readRegistry,
  readServiceState,
  registerProject,
  registryFilePath,
  removeServiceState,
  serviceStateFilePath,
  writeServiceState,
} from './control-registry.js';
import {
  controlServiceStatus,
  formatControlServiceStatus,
  installControlServiceJob,
  probeLoopback,
  registerWithService,
  removeControlServiceJob,
  renderControlServicePlist,
  resolveControlServiceMain,
} from './control-service-job.js';
import { stripGitRedirects } from './git-env.js';
import { setAutoUpdate, updatePaths, writeJson } from './self-update-state.js';
import { readComponentLiveness, type WatchdogContext } from './handoff-readers.js';
import { PR_LIFECYCLE_DEFAULTS } from './pr-lifecycle-config.js';
import type { HierarchyDeps } from './types.js';

let root: string;
let home: string;
let board: string;
let calls: string[][];
let logs: string[];

const mkDeps = (): HierarchyDeps =>
  ({
    boardDir: board,
    cwd: root,
    env: { HOME: home, PATH: '/usr/bin' },
    log: (l: string) => logs.push(l),
    run: (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      return { status: 0, stdout: '', stderr: '' };
    },
  }) as unknown as HierarchyDeps;

const found = (): string => '/pkgs/control-service/dist/main.js';
const registry = (): string => registryFilePath(controlConfigDir({ HOME: home }, home));
const plist = (): string => controlServicePlistPath(home);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ctl-job-'));
  home = path.join(root, 'home');
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(home, { recursive: true });
  mkdirSync(board, { recursive: true });
  calls = [];
  logs = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('service install (AC3)', () => {
  it('renders a plist with the home directory as working directory', () => {
    const body = renderControlServicePlist(['/n', '/m.js', '--registry', '/r'], '/l', '/bin', home);
    expect(body).toContain(`<key>WorkingDirectory</key><string>${home}</string>`);
    expect(body).toContain('<key>KeepAlive</key><true/>');
    expect(body).toContain('<string>--registry</string>');
  });

  it('writes the plist with mode 0600 and loads it on macOS', () => {
    expect(installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found })).toBe(
      'installed',
    );
    expect(statSync(plist()).mode & 0o777).toBe(0o600);
    const body = readFileSync(plist(), 'utf8');
    expect(body).toContain(`<key>WorkingDirectory</key><string>${home}</string>`);
    expect(body).toContain(registry());
    expect(calls.some((c) => c[1] === 'bootstrap')).toBe(true);
  });

  it('is unchanged on a second install of a loaded job', () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    calls.length = 0;
    expect(installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found })).toBe(
      'unchanged',
    );
    expect(calls.every((c) => c[1] === 'print')).toBe(true);
  });

  it('throws when launchctl refuses the job', () => {
    const deps = mkDeps();
    deps.run = () => ({ status: 5, stdout: '', stderr: 'boom' }) as never;
    expect(() =>
      installControlServiceJob(deps, { platform: 'darwin', resolveMain: found }),
    ).toThrow(/launchctl bootstrap failed/);
  });
});

describe('service install without the package (AC6)', () => {
  it('exits non-zero naming the package and writes nothing', async () => {
    const err: string[] = [];
    const orig = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((s: string) => (err.push(String(s)), true)) as never;
    let code: number;
    try {
      code = await runHierarchyCli(['service', 'install'], mkDeps(), {
        service: { platform: 'darwin', resolveMain: () => undefined },
      });
    } finally {
      process.stderr.write = orig;
    }
    expect(code).not.toBe(0);
    expect(err.join('')).toContain('@ai-sdlc/control-service');
    expect(existsSync(plist())).toBe(false);
    expect(existsSync(registry())).toBe(false);
    expect(calls).toEqual([]);
  });

  it('resolves nothing in a tree where the package is absent', () => {
    // pipeline-cli has no dependency on the service; resolution is by lookup only.
    expect(
      resolveControlServiceMain(root, () => {
        throw new Error('MODULE_NOT_FOUND');
      }),
    ).toBeUndefined();
  });
});

const missing = (): string => {
  throw new Error('MODULE_NOT_FOUND');
};
const mkSibling = (name: string, built: boolean): string => {
  const sib = path.join(root, 'checkout', 'control-service');
  mkdirSync(path.join(sib, 'dist'), { recursive: true });
  writeFileSync(path.join(sib, 'package.json'), JSON.stringify({ name }));
  if (built) writeFileSync(path.join(sib, 'dist', 'main.js'), '');
  return sib;
};
const startIn = (): string => {
  const d = path.join(root, 'checkout', 'pipeline-cli', 'src');
  mkdirSync(d, { recursive: true });
  return d;
};

describe('resolveControlServiceMain (AISDLC-1623)', () => {
  it('prefers the resolvable package', () => {
    mkSibling('@ai-sdlc/control-service', true);
    expect(resolveControlServiceMain(startIn(), () => '/pkg/dist/index.js')).toBe(
      path.join('/pkg/dist', 'main.js'),
    );
  });

  it('falls back to the checkout sibling', () => {
    const sib = mkSibling('@ai-sdlc/control-service', true);
    expect(resolveControlServiceMain(startIn(), missing)).toBe(path.join(sib, 'dist', 'main.js'));
  });

  it('ignores a sibling with another package name', () => {
    mkSibling('something-else', true);
    expect(resolveControlServiceMain(startIn(), missing)).toBeUndefined();
  });

  it('names the build command for an unbuilt sibling and writes nothing', async () => {
    mkSibling('@ai-sdlc/control-service', false);
    expect(() => resolveControlServiceMain(startIn(), missing)).toThrow(
      'pnpm --filter @ai-sdlc/control-service build',
    );
    const err: string[] = [];
    const orig = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((s: string) => (err.push(String(s)), true)) as never;
    try {
      const code = await runHierarchyCli(['service', 'install'], mkDeps(), {
        service: {
          platform: 'darwin',
          resolveMain: () => resolveControlServiceMain(startIn(), missing),
        },
      });
      expect(code).toBe(1);
    } finally {
      process.stderr.write = orig;
    }
    expect(err.join('')).toContain('pnpm --filter @ai-sdlc/control-service build');
    expect(existsSync(plist())).toBe(false);
    expect(existsSync(registry())).toBe(false);
  });
});

describe('service install registers the project (AISDLC-1623)', () => {
  const install = (cwdRoot: string | undefined): Promise<number> => {
    const deps = mkDeps();
    deps.run = ((cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      const git = cmd === 'git';
      return {
        status: git && !cwdRoot ? 128 : 0,
        stdout: git ? `${cwdRoot ?? ''}\n` : '',
        stderr: '',
      };
    }) as never;
    return runHierarchyCli(['service', 'install'], deps, {
      service: { platform: 'darwin', resolveMain: found },
    });
  };

  it('registers the root once', async () => {
    expect(await install(root)).toBe(0);
    expect(readFileSync(registry(), 'utf8')).toContain(root);
    expect(logs).toContain(`registered ${root}`);
    expect(await install(root)).toBe(0);
    expect(logs).toContain(`${root} already registered`);
  });

  it('registers nothing outside a project', async () => {
    expect(await install(undefined)).toBe(0);
    expect(existsSync(registry())).toBe(false);
    expect(logs.join('\n')).toContain('add one later');
    const bare = path.join(root, 'bare');
    mkdirSync(bare);
    expect(await install(bare)).toBe(0);
    expect(existsSync(registry())).toBe(false);
  });
});

describe('service remove and status (AC4)', () => {
  it('remove unloads the job and leaves the registry', () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    registerProject(registry(), root);
    expect(removeControlServiceJob(mkDeps())).toBe(true);
    expect(existsSync(plist())).toBe(false);
    expect(readRegistry(registry())).toEqual([root]);
    expect(calls.some((c) => c[1] === 'bootout')).toBe(true);
    expect(removeControlServiceJob(mkDeps())).toBe(false);
  });

  it('remove on macOS unloads the launchd job when a Linux unit file is there too', () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    const unit = controlServiceUnitPath({ HOME: home });
    mkdirSync(path.dirname(unit), { recursive: true });
    writeFileSync(unit, '[Unit]\n');
    calls.length = 0;
    expect(removeControlServiceJob(mkDeps(), { platform: 'darwin' })).toBe(true);
    expect(calls.some((c) => c[0] === 'launchctl' && c[1] === 'bootout')).toBe(true);
    expect(calls.some((c) => c[0] === 'systemctl')).toBe(false);
    expect(existsSync(plist())).toBe(false);
    expect(existsSync(unit)).toBe(true);
  });

  it('reports not installed, not answering and no projects', async () => {
    const st = await controlServiceStatus(mkDeps(), async () => true);
    expect(st).toEqual({ installed: false, answering: false, projects: [] });
    expect(formatControlServiceStatus(st)).toEqual([
      'job: not installed',
      'service: not answering',
      'projects: 0',
    ]);
  });

  it('reports installed but not answering when the state file is gone or the probe fails', async () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    expect((await controlServiceStatus(mkDeps(), async () => true)).answering).toBe(false);
    writeServiceState(serviceStateFilePath(controlConfigDir({ HOME: home }, home)), {
      pid: 1,
      port: 7,
      serviceVersion: '1.2.3',
      contractVersion: '1.0.0',
      startedAt: 'x',
    });
    const st = await controlServiceStatus(mkDeps(), async () => false);
    expect(st).toMatchObject({ installed: true, answering: false });
    expect(st.serviceVersion).toBeUndefined();
  });

  it('reports installed, answering, the versions and the projects with availability', async () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    registerProject(registry(), root);
    registerProject(registry(), path.join(root, 'gone'));
    writeServiceState(serviceStateFilePath(controlConfigDir({ HOME: home }, home)), {
      pid: 1,
      port: 7,
      serviceVersion: '1.2.3',
      contractVersion: '1.0.0',
      startedAt: 'x',
    });
    const st = await controlServiceStatus(mkDeps(), async (p) => p === 7);
    expect(st).toMatchObject({ installed: true, answering: true, serviceVersion: '1.2.3' });
    const lines = formatControlServiceStatus(st);
    expect(lines).toContain('versions: service 1.2.3, contract 1.0.0');
    expect(lines).toContain(`  ${path.join(root, 'gone')} (unavailable)`);
  });

  it('runs the three subcommands from the CLI and refuses an unknown one', async () => {
    const deps = mkDeps();
    const extras = {
      service: { platform: 'darwin' as const, resolveMain: found, probe: async () => false },
    };
    const run = (a: string[]) => runHierarchyCli(a, deps, extras);
    expect(await run(['service', 'status'])).toBe(0);
    expect(await run(['service', 'install'])).toBe(0);
    expect(existsSync(plist())).toBe(true);
    expect(await run(['service', 'remove'])).toBe(0);
    expect(await run(['service', 'remove'])).toBe(0);
    expect(logs).toContain('control service job was not installed');
    expect(await run(['service', 'nope'])).toBe(2);
  });

  it('probeLoopback is false for a closed port', async () => {
    expect(await probeLoopback(1, 200)).toBe(false);
  });
});

describe('registerWithService (AC5)', () => {
  it('adds the project when the job is installed, once', () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    expect(registerWithService(mkDeps())).toBe(true);
    expect(registerWithService(mkDeps())).toBe(false);
    expect(readRegistry(registry())).toEqual([root]);
  });

  it('writes nothing without the job', () => {
    expect(registerWithService(mkDeps())).toBe(false);
    expect(existsSync(registry())).toBe(false);
  });
});

describe('the registry file', () => {
  it('reads a damaged file as empty and keeps absolute unique roots only', () => {
    const file = registry();
    expect(readRegistry(file)).toEqual([]);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'not json');
    expect(readRegistry(file)).toEqual([]);
    writeFileSync(file, JSON.stringify({ projects: 'x' }));
    expect(readRegistry(file)).toEqual([]);
    writeFileSync(
      file,
      JSON.stringify({ projects: [{ root: '/a' }, { root: '/a' }, { root: 'rel' }, null] }),
    );
    expect(readRegistry(file)).toEqual(['/a']);
    expect(statSync(path.dirname(file)).isDirectory()).toBe(true);
  });

  it('writes mode 0600 and follows XDG_CONFIG_HOME when absolute', () => {
    registerProject(registry(), '/p');
    expect(statSync(registry()).mode & 0o777).toBe(0o600);
    expect(controlConfigDir({ XDG_CONFIG_HOME: '/x' }, '/h')).toBe('/x/ai-sdlc');
    expect(controlConfigDir({ XDG_CONFIG_HOME: 'rel' }, '/h')).toBe('/h/.config/ai-sdlc');
  });

  it('round-trips and removes the service state', () => {
    const file = serviceStateFilePath(path.join(root, 'cfg'));
    expect(readServiceState(file)).toBeUndefined();
    const s = { pid: 2, port: 3, serviceVersion: 'a', contractVersion: 'b', startedAt: 'c' };
    writeServiceState(file, s);
    expect(readServiceState(file)).toEqual(s);
    removeServiceState(file);
    expect(readServiceState(file)).toBeUndefined();
  });
});

describe('the watchdog liveness item (AC7)', () => {
  const ctx = (alive: boolean): WatchdogContext => ({
    boardDir: board,
    now: new Date('2026-12-13T12:00:00Z'),
    config: PR_LIFECYCLE_DEFAULTS,
    resources: () => ({ availableBytes: null, loadAvg1: 0.5, cpus: 8 }),
    isAlive: () => alive,
    env: { HOME: home },
  });

  it('reports the service when the job is installed and it does not answer', () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    expect(readComponentLiveness(ctx(true)).map((i) => i.id)).toEqual(['control-service']);
    writeServiceState(serviceStateFilePath(controlConfigDir({ HOME: home }, home)), {
      pid: 9,
      port: 1,
      serviceVersion: 'a',
      contractVersion: 'b',
      startedAt: '2026-12-13T10:00:00Z',
    });
    expect(readComponentLiveness(ctx(true))).toEqual([]);
    const dead = readComponentLiveness(ctx(false));
    expect(dead).toMatchObject([{ id: 'control-service', since: '2026-12-13T10:00:00Z' }]);
  });

  const writeState = (lastSeenAt?: string) =>
    writeServiceState(serviceStateFilePath(controlConfigDir({ HOME: home }, home)), {
      pid: 9,
      port: 1,
      serviceVersion: 'a',
      contractVersion: 'b',
      startedAt: '2026-12-13T10:00:00Z',
      ...(lastSeenAt === undefined ? {} : { lastSeenAt }),
    });

  it('reports a live pid not seen for more than 120 seconds as not responding', () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    writeState('2026-12-13T11:58:00Z');
    expect(readComponentLiveness(ctx(true))).toEqual([]);
    writeState('2026-12-13T11:57:59Z');
    expect(readComponentLiveness(ctx(true))).toEqual([
      {
        id: 'control-service',
        since: '2026-12-13T11:57:59Z',
        detail: 'the control service is not responding (last seen 2026-12-13T11:57:59Z)',
      },
    ]);
  });

  it('judges a state without lastSeenAt on the pid alone', () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    writeState();
    expect(readComponentLiveness(ctx(true))).toEqual([]);
    expect(readComponentLiveness(ctx(false))).toHaveLength(1);
  });

  it('stops reporting once a lastSeenAt left old by sleep is refreshed', () => {
    installControlServiceJob(mkDeps(), { platform: 'darwin', resolveMain: found });
    writeState('2026-12-13T04:00:00Z');
    expect(readComponentLiveness(ctx(true))).toHaveLength(1);
    writeState('2026-12-13T12:00:00Z');
    expect(readComponentLiveness(ctx(true))).toEqual([]);
  });

  it('reports nothing when the job is not installed', () => {
    expect(readComponentLiveness(ctx(false))).toEqual([]);
  });
});

describe('the running version (AISDLC-1768)', () => {
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      env: stripGitRedirects(process.env),
    }).trim();

  const commit = (file: string): string => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), `${Math.random()}`);
    git('add', '--', file);
    git('-c', 'user.name=t', '-c', 'user.email=t@t.t', 'commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };

  const running = (commitSha: string): void =>
    writeServiceState(serviceStateFilePath(controlConfigDir({ HOME: home }, home)), {
      pid: 1,
      port: 7,
      serviceVersion: '1.2.3',
      contractVersion: '1.0.0',
      startedAt: 'x',
      commit: commitSha,
      builtAt: 'y',
      checkout: root,
    });

  const watchdog = (now: Date): WatchdogContext => ({
    boardDir: board,
    now,
    config: PR_LIFECYCLE_DEFAULTS,
    resources: () => ({ load1: 0, cores: 1, freeMemMb: 1 }) as never,
    isAlive: () => true,
    env: { HOME: home },
  });

  it('prints the running commit, the commit of main and a failed build', async () => {
    git('init', '-q', '-b', 'main');
    const old = commit('control-service/a.ts');
    const main = commit('pipeline-cli/b.ts');
    running(old);
    const configDir = controlConfigDir({ HOME: home }, home);
    writeJson(updatePaths(configDir).state, {
      root,
      built: {},
      lastBuild: { status: 'failed', commit: main, at: 'z', error: 'TS1005' },
    });
    setAutoUpdate(configDir, false);
    const lines = formatControlServiceStatus(
      await controlServiceStatus(mkDeps(), async () => true),
    );
    expect(lines).toContain(
      `commit: running ${old.slice(0, 9)}, main ${main.slice(0, 9)} (behind)`,
    );
    expect(lines).toContain(`build: failed at ${main.slice(0, 9)}`);
    expect(lines).toContain('TS1005');
    expect(lines).toContain('automatic rebuild: off');
  });

  it('the watchdog reports a version that stays behind, not one just overtaken', () => {
    git('init', '-q', '-b', 'main');
    const old = commit('control-service/a.ts');
    commit('control-service/b.ts');
    running(old);
    const ids = (now: Date): string[] => readComponentLiveness(watchdog(now)).map((i) => i.id);
    expect(ids(new Date())).not.toContain('control-service-version');
    expect(ids(new Date(Date.now() + 3_600_000))).toContain('control-service-version');
  });
});
