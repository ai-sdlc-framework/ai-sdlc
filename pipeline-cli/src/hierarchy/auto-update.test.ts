/** AISDLC-1996: a running hierarchy updates to a new plugin release between tasks. */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  AUTO_UPDATE_BY,
  AUTO_UPDATE_CHECK_MS,
  AUTO_UPDATE_LOG_FILE,
  checkDispatchModule,
  defaultAutoUpdateOps,
  formatAutoUpdateStatus,
  readAutoUpdateState,
  runAutoUpdate,
  startAutoUpdate,
  type AutoUpdateOps,
  type AutoUpdateStep,
} from './auto-update.js';
import { readHold, writeHold } from './hold.js';
import { findPluginInstall, installedCli } from './plugin-update.js';
import { readRosterChecked, writeRoster } from './roster.js';
import type { CommandResult, HierarchyDeps, RosterEntry } from './types.js';

const ID = 'ai-sdlc@mkt';
const START = Date.parse('2026-12-31T12:00:00.000Z');
const HOUR = 3_600_000;

let tmp: string;
let root: string;
let claude: string;
let market: string;
let board: string;
let clock: number;
let events: string[];
let spawned: string[][];
let broken: boolean;
let deps: HierarchyDeps;
let ops: AutoUpdateOps;
/** What runs at each sleep of the update. */
let onSleep: () => void;
/** What the fake restarts do. */
let sessionFailures: { name: string; error: string }[];
let plannerError: string | undefined;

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
  return cache(version);
}

const setInstall = (version: string, lastUpdated: number): void =>
  json(path.join(claude, 'plugins', 'installed_plugins.json'), {
    plugins: {
      [ID]: [
        {
          scope: 'user',
          version,
          installPath: installFiles(version),
          lastUpdated: new Date(lastUpdated).toISOString(),
        },
      ],
    },
  });

const offer = (version: string): void => {
  json(path.join(market, '.claude-plugin', 'marketplace.json'), {
    plugins: [{ name: 'ai-sdlc', version }],
  });
};

const setting = (yaml: string): void => {
  mkdirSync(path.join(root, '.ai-sdlc'), { recursive: true });
  writeFileSync(path.join(root, '.ai-sdlc', 'pr-lifecycle.yaml'), yaml);
};

const entry = (role: RosterEntry['role'], startedAt: number = START - HOUR): RosterEntry => ({
  role,
  project: 'p',
  name: `p-${role}`,
  tmuxSession: `p-${role}`,
  tmuxWindow: `p-${role}`,
  paneId: '%1',
  pid: 1,
  model: 'opus',
  permissionMode: 'bypassPermissions',
  startedAt: new Date(startedAt).toISOString(),
  status: 'running',
});

const roster = (...sessions: RosterEntry[]): void => {
  writeRoster(board, { schemaVersion: 'v1', sessions });
};

const inflight = path.join('inflight', 'AISDLC-1.dispatch.json');
const claim = (): void => json(path.join(board, inflight), {});
const finish = (): void => rmSync(path.join(board, inflight), { force: true });

const notices = (): { text: string; needsAction?: boolean }[] => {
  const dir = path.join(board, 'message-requests');
  return existsSync(dir)
    ? readdirSync(dir).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')))
    : [];
};

const count = (name: string): number => events.filter((e) => e === name).length;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'auto-update-'));
  root = path.join(tmp, 'repo');
  claude = path.join(tmp, 'home', '.claude');
  market = path.join(tmp, 'market');
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
  clock = START;
  events = [];
  spawned = [];
  broken = false;
  sessionFailures = [];
  plannerError = undefined;
  onSleep = () => {};
  json(path.join(claude, 'plugins', 'known_marketplaces.json'), {
    mkt: { installLocation: market },
  });
  offer('0.60.0');
  setInstall('0.58.0', START - 2 * HOUR);
  roster(entry('planner'), entry('operator-dispatch'));
  const fake: Partial<HierarchyDeps> = {
    cwd: root,
    boardDir: board,
    userSettingsFile: path.join(claude, 'settings.json'),
    settingsFiles: [path.join(claude, 'settings.json')],
    claudeBin: 'claude',
    env: { HOME: path.join(tmp, 'home') },
    realHome: path.join(tmp, 'home'),
    now: () => new Date(clock),
    sleep: async (ms) => {
      clock += ms;
      onSleep();
    },
    log: () => {},
    isAlive: (pid) => pid === process.pid,
    run: (file, args) => {
      if (file === 'claude' && args[1] === 'marketplace') {
        events.push('refresh');
        return ok();
      }
      if (file === 'claude' && args[1] === 'update') {
        events.push('install');
        setInstall('0.60.0', clock);
        return ok();
      }
      if (args.includes('--help')) {
        events.push('prove');
        return broken && args[0]!.includes('0.60.0') ? fail('crash') : ok('x');
      }
      if (file === 'tmux' && args[0] === 'list-windows') return ok();
      return ok();
    },
  };
  deps = { ...(fake as HierarchyDeps), run: withWindows(fake.run!) };
  ops = {
    restartSessions: async (d) => {
      events.push(`sessions ${path.basename(path.resolve(d.binPath!, '../../../../..'))}`);
      if (readHold(board)) events.push(`held by ${readHold(board)!.by}`);
      return sessionFailures;
    },
    reloadWatchdog: () => {
      events.push('watchdog');
    },
    restartPlanner: async () => {
      if (plannerError) throw new Error(plannerError);
      events.push('planner');
    },
    checkModule: async () => {
      events.push('check');
      return undefined;
    },
    onStep: (s) => events.push(`step ${s}`),
  };
});

/** tmux answers that make every roster window live. */
function withWindows(run: HierarchyDeps['run']): HierarchyDeps['run'] {
  return (file, args, options) => {
    if (file === 'tmux' && args[0] === 'list-windows') {
      const target = String(args[args.indexOf('-t') + 1])
        .replace(/^=/, '')
        .replace(/:$/, '');
      return ok(`${target}\n`);
    }
    return run(file, args, options);
  };
}

afterEach(() => removeFixtureDir(tmp));

describe('runAutoUpdate', () => {
  it('installs, holds, restarts and releases in order with nothing in flight', async () => {
    await runAutoUpdate(deps, ops);
    expect(events).toEqual([
      'refresh',
      'step install',
      'install',
      'prove',
      'step hold',
      'step wait',
      'step restart',
      'sessions 0.60.0',
      `held by ${AUTO_UPDATE_BY}`,
      'watchdog',
      'planner',
      'step check',
      'check',
      'step release',
    ]);
    expect(readHold(board)).toBeNull();
    const log = readFileSync(path.join(board, 'hold-events.jsonl'), 'utf8');
    expect(log).toContain('from 0.58.0 to 0.60.0');
    expect(notices()).toEqual([expect.objectContaining({ needsAction: false })]);
    expect(formatAutoUpdateStatus(board)).toContain('from 0.58.0 to 0.60.0 and restarted');
    expect(readFileSync(path.join(board, AUTO_UPDATE_LOG_FILE), 'utf8')).toContain('0.60.0');
  });

  it('holds while a task runs and restarts only after it ended', async () => {
    claim();
    let polls = 0;
    onSleep = () => {
      expect(readHold(board)?.by).toBe(AUTO_UPDATE_BY);
      expect(events.some((e) => e.startsWith('sessions'))).toBe(false);
      if (++polls === 3) finish();
    };
    await runAutoUpdate(deps, ops);
    expect(polls).toBe(3);
    expect(count('sessions 0.60.0')).toBe(1);
    expect(readHold(board)).toBeNull();
  });

  it.each(['operator', 'planner', 'pipeline-canary'])('leaves a hold of %s', async (by) => {
    const hold = { reason: 'mine', since: new Date(START).toISOString(), by };
    writeHold(board, hold);
    await runAutoUpdate(deps, ops);
    expect(count('sessions 0.60.0')).toBe(1);
    expect(readHold(board)).toEqual(hold);
  });

  it('replaces a budget hold', async () => {
    writeHold(board, { reason: 'budget: ahead', since: '', by: 'pacer' });
    await runAutoUpdate(deps, ops);
    expect(events).toContain(`held by ${AUTO_UPDATE_BY}`);
    expect(readHold(board)).toBeNull();
  });

  it('stops when its hold is lifted by someone else', async () => {
    claim();
    onSleep = () => rmSync(path.join(board, '.hold'), { force: true });
    await runAutoUpdate(deps, ops);
    expect(events.some((e) => e.startsWith('sessions'))).toBe(false);
    expect(readAutoUpdateState(board).blocked?.version).toBe('0.60.0');
    expect(readHold(board)).toBeNull();
  });

  it('stops no session and sets no hold when the new version fails its proof', async () => {
    broken = true;
    await runAutoUpdate(deps, ops);
    expect(events.some((e) => e.startsWith('sessions') || e === 'step hold')).toBe(false);
    expect(existsSync(path.join(board, 'hold-events.jsonl'))).toBe(false);
    expect(findPluginInstall(deps)?.version).toBe('0.58.0');
    expect(notices()).toHaveLength(1);
  });

  const STEPS: AutoUpdateStep[] = ['install', 'hold', 'wait', 'restart', 'check', 'release'];
  it.each(STEPS)('finishes a run cut off after step %s and leaves no hold', async (cut) => {
    let snapshot: { state: string; hold: string | undefined } | undefined;
    const read = (name: string): string | undefined => {
      const file = path.join(board, name);
      return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    };
    await runAutoUpdate(deps, {
      ...ops,
      onStep: (s) => {
        if (s === cut) snapshot = { state: read('auto-update.json')!, hold: read('.hold') };
      },
    });
    // The board as the dead process left it; a hold written after the step counts too.
    writeFileSync(path.join(board, 'auto-update.json'), snapshot!.state);
    const hold =
      snapshot!.hold ??
      (cut === 'hold' ? JSON.stringify({ reason: 'r', since: '', by: AUTO_UPDATE_BY }) : undefined);
    if (hold) writeFileSync(path.join(board, '.hold'), hold);
    // The update itself already ran up to the step: the install is the new one.
    events = [];
    await runAutoUpdate(deps, ops);
    expect(readHold(board)).toBeNull();
    expect(readAutoUpdateState(board).step).toBeUndefined();
    expect(count('sessions 0.60.0')).toBe(cut === 'release' ? 0 : 1);
  });

  it('takes back a version that a cut-off install never proved', async () => {
    const previous = findPluginInstall(deps);
    setInstall('0.60.0', START);
    broken = true;
    json(path.join(board, 'auto-update.json'), {
      step: 'install',
      from: '0.58.0',
      to: '0.60.0',
      previous,
    });
    await runAutoUpdate(deps, ops);
    expect(findPluginInstall(deps)?.version).toBe('0.58.0');
    expect(events.some((e) => e.startsWith('sessions'))).toBe(false);
  });

  it('releases the hold after 3 hours and sets no second one within 24 hours', async () => {
    claim();
    await runAutoUpdate(deps, ops);
    expect(clock - START).toBeGreaterThanOrEqual(3 * HOUR);
    expect(readHold(board)).toBeNull();
    const holds = (): number =>
      readFileSync(path.join(board, 'hold-events.jsonl'), 'utf8').split('"event":"hold"').length -
      1;
    expect(holds()).toBe(1);

    // Still in flight: nothing happens.
    events = [];
    clock += HOUR;
    await runAutoUpdate(deps, ops);
    expect(events.filter((e) => e !== 'refresh')).toEqual([]);

    // Nothing in flight: the restart runs, with no hold.
    finish();
    await runAutoUpdate(deps, ops);
    expect(count('sessions 0.60.0')).toBe(1);
    expect(holds()).toBe(1);
  });

  it('restarts a session older than the install with no newer release', async () => {
    setInstall('0.60.0', START - HOUR / 2);
    await runAutoUpdate(deps, ops);
    expect(events).not.toContain('install');
    expect(count('sessions 0.60.0')).toBe(1);
  });

  it('does nothing when every session is as new as the install', async () => {
    setInstall('0.60.0', START - 2 * HOUR);
    await runAutoUpdate(deps, ops);
    expect(events).toEqual(['refresh']);
  });

  it('releases the hold for a refused planner and tries it again', async () => {
    plannerError = "refusing to restart 'p-planner': it is busy";
    await runAutoUpdate(deps, ops);
    expect(readHold(board)).toBeNull();
    expect(formatAutoUpdateStatus(board)).toContain('the planner keeps running');

    // The others are new now; only the planner is old.
    roster(entry('planner'), entry('operator-dispatch', clock + 1000));
    events = [];
    await runAutoUpdate(deps, ops);
    plannerError = undefined;
    await runAutoUpdate(deps, ops);
    expect(events.filter((e) => e !== 'refresh')).toEqual(['planner']);
    expect(readHold(board)).toBeNull();
  });

  it.each([
    ['sessions', () => (sessionFailures = [{ name: 'p-operator-dispatch', error: 'boom' }])],
    ['planner', () => (plannerError = 'spawn failed')],
    [
      'watchdog',
      () =>
        (ops.reloadWatchdog = () => {
          throw new Error('launchctl');
        }),
    ],
    ['module', () => (ops.checkModule = async () => 'not loaded')],
  ])('gives one notice for a failed %s and waits 24 hours', async (_name, arrange) => {
    arrange();
    await runAutoUpdate(deps, ops);
    expect(readHold(board)).toBeNull();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]!.needsAction).toBeUndefined();

    events = [];
    clock += HOUR;
    await runAutoUpdate(deps, ops);
    expect(events.filter((e) => e !== 'refresh')).toEqual([]);
    expect(notices()).toHaveLength(1);
  });

  it('keeps a notice until a planner can take it', async () => {
    roster(entry('operator-dispatch'));
    await runAutoUpdate(deps, ops);
    expect(readAutoUpdateState(board).notice).toBeDefined();
    roster(entry('planner', clock + 1000), entry('operator-dispatch', clock + 1000));
    await runAutoUpdate(deps, ops);
    expect(notices()).toHaveLength(1);
    expect(readAutoUpdateState(board).notice).toBeUndefined();
  });

  it.each([
    'spec:\n  hierarchy:\n    autoUpdate: false\n',
    'spec:\n  hierarchy:\n    autoUpdate: maybe\n',
    'spec: [\n',
  ])('checks and changes nothing with %j', async (yaml) => {
    setting(yaml);
    await runAutoUpdate(deps, ops);
    expect(events).toEqual([]);
    expect(findPluginInstall(deps)?.version).toBe('0.58.0');
  });

  it('ends the hold of a cut-off run when the update was turned off since', async () => {
    setting('spec:\n  hierarchy:\n    autoUpdate: false\n');
    writeHold(board, { reason: 'r', since: '', by: AUTO_UPDATE_BY });
    json(path.join(board, 'auto-update.json'), { step: 'wait' });
    await runAutoUpdate(deps, ops);
    expect(readHold(board)).toBeNull();
    expect(readAutoUpdateState(board).step).toBeUndefined();
  });

  it('does not run while another run holds the lock of the install', async () => {
    let second: Promise<void> | undefined;
    claim();
    onSleep = () => {
      second ??= runAutoUpdate({ ...deps, boardDir: path.join(tmp, 'other') }, ops);
      finish();
    };
    await runAutoUpdate(deps, ops);
    await second;
    expect(count('install')).toBe(1);
    expect(count('sessions 0.60.0')).toBe(1);
  });

  it('runs the scheduler, the receiver and the watchdog job from the new version', async () => {
    const launched: string[] = [];
    roster(entry('planner'));
    plannerError = "refusing to restart 'p-planner': busy";
    const real = defaultAutoUpdateOps('darwin');
    const run = deps.run;
    await runAutoUpdate(
      {
        ...deps,
        binPath: installedCli(cache('0.58.0')),
        env: { ...deps.env, AI_SDLC_WEBHOOK_SECRET: 's'.repeat(32) },
        run: (file, args, options) => {
          if (file === 'launchctl' && args[0] === 'print') return fail('not loaded');
          return run(file, args, options);
        },
        isPortFree: () => true,
        spawnScheduler: (_file, args) => {
          launched.push(`scheduler ${args[0]}`);
          return process.pid;
        },
        spawnWebhook: (_file, args) => {
          launched.push(`webhook ${args[0]}`);
        },
      },
      { ...real, restartPlanner: ops.restartPlanner, checkModule: ops.checkModule },
    );
    const bin = path.dirname(installedCli(cache('0.60.0')));
    expect(launched).toEqual([
      `scheduler ${path.join(bin, 'cli-dispatch.mjs')}`,
      `webhook ${path.join(bin, 'cli-hierarchy.mjs')}`,
    ]);
    const agents = path.join(tmp, 'home', 'Library', 'LaunchAgents');
    expect(readFileSync(path.join(agents, readdirSync(agents)[0]!), 'utf8')).toContain(
      path.join(bin, 'cli-hierarchy.mjs'),
    );
    expect(readRosterChecked(board).roster.sessions).toHaveLength(1);
  });
});

describe('checkDispatchModule', () => {
  const health = (at: number, build = 3): void =>
    json(path.join(board, 'handoff', 'module-p-operator-dispatch.json'), {
      state: 'loaded',
      build,
      at: new Date(at).toISOString(),
    });

  beforeEach(() => {
    mkdirSync(path.join(cache('0.58.0'), 'hooks', 'hierarchy'), { recursive: true });
    writeFileSync(
      path.join(cache('0.58.0'), 'hooks', 'hierarchy', 'executor.ts'),
      'export const HOOKS_MODULE_BUILD = 3;\n',
    );
  });

  it('accepts a heartbeat of the installed build written after the restart', async () => {
    health(START + 1000);
    const install = findPluginInstall(deps)!;
    expect(await checkDispatchModule(deps, install, new Date(START))).toBeUndefined();
  });

  it('refuses the heartbeat of the old session, another build and another version', async () => {
    const install = findPluginInstall(deps)!;
    health(START - 1000);
    expect(await checkDispatchModule(deps, install, new Date(START))).toContain('did not report');
    health(clock + HOUR, 2);
    expect(await checkDispatchModule(deps, install, new Date(START))).toContain('did not report');
    expect(
      await checkDispatchModule(deps, { ...install, version: '9.0.0' }, new Date(START)),
    ).toContain('the install is at 0.58.0');
  });
});

describe('startAutoUpdate', () => {
  const spawn = (args: string[]): number => {
    spawned.push(args);
    return 4242;
  };

  it('starts one detached run per interval, and at once for a cut-off one', () => {
    expect(startAutoUpdate(deps, spawn)).toBe(true);
    expect(spawned[0]).toEqual(['auto-update', 'run', '--board-dir', board]);
    expect(startAutoUpdate(deps, spawn)).toBe(false);
    writeHold(board, { reason: 'r', since: '', by: AUTO_UPDATE_BY });
    expect(startAutoUpdate(deps, spawn)).toBe(true);
    expect(startAutoUpdate({ ...deps, isAlive: () => true }, spawn)).toBe(false);
    rmSync(path.join(board, '.hold'));
    clock += AUTO_UPDATE_CHECK_MS;
    expect(startAutoUpdate(deps, spawn)).toBe(true);
  });
});
