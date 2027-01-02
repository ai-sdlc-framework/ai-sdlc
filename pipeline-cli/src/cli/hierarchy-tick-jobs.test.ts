/** Detached tick jobs (AISDLC-1681.1): the tick waits for none of the slow parts. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  writeRoster,
  type CommandRunner,
  type HierarchyDeps,
  type IdentityDeps,
  type RosterEntry,
} from '../hierarchy/index.js';
import { acquireReconcileLock } from '../hierarchy/reconcile-lock.js';
import { hierarchyStatus } from '../hierarchy/status.js';
import {
  finishTickJob,
  holdsTickTicket,
  spawnTickJob,
  startTickJob,
  takeTickJobResult,
  TICK_JOB_STALE_MS,
} from '../hierarchy/tick-jobs.js';
import { isRunning } from '../__test-helpers/is-running.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runHierarchyCli } from './hierarchy.js';
import { writeRedMain } from '../dispatch/red-main.js';

vi.mock('../orchestrator/capability-liveness.js', () => ({
  runCapabilityLiveness: vi.fn(() => ({ degraded: [], filed: [] })),
}));
vi.mock('../dispatch/board-recovery.js', async (original) => ({
  ...(await original<typeof import('../dispatch/board-recovery.js')>()),
  launchBoardBackupDetached: vi.fn(),
}));
vi.mock('../hierarchy/status.js', async (original) => {
  const real = await original<typeof import('../hierarchy/status.js')>();
  return { ...real, hierarchyStatus: vi.fn(real.hierarchyStatus) };
});

let tmp: string;
let board: string;
let logs: string[];
let spawned: string[][];

const entry = (role: RosterEntry['role'], name: string): RosterEntry => ({
  role,
  name,
  tmuxSession: 'ai-sdlc-hierarchy',
  tmuxWindow: name,
  paneId: '%3',
  pid: 1,
  model: 'sonnet',
  permissionMode: 'bypassPermissions',
  startedAt: '2026-09-30T12:00:00.000Z',
  status: 'running',
});

const identity: IdentityDeps = {
  readSessions: () => [
    { name: 'operator-dispatch', role: 'operator-dispatch', pid: 400, status: 'running' },
  ],
  parentPid: (pid) => (pid === 500 ? 400 : null),
  comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
  startPid: 500,
};

const run: CommandRunner = () => ({ status: 1, stdout: '', stderr: '' });

const overrides = (): Partial<HierarchyDeps> => ({
  run,
  resolveRoot: (c) => c,
  loadPolicy: () => ({ forcePushMode: 'lease', operational: [] }),
  env: {},
  boardDir: board,
  registryDir: path.join(tmp, 'sessions'),
  settingsFiles: [path.join(tmp, 'settings.json')],
  userSettingsFile: path.join(tmp, 'settings.json'),
  resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
  log: (l) => logs.push(l),
  sleep: async () => {},
  pollAttempts: 1,
});

type Extras = NonNullable<Parameters<typeof runHierarchyCli>[2]>;

const extras = (over: Extras = {}): Extras => ({
  identity,
  lease: { forcePushMode: 'never', protectedBranches: [], ownWorktree: () => 'none' },
  operational: new Set(['land-eligible-prs']),
  enqueue: () => [],
  usageIngest: () => {},
  detachTickJobs: (args) => {
    spawned.push(args);
    return process.pid;
  },
  ...over,
});

const tick = async (): Promise<Record<string, unknown>> => {
  expect(
    await runHierarchyCli(
      ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
      overrides(),
      extras(),
    ),
  ).toBe(0);
  return JSON.parse(logs.at(-1) as string) as Record<string, unknown>;
};

/** The ticket of the last child the tick started for `name`. */
const ticketOf = (name: string): string =>
  spawned
    .filter((a) => a[1] === name)
    .at(-1)!
    .at(-1) as string;

const job = (name: string, ticket: string, over: Extras = {}) =>
  runHierarchyCli(
    ['tick-job', name, '--work-dir', tmp, '--ticket', ticket],
    overrides(),
    extras(over),
  );

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'tick-jobs-'));
  board = path.join(tmp, 'dispatch');
  logs = [];
  spawned = [];
  mkdirSync(board, { recursive: true });
  writeRoster(board, {
    schemaVersion: 'v1',
    sessions: [entry('operator-dispatch', 'operator-dispatch'), entry('planner', 'planner')],
  });
  vi.mocked(hierarchyStatus).mockClear();
});

afterEach(() => {
  removeFixtureDir(tmp);
  vi.restoreAllMocks();
});

describe('tick with detached jobs', () => {
  it('starts parent upkeep detached and returns its result on the next tick', async () => {
    const first = await tick();
    expect(first.parentUpkeep).toBeUndefined();
    expect(spawned.map((a) => a.slice(0, 2))).toContainEqual(['tick-job', 'parent-upkeep']);
    const result = { ok: false as const, swept: 0, reason: 'parent dirty' };
    expect(
      await job('parent-upkeep', ticketOf('parent-upkeep'), { parentUpkeep: async () => result }),
    ).toBe(0);
    const second = await tick();
    expect(second.parentUpkeep).toEqual(result);
    expect(JSON.stringify(second)).toContain('parent upkeep refused: parent dirty');
  });

  it('starts landing detached; the job lands, then reconciles under the lock', async () => {
    expect((await tick()).landed).toBeUndefined();
    const order: string[] = [];
    const report = { landed: [{ pr: 9, mode: 'arm' as const }], refused: [] };
    await job('land', ticketOf('land'), {
      landEligible: async () => {
        order.push('land');
        return report;
      },
      reconcileNow: () => {
        order.push(acquireReconcileLock(board, new Date()) ? 'unlocked' : 'reconcile');
      },
    });
    expect(order).toEqual(['land', 'reconcile']);
    // The result is read even when this tick starts no new pass (the GitHub read is fresh).
    const before = spawned.filter((a) => a[1] === 'land').length;
    expect((await tick()).landed).toEqual(report);
    expect(spawned.filter((a) => a[1] === 'land')).toHaveLength(before);
    expect((await tick()).landed).toBeUndefined();
  });

  it('reports a job that throws, and lands nothing without the grant', async () => {
    await tick();
    const boom = async (): Promise<never> => {
      throw new Error('boom');
    };
    await job('parent-upkeep', ticketOf('parent-upkeep'), { parentUpkeep: boom });
    expect(takeTickJobResult(board, 'parent-upkeep')).toEqual({
      ok: false,
      swept: 0,
      reason: 'parent upkeep threw: boom',
    });
    const landEligible = vi.fn(boom);
    await job('land', ticketOf('land'), {
      landEligible,
      operational: new Set<string>(),
      reconcileNow: () => {},
    });
    expect(landEligible).not.toHaveBeenCalled();
    expect(takeTickJobResult(board, 'land')).toBeUndefined();
    expect(readFileSync(path.join(board, 'tick-log.jsonl'), 'utf-8')).toContain(
      'tick job land took',
    );
  });

  it('records a landing that throws in the report', async () => {
    await tick();
    await job('land', ticketOf('land'), {
      landEligible: async () => {
        throw new Error('gh down');
      },
      reconcileNow: () => {},
    });
    expect(takeTickJobResult(board, 'land')).toMatchObject({ error: 'gh down' });
  });

  it('runs the real upkeep and reconcile bodies in the job', async () => {
    await tick();
    expect(await job('parent-upkeep', ticketOf('parent-upkeep'))).toBe(0);
    expect(takeTickJobResult(board, 'parent-upkeep')).toHaveProperty('ok');
    expect(await job('land', ticketOf('land'))).toBe(0);
  });

  it('reads session rows without building the full status report', async () => {
    writeRoster(board, {
      schemaVersion: 'v1',
      sessions: [entry('operator-dispatch', 'operator-dispatch'), entry('executor', 'executor-a')],
    });
    await tick();
    expect(hierarchyStatus).not.toHaveBeenCalled();
  });

  it('refuses a job no tick issued, an unknown job and an untrusted board', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const parentUpkeep = vi.fn();
    expect(await job('parent-upkeep', 'forged', { parentUpkeep })).toBe(1);
    expect(await job('bogus', 'x')).toBe(2);
    await tick();
    expect(
      await job('parent-upkeep', ticketOf('parent-upkeep'), {
        parentUpkeep,
        trustedBoard: { root: '/elsewhere', boardDir: '/elsewhere/board' },
      }),
    ).toBe(1);
    expect(parentUpkeep).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalled();
  });
});

describe('tick job record', () => {
  const now = new Date('2026-10-01T00:00:00.000Z');
  const start = (over: Partial<Parameters<typeof startTickJob>[0]> = {}) =>
    startTickJob({
      boardDir: board,
      name: 'land',
      flags: [],
      cwd: tmp,
      now,
      spawn: () => 123,
      isAlive: () => true,
      ...over,
    });

  it('starts one job at a time, until it finishes, dies or goes stale', () => {
    expect(start()).toBe(true);
    expect(start()).toBe(false);
    expect(start({ now: new Date(now.getTime() + TICK_JOB_STALE_MS) })).toBe(true);
    expect(start({ isAlive: () => false })).toBe(true);
    finishTickJob(board, 'land', { n: 1 });
    expect(takeTickJobResult(board, 'land')).toEqual({ n: 1 });
    expect(takeTickJobResult(board, 'land')).toBeUndefined();
    expect(start()).toBe(true);
    expect(readFileSync(path.join(board, 'tick-log.jsonl'), 'utf-8')).toContain(
      'ended without a result',
    );
  });

  it('leaves a finished child released, and never throws on a failed spawn', () => {
    expect(
      start({
        spawn: (args) => {
          expect(holdsTickTicket(board, 'land', args.at(-1)!)).toBe(true);
          finishTickJob(board, 'land', undefined);
          return 123;
        },
      }),
    ).toBe(true);
    expect(existsSync(path.join(board, 'tick-jobs', 'land.running.json'))).toBe(false);
    expect(
      start({
        spawn: () => {
          throw new Error('no fork');
        },
      }),
    ).toBe(false);
  });

  it('spawns a detached child and checks a live pid itself', async () => {
    // Never `tmp`: a child whose cwd is deleted scans the whole OS temp folder in getcwd.
    const pid = spawnTickJob(['--help'], process.cwd())!;
    expect(pid).toBeGreaterThan(0);
    try {
      await vi.waitFor(() => expect(isRunning(pid)).toBe(false), {
        timeout: 20_000,
        interval: 50,
      });
    } finally {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already exited
      }
    }
    expect(start({ isAlive: undefined, spawn: () => process.pid })).toBe(true);
    expect(start({ isAlive: undefined })).toBe(false);
  }, 30_000);
});

describe('red on main (AISDLC-1751)', () => {
  it('re-enters a parked task after the detached check finds main green', async () => {
    const at = '2026-12-25T00:00:00.000Z';
    mkdirSync(path.join(board, 'blocked'), { recursive: true });
    writeFileSync(
      path.join(board, 'blocked', 'AISDLC-1.dispatch.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        taskId: 'AISDLC-1',
        block: { blockedAt: at, blockedBy: 'executor-a', reason: 'waiting for main' },
      }),
    );
    writeRedMain(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-1',
      command: 'pnpm lint',
      items: ['a.ts'],
      mainSha: 'a'.repeat(40),
      detectedAt: at,
      parkedAt: at,
    });
    await tick();
    expect(spawned.map((a) => a[1])).toContain('red-main');
    // No origin here, so the job can prove nothing and the task stays parked.
    expect(await job('red-main', ticketOf('red-main'))).toBe(0);
    expect(takeTickJobResult(board, 'red-main')).toEqual([]);
    finishTickJob(board, 'red-main', [{ command: 'pnpm lint', sha: 'b'.repeat(40), passed: true }]);
    const second = await tick();
    expect(JSON.stringify(second)).toContain('AISDLC-1: main passes again');
    expect(existsSync(path.join(board, 'queue', 'AISDLC-1.dispatch.json'))).toBe(true);
  });
});
