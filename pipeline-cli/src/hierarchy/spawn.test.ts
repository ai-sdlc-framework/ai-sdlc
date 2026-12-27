/** Hermetic tests for `cli-hierarchy spawn` (AISDLC-1073): fake tmux runner, temp board. */

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { manifestPathIn, writeHeartbeat } from '../dispatch/board.js';
import { enqueueTasks } from '../dispatch/enqueue.js';
import { downGoneExecutors, type EphemeralReport } from './ephemeral-tick.js';
import { stripGitRedirects } from './git-env.js';
import { hierarchyRestart } from './restart.js';
import { readRoster, readRosterChecked, writeRoster } from './roster.js';
import { hierarchyDown } from './down.js';
import {
  executorSessionGone,
  hierarchySpawn,
  reapOrphanExecutorSessions,
  sweepOrphanExecutorSessions,
} from './spawn.js';
import type { HierarchyDeps } from './types.js';
import { isSpawnedExecutorNameOf, spawnedExecutorName } from './validate.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let tmp: string;
let deps: HierarchyDeps;
let calls: string[][];
let live: Set<string>;
let tags: Map<string, string>;
let tagFails: boolean;
let showFails: boolean;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'spawn-'));
  calls = [];
  live = new Set();
  tags = new Map();
  tagFails = false;
  showFails = false;
  deps = {
    run: (file, args) => {
      calls.push([file, ...args]);
      if (args[0] === 'has-session') {
        const s = (args[2] as string).replace(/^=/, '');
        return { status: live.has(s) ? 0 : 1, stdout: '', stderr: '' };
      }
      if (args[0] === 'set-environment') {
        if (tagFails) return { status: 1, stdout: '', stderr: 'no server' };
        tags.set((args[2] as string).replace(/^=/, ''), args[4] as string);
        return { status: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'show-environment') {
        const t = tags.get((args[2] as string).replace(/^=/, ''));
        if (showFails || t === undefined)
          return { status: 1, stdout: '', stderr: 'unknown variable' };
        return { status: 0, stdout: `AI_SDLC_BOARD_DIR=${t}\n`, stderr: '' };
      }
      if (args[0] === 'new-session') live.add(args[3] as string);
      return { status: 0, stdout: '', stderr: '' };
    },
    boardDir: path.join(tmp, '.ai-sdlc', 'dispatch'),
    cwd: tmp,
    resolveRoot: (c) => c,
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    env: {},
    now: () => new Date('2026-10-26T12:00:00.000Z'),
    sleep: async () => {},
    log: () => {},
    attach: () => 0,
    claudeBin: 'claude',
    pollAttempts: 1,
    pollIntervalMs: 1,
  };
});
afterEach(() => removeFixtureDir(tmp));

describe('spawnedExecutorName', () => {
  it('is a pure function of the task id', () => {
    expect(spawnedExecutorName('AISDLC-1067')).toBe('ai-sdlc-executor-aisdlc-1067');
    expect(spawnedExecutorName('aisdlc-1067')).toBe('ai-sdlc-executor-aisdlc-1067');
    expect(spawnedExecutorName('AISDLC-651.3')).toBe('ai-sdlc-executor-aisdlc-651-3');
    expect(isSpawnedExecutorNameOf('ai-sdlc-executor-aisdlc-1067', 'AISDLC-1067')).toBe(true);
    expect(isSpawnedExecutorNameOf('x', 'bad id')).toBe(false);
  });

  it.each(['', 'a b', 'x;rm -rf', '$(id)', 'AISDLC-1;x', 'AISDLC', `A-${'1'.repeat(60)}`])(
    'refuses %j',
    (id) => {
      expect(() => spawnedExecutorName(id)).toThrow();
    },
  );
});

describe('hierarchySpawn', () => {
  it('creates the session and a roster entry, and a second call is a no-op', async () => {
    const first = await hierarchySpawn({ taskId: 'aisdlc-1067' }, deps);
    expect(first).toMatchObject({ name: 'ai-sdlc-executor-aisdlc-1067', created: true });
    const create = calls.filter((c) => c[1] === 'new-session');
    expect(create).toHaveLength(1);
    expect(create[0]?.at(-1)).toContain("AI_SDLC_EXECUTOR_TASK='AISDLC-1067'");
    expect(create[0]?.at(-1)).not.toContain(' -p ');
    const roster = readRosterChecked(deps.boardDir);
    expect(roster.rejected).toEqual([]);
    expect(roster.roster.sessions).toHaveLength(1);
    expect(roster.roster.sessions[0]).toMatchObject({
      role: 'executor',
      taskId: 'AISDLC-1067',
      name: 'ai-sdlc-executor-aisdlc-1067',
    });

    const second = await hierarchySpawn({ taskId: 'AISDLC-1067' }, deps);
    expect(second.created).toBe(false);
    expect(calls.filter((c) => c[1] === 'new-session')).toHaveLength(1);
    expect(readRoster(deps.boardDir).sessions).toHaveLength(1);
  });

  it('refuses a bad name before any tmux call', async () => {
    await expect(hierarchySpawn({ taskId: 'x;touch /tmp/p' }, deps)).rejects.toThrow(
      /invalid task id/,
    );
    expect(calls).toEqual([]);
  });

  it('refuses a task that is already inflight, creating nothing', async () => {
    mkdirSync(path.join(deps.boardDir, 'inflight'), { recursive: true });
    writeFileSync(manifestPathIn(deps.boardDir, 'inflight', 'AISDLC-1067'), '{}');
    await expect(hierarchySpawn({ taskId: 'AISDLC-1067' }, deps)).rejects.toThrow(
      /already claimed/,
    );
    expect(calls.filter((c) => c[1] === 'new-session')).toHaveLength(0);
  });

  it('reclaims an orphaned session the roster does not know (AISDLC-1117 AC1)', async () => {
    live.add('ai-sdlc-executor-aisdlc-999');
    tags.set('ai-sdlc-executor-aisdlc-999', deps.boardDir);
    const r = await hierarchySpawn({ taskId: 'AISDLC-999' }, deps);
    expect(r.created).toBe(true);
    const kill = calls.findIndex((c) => c[1] === 'kill-session');
    const create = calls.findIndex((c) => c[1] === 'new-session');
    expect(kill).toBeGreaterThanOrEqual(0);
    expect(kill).toBeLessThan(create);
  });

  it('still refuses to touch a rostered live session (AC2)', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-999' }, deps);
    const r = await hierarchySpawn({ taskId: 'AISDLC-999' }, deps);
    expect(r.created).toBe(false);
    expect(calls.filter((c) => c[1] === 'kill-session')).toHaveLength(0);
  });

  it('sweep reaps unrostered executor sessions only (AC3)', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-1' }, deps);
    live.add('ai-sdlc-executor-aisdlc-2');
    tags.set('ai-sdlc-executor-aisdlc-2', deps.boardDir);
    live.add('my-personal');
    const run = deps.run;
    const swept: HierarchyDeps = {
      ...deps,
      run: (f, a, o) =>
        a[0] === 'list-sessions'
          ? { status: 0, stdout: [...live].join('\n'), stderr: '' }
          : run(f, a, o),
    };
    expect(reapOrphanExecutorSessions(swept)).toEqual(['ai-sdlc-executor-aisdlc-2']);
    expect(calls.filter((c) => c[1] === 'kill-session').map((c) => c[3])).toEqual([
      '=ai-sdlc-executor-aisdlc-2',
    ]);
  });

  it('tags a new session with the board dir right after new-session (AISDLC-1252 AC1)', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-5' }, deps);
    const n = calls.findIndex((c) => c[1] === 'new-session');
    expect(calls[n + 1]).toEqual([
      'tmux',
      'set-environment',
      '-t',
      '=ai-sdlc-executor-aisdlc-5',
      'AI_SDLC_BOARD_DIR',
      path.resolve(deps.boardDir),
    ]);
  });

  it('fails the spawn naming the command when the tag fails (AC1)', async () => {
    tagFails = true;
    await expect(hierarchySpawn({ taskId: 'AISDLC-5' }, deps)).rejects.toThrow(/set-environment/);
    expect(calls.some((c) => c[1] === 'kill-session')).toBe(true);
  });

  function sweepDeps(): HierarchyDeps {
    const run = deps.run;
    return {
      ...deps,
      run: (f, a, o) =>
        a[0] === 'list-sessions'
          ? { status: 0, stdout: [...live].join('\n'), stderr: '' }
          : run(f, a, o),
    };
  }

  it('sweep skips foreign and untagged sessions and reports them (AC2)', () => {
    for (const n of ['own', 'other', 'bare']) live.add(`ai-sdlc-executor-${n}`);
    tags.set('ai-sdlc-executor-own', path.resolve(deps.boardDir));
    tags.set('ai-sdlc-executor-other', '/elsewhere/dispatch');
    const logs: string[] = [];
    const d = { ...sweepDeps(), log: (m: string) => logs.push(m) };
    const r = sweepOrphanExecutorSessions(d);
    expect(r.reaped).toEqual(['ai-sdlc-executor-own']);
    expect(r.skipped).toEqual(['ai-sdlc-executor-other', 'ai-sdlc-executor-bare']);
    expect(logs).toContain("skipped foreign executor session 'ai-sdlc-executor-bare'");
    expect(calls.filter((c) => c[1] === 'kill-session')).toHaveLength(1);
  });

  it('a show-environment failure counts as untagged (AC4)', () => {
    live.add('ai-sdlc-executor-own');
    tags.set('ai-sdlc-executor-own', path.resolve(deps.boardDir));
    showFails = true;
    expect(sweepOrphanExecutorSessions(sweepDeps()).skipped).toEqual(['ai-sdlc-executor-own']);
    expect(calls.some((c) => c[1] === 'kill-session')).toBe(false);
  });

  it('spawn refuses to reuse a foreign or untagged stale session (AC3)', async () => {
    live.add('ai-sdlc-executor-aisdlc-7');
    tags.set('ai-sdlc-executor-aisdlc-7', '/elsewhere/dispatch');
    let r = await hierarchySpawn({ taskId: 'AISDLC-7' }, deps);
    expect(r.created).toBe(false);
    expect(r.warnings.join(' ')).toMatch(
      /ai-sdlc-executor-aisdlc-7.*AI_SDLC_BOARD_DIR=\/elsewhere/,
    );
    tags.delete('ai-sdlc-executor-aisdlc-7');
    r = await hierarchySpawn({ taskId: 'AISDLC-7' }, deps);
    expect(r.created).toBe(false);
    expect(r.warnings.join(' ')).toMatch(/no AI_SDLC_BOARD_DIR tag/);
    expect(calls.some((c) => c[1] === 'kill-session' || c[1] === 'new-session')).toBe(false);
  });

  it('keeps existing roster entries and reports a tmux failure', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-1' }, deps);
    await hierarchySpawn({ taskId: 'AISDLC-2' }, deps);
    expect(readRoster(deps.boardDir).sessions.map((s) => s.taskId)).toEqual([
      'AISDLC-1',
      'AISDLC-2',
    ]);
    const failing: HierarchyDeps = {
      ...deps,
      run: (_f, args) =>
        args[0] === 'new-session'
          ? { status: 1, stdout: '', stderr: 'boom' }
          : { status: 1, stdout: '', stderr: '' },
    };
    await expect(hierarchySpawn({ taskId: 'AISDLC-3' }, failing)).rejects.toThrow(/boom/);
  });

  it('rejects a roster entry whose name does not derive from its task id', () => {
    writeRoster(deps.boardDir, {
      schemaVersion: 'v1',
      sessions: [
        {
          role: 'executor',
          project: 'proj',
          taskId: 'AISDLC-5',
          name: 'ai-sdlc-executor-other',
          tmuxSession: 'ai-sdlc-executor-other',
          tmuxWindow: 'ai-sdlc-executor-other',
          paneId: '',
          pid: 1,
          model: 'sonnet',
          permissionMode: 'bypassPermissions',
          startedAt: '2026-10-26T12:00:00.000Z',
          status: 'running',
        },
      ],
    });
    const r = readRosterChecked(deps.boardDir);
    expect(r.roster.sessions).toEqual([]);
    expect(r.rejected[0]).toMatch(/derived from task/);
  });
});

describe('launch directory (AISDLC-1805)', () => {
  let repo: string;
  let sub: string;

  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, stdio: 'ignore', env: stripGitRedirects(process.env) });
  /** The `-c` directory of every `tmux new-session` call. */
  const launchDirs = () =>
    calls.filter((c) => c[1] === 'new-session').map((c) => c[c.indexOf('-c') + 1]);
  /** Deps that resolve the root with real git, as the CLI does. */
  const from = (cwd: string): HierarchyDeps => ({ ...deps, cwd, resolveRoot: undefined });

  beforeEach(() => {
    repo = path.join(realpathSync(tmp), 'repo');
    sub = path.join(repo, 'src', 'deep');
    mkdirSync(sub, { recursive: true });
    git(repo, 'init', '-q');
    git(
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'i',
    );
  });

  it('spawns at the repository root from a subfolder', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-1' }, from(sub));
    expect(launchDirs()).toEqual([repo]);
  });

  it('spawns at the main checkout root from a linked worktree', async () => {
    const worktree = path.join(repo, '.worktrees', 'w');
    git(repo, 'worktree', 'add', '-q', '--detach', worktree);
    await hierarchySpawn({ taskId: 'AISDLC-1' }, from(worktree));
    expect(launchDirs()).toEqual([repo]);
  });

  it('starts nothing outside a repository and names the folder', async () => {
    const outside = path.join(tmp, 'outside');
    mkdirSync(outside);
    await expect(hierarchySpawn({ taskId: 'AISDLC-1' }, from(outside))).rejects.toThrow(
      `'${outside}' is not inside a repository`,
    );
    expect(launchDirs()).toEqual([]);
    expect(readRoster(deps.boardDir).sessions).toEqual([]);
  });

  it('restarts at the repository root from a subfolder', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-1' }, from(repo));
    const name = 'ai-sdlc-executor-aisdlc-1';
    calls = [];
    const restarting = from(sub);
    const run = restarting.run;
    restarting.run = (file, args, opts) => {
      if (args[0] === 'kill-window' || args[0] === 'kill-session') live.delete(name);
      if (args[0] === 'list-windows')
        return { status: 0, stdout: live.has(name) ? `${name}\n` : '', stderr: '' };
      if (args[0] === 'show-options') return { status: 0, stdout: '1\n', stderr: '' };
      if (args[0] === 'display-message') return { status: 0, stdout: '%1 4242\n', stderr: '' };
      return run(file, args, opts);
    };
    await hierarchyRestart({ session: name }, restarting);
    expect(launchDirs()).toEqual([repo]);
  });
});

describe('ephemeral down (AISDLC-1117 AC4)', () => {
  it('leaves no tmux session behind after the executor is downed', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-7' }, deps);
    const name = 'ai-sdlc-executor-aisdlc-7';
    let windowOpen = true;
    const base = deps.run;
    const down: HierarchyDeps = {
      ...deps,
      run: (f, a, o) => {
        if (a[0] === 'show-options') return { status: 0, stdout: '1\n', stderr: '' };
        if (a[0] === 'list-windows') {
          return { status: windowOpen ? 0 : 1, stdout: windowOpen ? name : '', stderr: '' };
        }
        // the claude process exits but the session survives (a shell holds it open)
        if (a[0] === 'send-keys') windowOpen = false;
        if (a[0] === 'kill-session') live.delete(name);
        if (a[0] === 'display-message') return { status: 0, stdout: '', stderr: '' };
        return base(f, a, o);
      },
    };
    await hierarchyDown({ role: name }, down);
    expect(live.has(name)).toBe(false);
    expect(readRoster(deps.boardDir).sessions).toHaveLength(0);
  });
});

describe('gone executor sessions (AISDLC-1487)', () => {
  const name = 'ai-sdlc-executor-aisdlc-7';

  it('a session that no longer exists is gone', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-7' }, deps);
    const entry = readRoster(deps.boardDir).sessions[0]!;
    expect(executorSessionGone(deps, entry)).toBe(false);
    live.delete(name);
    expect(executorSessionGone(deps, entry)).toBe(true);
  });

  it('a timed-out or failed probe is not gone, so a stalled tmux never tears down live work', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-7' }, deps);
    const entry = readRoster(deps.boardDir).sessions[0]!;
    const probe = (result: ReturnType<HierarchyDeps['run']>): HierarchyDeps => ({
      ...deps,
      run: (f, a, o) => (a[0] === 'has-session' ? result : deps.run(f, a, o)),
    });
    const timedOut = probe({ status: 124, stdout: '', stderr: '', timedOut: true });
    expect(executorSessionGone(timedOut, entry)).toBe(false);
    const flagged = probe({ status: 1, stdout: '', stderr: '', timedOut: true });
    expect(executorSessionGone(flagged, entry)).toBe(false);
    const noSpawn = probe({ status: null, stdout: '', stderr: 'spawn tmux ENOENT' });
    expect(executorSessionGone(noSpawn, entry)).toBe(false);
  });

  it('a session tagged with another board dir is never gone (AC3)', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-7' }, deps);
    const entry = readRoster(deps.boardDir).sessions[0]!;
    tags.set(name, '/elsewhere/dispatch');
    expect(executorSessionGone(deps, entry)).toBe(false);
  });

  it('the tick downs a gone entry and returns its inflight manifest to the queue (AC1)', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-7' }, deps);
    enqueueTasks(deps.boardDir, [{ taskId: 'AISDLC-7', wave: 1 }], {
      baseSha: 'abc1234',
      dispatchedBy: 'operator-dispatch',
      resolveTaskFile: () => 'backlog/tasks/aisdlc-7.md',
    });
    mkdirSync(path.join(deps.boardDir, 'inflight'), { recursive: true });
    renameSync(
      path.join(deps.boardDir, 'queue', 'AISDLC-7.dispatch.json'),
      path.join(deps.boardDir, 'inflight', 'AISDLC-7.dispatch.json'),
    );
    const at = deps.now().toISOString();
    writeHeartbeat(deps.boardDir, {
      taskId: 'AISDLC-7',
      workerId: name,
      workerKind: 'in-session-agent',
      currentStep: '05-dev-running',
      startedAt: at,
      lastHeartbeat: at,
      phase: 'awaiting-developer',
    });
    live.delete(name);
    const out: EphemeralReport = { downed: [], spawned: [], spawnErrors: [] };
    await downGoneExecutors(
      deps.boardDir,
      {
        down: async (n) => {
          const r = await hierarchyDown({ role: n }, deps);
          return r.refused.length > 0 ? { ok: false, reason: r.refused[0]!.reason } : { ok: true };
        },
        spawn: async () => {},
        cap: () => 3,
        sessionGone: (e) => executorSessionGone(deps, e),
      },
      out,
    );
    expect(out.downed).toEqual([{ name, taskId: 'AISDLC-7', why: 'gone', ok: true }]);
    expect(readRoster(deps.boardDir).sessions).toHaveLength(0);
    expect(existsSync(path.join(deps.boardDir, 'queue', 'AISDLC-7.dispatch.json'))).toBe(true);
    expect(existsSync(path.join(deps.boardDir, 'inflight', 'AISDLC-7.dispatch.json'))).toBe(false);
  });

  it('without a liveness probe nothing is downed', async () => {
    await hierarchySpawn({ taskId: 'AISDLC-7' }, deps);
    live.delete(name);
    const out: EphemeralReport = { downed: [], spawned: [], spawnErrors: [] };
    await downGoneExecutors(
      deps.boardDir,
      { down: async () => ({ ok: true }), spawn: async () => {}, cap: () => 3 },
      out,
    );
    expect(out.downed).toEqual([]);
  });
});
