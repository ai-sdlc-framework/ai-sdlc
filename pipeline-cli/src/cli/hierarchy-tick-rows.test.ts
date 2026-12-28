/** AISDLC-1837: one dispatch tick builds the session rows once. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LoopDeps } from '../hierarchy/dispatch-loop.js';
import { writeRoster, type HierarchyDeps, type IdentityDeps } from '../hierarchy/index.js';
import { readStatusRows } from '../hierarchy/status.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runHierarchyCli } from './hierarchy.js';

/** Runs against the tick's own dependencies, before the real tick. */
const probe = vi.hoisted(() => ({
  run: undefined as undefined | ((deps: LoopDeps) => Promise<void>),
}));

vi.mock('../hierarchy/dispatch-loop.js', async (original) => {
  const actual = await original<typeof import('../hierarchy/dispatch-loop.js')>();
  return {
    ...actual,
    runDispatchTick: async (deps: LoopDeps) => {
      await probe.run?.(deps);
      return actual.runDispatchTick(deps);
    },
  };
});
vi.mock('../hierarchy/status.js', async (original) => {
  const actual = await original<typeof import('../hierarchy/status.js')>();
  return { ...actual, readStatusRows: vi.fn(actual.readStatusRows) };
});
vi.mock('../hierarchy/restart.js', async (original) => ({
  ...(await original<typeof import('../hierarchy/restart.js')>()),
  hierarchyRestart: vi.fn(async ({ session }: { session: string }) => {
    if (session === 'broken') throw new Error('restart failed');
  }),
}));
vi.mock('../hierarchy/down.js', async (original) => ({
  ...(await original<typeof import('../hierarchy/down.js')>()),
  hierarchyDown: vi.fn(async () => ({ refused: [] })),
}));
const reaped = vi.hoisted(() => ({ names: [] as string[] }));
vi.mock('../hierarchy/spawn.js', async (original) => ({
  ...(await original<typeof import('../hierarchy/spawn.js')>()),
  hierarchySpawn: vi.fn(async () => ({})),
  reapOrphanExecutorSessions: vi.fn(() => reaped.names),
}));
// A tick must not reach the real catalog or home directory.
vi.mock('../orchestrator/capability-liveness.js', () => ({
  runCapabilityLiveness: vi.fn(() => ({ degraded: [], filed: [] })),
}));
vi.mock('../dispatch/board-recovery.js', async (original) => ({
  ...(await original<typeof import('../dispatch/board-recovery.js')>()),
  launchBoardBackupDetached: vi.fn(),
}));

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'hierarchy-tick-rows-'));
  vi.mocked(readStatusRows).mockClear();
  probe.run = undefined;
  reaped.names = [];
  writeRoster(path.join(tmp, 'dispatch'), {
    schemaVersion: 'v1',
    sessions: (['operator-dispatch', 'executor'] as const).map((role) => ({
      role,
      name: role,
      tmuxSession: 'ai-sdlc-hierarchy',
      tmuxWindow: role,
      paneId: '%3',
      pid: 1,
      model: 'sonnet',
      permissionMode: 'bypassPermissions',
      startedAt: '2026-09-30T12:00:00.000Z',
      status: 'running' as const,
    })),
  });
});

afterEach(() => removeFixtureDir(tmp));

const builds = () => vi.mocked(readStatusRows).mock.calls.length;

async function tick(): Promise<void> {
  const deps: Partial<HierarchyDeps> = {
    run: () => ({ status: 1, stdout: '', stderr: '' }),
    resolveRoot: (c) => c,
    loadPolicy: () => ({ forcePushMode: 'lease', operational: [] }),
    env: {},
    boardDir: path.join(tmp, 'dispatch'),
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [path.join(tmp, 'settings.json')],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
    log: () => {},
    sleep: async () => {},
    pollAttempts: 1,
  };
  const identity: IdentityDeps = {
    readSessions: () => [
      { name: 'operator-dispatch', role: 'operator-dispatch', pid: 400, status: 'running' },
    ],
    parentPid: (pid) => (pid === 500 ? 400 : null),
    comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
    startPid: 500,
  };
  const extras: Parameters<typeof runHierarchyCli>[2] = {
    identity,
    lease: { forcePushMode: 'never', protectedBranches: [], ownWorktree: () => 'none' },
    operational: new Set<string>(),
    enqueue: () => [],
    usageIngest: () => {},
  };
  expect(await runHierarchyCli(['tick', '--work-dir', tmp], deps, extras)).toBe(0);
}

describe('cli-hierarchy tick session rows (AISDLC-1837)', () => {
  it('builds the rows once when no session changes, whoever reads them', async () => {
    probe.run = async (deps) => {
      deps.sessions?.();
      deps.idleExecutors?.();
      deps.sessions?.();
    };
    await tick();
    expect(builds()).toBe(1);
  });

  it('gives the next reader new rows after a restart, a spawn or a stop', async () => {
    const seen: number[] = [];
    probe.run = async (deps) => {
      const read = () => {
        deps.sessions?.();
        seen.push(builds());
      };
      read();
      await deps.restartSession?.('executor');
      read();
      await deps.ephemeral?.spawn('AISDLC-1');
      read();
      await deps.ephemeral?.down('executor');
      read();
      deps.ephemeral?.reapOrphans?.();
      read(); // nothing reaped: the rows stand
      reaped.names = ['executor-aisdlc-1'];
      deps.ephemeral?.reapOrphans?.();
      read();
      await deps.restartSession?.('broken'); // a failed restart may have stopped the session
      read();
    };
    await tick();
    expect(seen).toEqual([1, 2, 3, 4, 4, 5, 6]);
  });

  it('does not use the rows of the tick before', async () => {
    await tick();
    expect(builds()).toBe(1);
    await tick();
    expect(builds()).toBe(2);
  });
});
