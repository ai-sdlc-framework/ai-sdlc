/** AISDLC-1995: `up` updates the plugin before it starts sessions. */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runHierarchyCli } from '../cli/hierarchy.js';
import {
  findPluginInstall,
  installedCli,
  isNewerVersion,
  marketplaceVersion,
  updatePluginBeforeUp,
} from './plugin-update.js';
import { parseAutoUpdate, readAutoUpdateSetting } from './pr-lifecycle-config.js';
import type { CommandResult, HierarchyDeps } from './types.js';
import { hierarchyUp } from './up.js';
import { webhookRestart } from './webhook.js';

const ID = 'ai-sdlc@mkt';
const NOW = new Date('2026-12-31T12:00:00.000Z');

let tmp: string;
let root: string;
let claude: string;
let market: string;
let board: string;
let logs: string[];
let calls: string[];
let webhookSpawns: string[][];
/** What the fake commands do. */
let refreshStatus: number;
let updateStatus: number;
/** Install paths whose CLI crashes. */
let broken: Set<string>;

const ok = (stdout = ''): CommandResult => ({ status: 0, stdout, stderr: '' });
const fail = (stderr: string): CommandResult => ({ status: 1, stdout: '', stderr });

const json = (file: string, doc: unknown): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(doc));
};

const cache = (version: string): string => path.join(claude, 'plugins', 'cache', version);

function installFiles(version: string): string {
  const cli = installedCli(cache(version));
  mkdirSync(path.dirname(cli), { recursive: true });
  writeFileSync(cli, '');
  json(path.join(cache(version), 'scripts', 'install-runtime-deps.sh'), '');
  return cache(version);
}

const record = (scope: string, version: string, projectPath?: string) => ({
  scope,
  version,
  installPath: installFiles(version),
  ...(projectPath ? { projectPath } : {}),
});

const registry = (): string => path.join(claude, 'plugins', 'installed_plugins.json');
const installs = (): Array<Record<string, string>> =>
  JSON.parse(readFileSync(registry(), 'utf8')).plugins[ID];
const setInstalls = (...list: unknown[]): void =>
  json(registry(), { version: 2, plugins: { [ID]: list } });

function offer(version: string): void {
  json(path.join(market, '.claude-plugin', 'marketplace.json'), {
    name: 'mkt',
    plugins: [{ name: 'ai-sdlc', source: './plugin', version: '0.0.1' }],
  });
  json(path.join(market, 'plugin', 'plugin.json'), { name: 'ai-sdlc', version });
}

function setting(yaml: string): void {
  mkdirSync(path.join(root, '.ai-sdlc'), { recursive: true });
  writeFileSync(path.join(root, '.ai-sdlc', 'pr-lifecycle.yaml'), yaml);
}
const OPT_OUT = 'spec:\n  hierarchy:\n    autoUpdate: false\n';

function run(file: string, args: readonly string[]): CommandResult {
  if (file === 'claude' && args[1] === 'marketplace') {
    calls.push('refresh');
    return refreshStatus === 0 ? ok() : fail('no network');
  }
  if (file === 'claude' && args[1] === 'update') {
    const scope = args[args.indexOf('--scope') + 1]!;
    calls.push(`update ${args[2]} ${scope}`);
    if (updateStatus !== 0) return fail('needs -y');
    installFiles('0.60.0');
    setInstalls(
      ...installs().map((e) =>
        e.scope === scope && (scope === 'user' || e.projectPath === root)
          ? { ...e, version: '0.60.0', installPath: cache('0.60.0') }
          : e,
      ),
    );
    return ok();
  }
  if (file === 'bash') return ok();
  // A released CLI (0.58.0, 0.60.0) exits 2 on `--version` and 0 on `--help`.
  if (args.includes('--version')) return { status: 2, stdout: '', stderr: 'unknown subcommand' };
  if (args.includes('--help')) {
    calls.push(`prove ${path.basename(args[0]!.split('/node_modules/')[0]!)}`);
    return broken.has(args[0]!.split('/node_modules/')[0]!) ? fail('crash') : ok('x\n');
  }
  if (file === 'tmux') {
    if (args[0] === 'new-session') calls.push('session');
    return args[0] === 'has-session' || args[0] === 'list-windows' ? fail('') : ok();
  }
  if (file === 'launchctl') calls.push('launchctl');
  return ok();
}

let deps: HierarchyDeps;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'plugin-update-'));
  root = path.join(tmp, 'repo');
  claude = path.join(tmp, 'home', '.claude');
  market = path.join(tmp, 'market');
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(root, { recursive: true });
  logs = [];
  calls = [];
  webhookSpawns = [];
  refreshStatus = 0;
  updateStatus = 0;
  broken = new Set();
  json(path.join(claude, 'settings.json'), { crossSessionInbound: 'accept' });
  json(path.join(claude, 'plugins', 'known_marketplaces.json'), {
    mkt: { installLocation: market },
  });
  offer('0.60.0');
  setInstalls(record('user', '0.58.0'));
  deps = {
    run: (f, a) => run(f, a),
    boardDir: board,
    cwd: root,
    resolveRoot: (c) => c,
    loadPolicy: () => ({ forcePushMode: 'lease', operational: [] }),
    registryDir: path.join(claude, 'sessions'),
    settingsFiles: [path.join(claude, 'settings.json')],
    userSettingsFile: path.join(claude, 'settings.json'),
    resources: () => ({ availableBytes: 16 * 1024 ** 3, loadAvg1: 0.1, cpus: 8 }),
    env: {},
    now: () => NOW,
    sleep: async () => {},
    log: (l) => logs.push(l),
    attach: () => 0,
    claudeBin: 'claude',
    binPath: path.join(tmp, 'old', 'cli-hierarchy.mjs'),
    pollAttempts: 1,
    pollIntervalMs: 1,
    isAlive: () => false,
    isPortFree: () => true,
    spawnScheduler: () => 4242,
    spawnWebhook: (_f, a) => void webhookSpawns.push([...a]),
    resourceGate: false,
  };
});

afterEach(() => removeFixtureDir(tmp));

const up = (overrides: Partial<HierarchyDeps> = {}) =>
  hierarchyUp(
    {
      executors: 0,
      plannerModel: 'fable',
      dispatchModel: 'sonnet',
      executorModel: 'sonnet',
      noPlanner: false,
      attach: false,
    },
    { ...deps, ...overrides },
  );

const warnings = (): string[] => logs.filter((l) => l.startsWith('warning: plugin'));
const updates = (): string[] => calls.filter((c) => c.startsWith('update'));

describe('opt-out and a bad setting (AC1)', () => {
  it('autoUpdate: false runs no update and prints one line about the newer version', async () => {
    setting(OPT_OUT);
    await up();
    expect(updates()).toEqual([]);
    expect(logs.filter((l) => l.includes('is available'))).toEqual([
      'plugin 0.58.0 is installed and 0.60.0 is available; auto-update is off (hierarchy.autoUpdate: false)',
    ]);
  });

  it('autoUpdate: false with nothing newer prints nothing', () => {
    setting(OPT_OUT);
    offer('0.58.0');
    updatePluginBeforeUp(deps);
    expect(logs).toEqual([]);
  });

  it('autoUpdate: false still names the newer version from the local copy without a network', () => {
    setting(OPT_OUT);
    refreshStatus = 1;
    updatePluginBeforeUp(deps);
    expect(logs).toHaveLength(2);
    expect(logs[1]).toContain('0.60.0 is available');
  });

  it.each([
    ['spec: [unclosed', 'cannot be parsed'],
    ['spec:\n  hierarchy:\n    autoUpdate: no\n', 'is not true or false'],
    ['spec:\n  hierarchy: autoUpdate:false\n', 'is not a mapping'],
  ])('%j runs no update and prints one warning', async (yaml, reason) => {
    setting(yaml);
    await up();
    expect(updates()).toEqual([]);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain(reason);
  });

  it('a file that is there but cannot be read is a problem, not an absent one', () => {
    mkdirSync(path.join(root, '.ai-sdlc', 'pr-lifecycle.yaml'), { recursive: true });
    expect(readAutoUpdateSetting(root)).toEqual({
      problem: '.ai-sdlc/pr-lifecycle.yaml cannot be read',
    });
  });

  it('reads the committed file of the base ref, not the working tree', () => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: root,
        stdio: 'ignore',
      });
    git('init', '-q');
    git('commit', '-q', '--allow-empty', '-m', 'a');
    setting(OPT_OUT);
    expect(readAutoUpdateSetting(root, 'HEAD')).toEqual({ enabled: true });
    git('add', '.ai-sdlc/pr-lifecycle.yaml');
    git('commit', '-q', '-m', 'b');
    setting('spec: {}\n');
    expect(readAutoUpdateSetting(root, 'HEAD')).toEqual({ enabled: false });
  });

  it('absent keys are on and a boolean is honoured', () => {
    for (const text of [null, '', '# a comment\n', 'spec: {}\n', 'spec:\n  hierarchy:\n']) {
      expect(parseAutoUpdate(text)).toEqual({ enabled: true });
    }
    expect(parseAutoUpdate('spec:\n  hierarchy:\n    autoUpdate: true\n')).toEqual({
      enabled: true,
    });
  });
});

describe('update before start (AC2, AC3)', () => {
  it('refreshes, updates and proves before the first session starts', async () => {
    await up();
    expect(calls.slice(0, 4)).toEqual(['refresh', `update ${ID} user`, 'prove 0.60.0', 'session']);
    expect(logs).toContain(
      'plugin updated 0.58.0 -> 0.60.0 (turn updates off with hierarchy.autoUpdate: false in .ai-sdlc/pr-lifecycle.yaml)',
    );
    expect(warnings()).toEqual([]);
  });

  it('updates a project install over the user install and leaves other projects alone', async () => {
    const other = record('project', '0.57.0', path.join(tmp, 'other'));
    setInstalls(record('user', '0.60.0'), other, record('project', '0.58.0', root));
    await up();
    expect(updates()).toEqual([`update ${ID} project`]);
    expect(installs()[1]).toEqual(other);
  });

  it('chooses local over project over user, and none for another project', () => {
    setInstalls(record('user', '1.0.0'), record('project', '2.0.0', root));
    expect(findPluginInstall(deps)?.scope).toBe('project');
    setInstalls(record('project', '2.0.0', root), record('local', '3.0.0', root));
    expect(findPluginInstall(deps)?.scope).toBe('local');
    setInstalls(record('project', '2.0.0', path.join(tmp, 'other')));
    expect(findPluginInstall(deps)).toBeUndefined();
    expect(updatePluginBeforeUp(deps)).toEqual({});
    expect(calls).toEqual([]);
  });

  it('prefers the marketplace the settings enable', () => {
    json(registry(), {
      plugins: {
        'ai-sdlc@a': [record('user', '1.0.0')],
        'ai-sdlc@b': [record('user', '2.0.0')],
      },
    });
    json(path.join(claude, 'settings.json'), { enabledPlugins: { 'ai-sdlc@b': true } });
    expect(findPluginInstall(deps)?.id).toBe('ai-sdlc@b');
  });

  it('refreshes a marketplace at most once an hour', () => {
    offer('0.58.0');
    updatePluginBeforeUp(deps);
    updatePluginBeforeUp(deps);
    expect(calls).toEqual(['refresh']);
    updatePluginBeforeUp({ ...deps, now: () => new Date(NOW.getTime() + 3_600_000) });
    expect(calls).toEqual(['refresh', 'refresh']);
  });

  it('reads the entry version when the plugin folder has no manifest', () => {
    json(path.join(market, '.claude-plugin', 'marketplace.json'), {
      plugins: [{ name: 'ai-sdlc', source: { source: 'github' }, version: '9.9.9' }],
    });
    expect(marketplaceVersion(deps, 'mkt')).toBe('9.9.9');
    expect(isNewerVersion('0.10.0', '0.9.0')).toBe(true);
    expect(isNewerVersion('0.9.0', '0.9.0')).toBe(false);
    expect(isNewerVersion('x', '0.9.0')).toBe(false);
  });
});

describe('a failed update or proof (AC4)', () => {
  it('a failed update gives one warning and starts with the proven old version', async () => {
    updateStatus = 1;
    await up();
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain('needs -y');
    expect(calls).toContain('prove 0.58.0');
    expect(calls.indexOf('prove 0.58.0')).toBeLessThan(calls.indexOf('session'));
  });

  it('a released previous CLI, which rejects --version, still starts the sessions', async () => {
    updateStatus = 1;
    const cli = installedCli(cache('0.58.0'));
    expect(run(process.execPath, [cli, '--version']).status).toBe(2);
    await up();
    expect(calls).toContain('session');
    expect(warnings()[0]).toContain('starting with 0.58.0');
  });

  it('a new version that fails its proof is rolled back to the old record', async () => {
    broken.add(cache('0.60.0'));
    await up();
    expect(installs()[0]).toMatchObject({ version: '0.58.0', installPath: cache('0.58.0') });
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain('0.60.0 failed its check');
    expect(calls).toContain('session');
  });

  it('starts nothing and names the command when no version passes', async () => {
    broken.add(cache('0.60.0'));
    broken.add(cache('0.58.0'));
    await expect(up()).rejects.toThrow(`claude plugin update ${ID} --scope user`);
    expect(calls).not.toContain('session');
  });

  it('an update that changes nothing is a failure', () => {
    offer('0.61.0');
    setInstalls(record('user', '0.60.0'));
    updatePluginBeforeUp(deps);
    expect(warnings()[0]).toContain('left the install at 0.60.0');
  });
});

describe('no network or no marketplace (AC5)', () => {
  it('a failed refresh with nothing newer warns once and starts', async () => {
    refreshStatus = 1;
    offer('0.58.0');
    await up();
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain('no network');
    expect(calls).toContain('session');
  });

  it('an unreadable marketplace warns once and starts', async () => {
    writeFileSync(path.join(market, '.claude-plugin', 'marketplace.json'), '{');
    await up();
    expect(updates()).toEqual([]);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain('cannot be read');
    expect(calls).toContain('session');
  });
});

describe('the jobs and the receiver use the new CLI (AC6)', () => {
  const env = () => ({
    HOME: path.join(tmp, 'home'),
    AI_SDLC_WEBHOOK_SECRET: 's',
  });
  const plists = (): string => {
    const dir = path.join(tmp, 'home', 'Library', 'LaunchAgents');
    return existsSync(dir)
      ? execFileSync('grep', ['-r', 'cli-hierarchy', dir], { encoding: 'utf8' })
      : '';
  };

  it('after an update the watchdog job and the receiver run the new version', async () => {
    await up({ env: env(), realHome: path.join(tmp, 'home') });
    const cli = installedCli(cache('0.60.0'));
    expect(plists() + logs.join('\n')).toContain(cli);
    expect(webhookSpawns[0]?.[0]).toBe(cli);
  });

  it('a repository with its own pipeline-cli keeps its own CLI', async () => {
    mkdirSync(path.join(root, 'pipeline-cli', 'src'), { recursive: true });
    await up({ env: env(), realHome: path.join(tmp, 'home') });
    expect(updates()).toHaveLength(1);
    expect(webhookSpawns[0]?.[0]).toBe(deps.binPath);
  });

  it('a receiver already running is stopped and started again', () => {
    mkdirSync(board, { recursive: true });
    writeFileSync(path.join(board, 'webhook.json'), JSON.stringify({ pid: 777, port: 8765 }));
    let alive = true;
    const killed: number[] = [];
    webhookRestart({
      ...deps,
      env: env(),
      isAlive: () => alive,
      killProcess: (pid) => {
        killed.push(pid);
        alive = false;
      },
      probeWebhookIdentity: () => ({ repo: null, boardDir: board }),
    });
    expect(killed).toContain(777);
    expect(webhookSpawns).toHaveLength(1);
  });
});

describe('the proof command', () => {
  it('is one the CLI accepts', async () => {
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (() => true) as typeof process.stdout.write;
    try {
      expect(await runHierarchyCli(['--help'])).toBe(0);
    } finally {
      process.stdout.write = write;
    }
  });
});
