/** AISDLC-1997 (DEC-0801): one extra executor slot for an open-PR repair near the budget line. */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { writeManifest } from '../dispatch/board.js';
import type { DispatchManifest } from '../dispatch/types.js';
import type { BudgetStatus } from './budget.js';
import { recordCpuReading } from './cpu-idle.js';
import {
  downIdleSurplus,
  spawnForEligibleClaims,
  type EphemeralDeps,
  type EphemeralReport,
} from './ephemeral-tick.js';
import { executorCap, formatExecutorCap } from './executor-cap.js';
import { capAndUsage } from './handoff-readers.js';
import { readLimits } from './limits.js';
import { executorSlots } from './loop-canary.js';
import { isOpenPrRepair } from './repair-slot.js';
import { writeRoster } from './roster.js';
import { writeScaleCeiling } from './scale.js';
import { hierarchyStatus } from './status.js';
import type { HierarchyDeps, ResourceSnapshot, RosterEntry } from './types.js';
import { spawnedExecutorName } from './validate.js';

const NOW = new Date('2026-12-14T12:00:00.000Z');
const GIB = 1024 ** 3;
const calm: ResourceSnapshot = { availableBytes: 16 * GIB, loadAvg1: 0, cpus: 8 };
const pace = (ahead: number): BudgetStatus => ({
  at: 'x',
  overridden: false,
  sevenDay: { name: 'sevenDay', utilization: 50, line: 50, ahead, margin: 2, resetsAt: 'x' },
});
const inBand = pace(0);
const over = pace(10);

let tmp: string;
let board: string;
let running: string[];

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'repair-slot-'));
  board = path.join(tmp, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
  running = [];
});
afterEach(() => removeFixtureDir(tmp));

const manifest = (taskId: string, extra: Partial<DispatchManifest> = {}): DispatchManifest =>
  ({
    schemaVersion: 'v1',
    taskId,
    branch: `ai-sdlc/${taskId.toLowerCase()}`,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'in-session-agent',
    dispatchedAt: '2026-12-14T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: ['pnpm build'] },
    ...extra,
  }) as DispatchManifest;

function landing(pr: number, extra: Record<string, unknown> = {}): void {
  mkdirSync(path.join(board, 'landing'), { recursive: true });
  writeFileSync(
    path.join(board, 'landing', `${pr}.json`),
    JSON.stringify({ pr, kind: 'task', state: 'real-failure', history: [], ...extra }),
  );
}

const newWork = (taskId: string): void => {
  writeManifest(board, manifest(taskId));
};

/** A repair of open PR `pr`. */
const repair = (taskId: string, pr: number): void => {
  landing(pr);
  writeManifest(board, manifest(taskId, { resume: { note: 'fix', prNumber: pr } as never }));
};

function start(...taskIds: string[]): void {
  running.push(...taskIds);
  const sessions = running.map(
    (taskId) =>
      ({
        role: 'executor',
        project: 'ai-sdlc',
        name: spawnedExecutorName(taskId),
        taskId,
        tmuxSession: spawnedExecutorName(taskId),
        tmuxWindow: spawnedExecutorName(taskId),
        paneId: '%1',
        pid: 1,
        model: 'sonnet',
        permissionMode: 'default',
        startedAt: NOW.toISOString(),
        status: 'running',
      }) as RosterEntry,
  );
  writeRoster(board, { schemaVersion: 'v1', sessions });
}

interface Limits {
  budget?: BudgetStatus;
  max?: number;
  resources?: ResourceSnapshot;
}

function deps(limits: Limits = {}): { eph: EphemeralDeps; downed: string[] } {
  const downed: string[] = [];
  const cap = (live = 0) =>
    executorCap(
      board,
      NOW.getTime(),
      limits.max === undefined ? {} : { AI_SDLC_EXECUTORS_MAX: String(limits.max) },
      limits.budget ?? inBand,
      { live, ...(limits.resources ? { resources: limits.resources } : {}) },
    );
  return {
    downed,
    eph: {
      down: async (name) => {
        downed.push(name);
        return { ok: true };
      },
      spawn: async () => {},
      cap: (live) => cap(live).cap,
      repairSlot: (live) => cap(live).repairSlot,
    },
  };
}

async function tick(limits: Limits = {}): Promise<string[]> {
  const out: EphemeralReport = { downed: [], spawned: [], spawnErrors: [] };
  await spawnForEligibleClaims(board, deps(limits).eph, () => NOW, out);
  return out.spawned;
}

describe('the spawn step', () => {
  it('starts a queued open-PR repair beside one executor on new work', async () => {
    newWork('AISDLC-1');
    start('AISDLC-1');
    newWork('AISDLC-2');
    repair('AISDLC-3', 30);
    expect(await tick()).toEqual(['AISDLC-3']);
  });

  it('starts one new task and one repair from an empty roster', async () => {
    newWork('AISDLC-1');
    repair('AISDLC-2', 20);
    repair('AISDLC-3', 30);
    // Open pull requests go first in the queue: the first repair takes the base slot only.
    expect(await tick()).toEqual(['AISDLC-2']);
  });

  it.each(['new work', 'a repair'])(
    'starts no new work while one executor runs %s',
    async (kind) => {
      if (kind === 'a repair') repair('AISDLC-1', 10);
      else newWork('AISDLC-1');
      start('AISDLC-1');
      newWork('AISDLC-2');
      expect(await tick()).toEqual([]);
    },
  );

  it('gives a second repair no extra slot', async () => {
    repair('AISDLC-1', 10);
    start('AISDLC-1');
    repair('AISDLC-2', 20);
    expect(await tick()).toEqual([]);
  });

  it('starts no repair at an allowance of 0', async () => {
    repair('AISDLC-1', 10);
    expect(await tick({ budget: over })).toEqual([]);
  });

  describe('the other limits', () => {
    beforeEach(() => {
      newWork('AISDLC-1');
      start('AISDLC-1');
      repair('AISDLC-2', 20);
    });

    it('executors.max of 1 holds the second executor', async () => {
      expect(await tick({ max: 1 })).toEqual([]);
    });

    it('a board ceiling of 1 holds it', async () => {
      writeScaleCeiling(board, { max: 1, reason: 'x', since: 's', by: 'planner' });
      expect(await tick()).toEqual([]);
    });

    it('no load headroom holds it, and idle CPU releases it', async () => {
      expect(await tick({ resources: calm })).toEqual([]);
      recordCpuReading(board, new Date(NOW.getTime() - 300_000), { idle: 0, total: 0 });
      recordCpuReading(board, NOW, { idle: 80, total: 100 });
      expect(await tick({ resources: calm })).toEqual(['AISDLC-2']);
    });
  });

  it.each([
    ['merged', { state: 'merged' }],
    ['landed', { landed: '2026-12-14T11:00:00.000Z' }],
    ['closed', { closedUnlanded: '2026-12-14T11:00:00.000Z' }],
    ['unknown', undefined],
  ])('gives no slot to an entry whose pull request is %s', async (_name, record) => {
    newWork('AISDLC-1');
    start('AISDLC-1');
    writeManifest(board, manifest('AISDLC-2', { resume: { note: 'f', prNumber: 20 } as never }));
    if (record) landing(20, record);
    expect(await tick()).toEqual([]);
    expect(isOpenPrRepair(board, 'AISDLC-2')).toBe(false);
  });

  it('gives no slot to an entry with only fixesPr', async () => {
    newWork('AISDLC-1');
    start('AISDLC-1');
    landing(20);
    writeManifest(board, manifest('AISDLC-2', { fixesPr: 20 }));
    expect(await tick()).toEqual([]);
  });

  it('treats an unreadable landing record as unknown', () => {
    repair('AISDLC-1', 10);
    writeFileSync(path.join(board, 'landing', '10.json'), '{bad');
    expect(isOpenPrRepair(board, 'AISDLC-1')).toBe(false);
    expect(isOpenPrRepair(board, 'AISDLC-404')).toBe(false);
  });
});

describe('readers of the cap', () => {
  beforeEach(() => {
    newWork('AISDLC-1');
    repair('AISDLC-2', 20);
    // Both executors started, neither has claimed: the manifests are still queued.
    start('AISDLC-1', 'AISDLC-2');
  });

  const surplus = async (limits: Limits = {}): Promise<string[]> => {
    const d = deps(limits);
    const out: EphemeralReport = { downed: [], spawned: [], spawnErrors: [] };
    await downIdleSurplus(board, d.eph, new Set(running.map(spawnedExecutorName)), out);
    return d.downed;
  };

  it('the surplus step keeps the executor in the extra slot before its claim', async () => {
    expect(await surplus()).toEqual([]);
  });

  it('the surplus step downs others first, never the extra slot', async () => {
    newWork('AISDLC-3');
    start('AISDLC-3');
    // The repair sits first in the roster, where the step would otherwise begin.
    running = [];
    start('AISDLC-2', 'AISDLC-1', 'AISDLC-3');
    expect(await surplus()).toEqual([spawnedExecutorName('AISDLC-1')]);
  });

  it('the loop canary does not start in the extra slot', () => {
    const read = (live: number) =>
      executorCap(board, NOW.getTime(), {}, inBand, { live, resources: undefined });
    expect(executorSlots(board, read).limited).toBe(true);
    running = [];
    start('AISDLC-1');
    expect(executorCap(board, NOW.getTime(), {}, inBand).repairSlot).toEqual({ open: true });
    expect(executorSlots(board, read).limited).toBe(true);
  });

  it('status, limits and the handoff report show one cap; status names the task', () => {
    writeFileSync(
      path.join(board, 'usage.json'),
      JSON.stringify({
        available: true,
        samples: [],
        sample: {
          at: NOW.toISOString(),
          sevenDay: {
            utilization: 50,
            resetsAt: new Date(NOW.getTime() + 3.5 * 24 * 3_600_000).toISOString(),
          },
        },
      }),
    );
    const resources = (): ResourceSnapshot => ({ availableBytes: null, loadAvg1: 0, cpus: 8 });
    recordCpuReading(board, new Date(NOW.getTime() - 300_000), { idle: 0, total: 0 });
    recordCpuReading(board, NOW, { idle: 80, total: 100 });

    const status = hierarchyStatus({
      run: () => ({ status: 1, stdout: '', stderr: '' }),
      boardDir: board,
      cwd: tmp,
      registryDir: path.join(tmp, 'sessions'),
      settingsFiles: [],
      userSettingsFile: path.join(tmp, 'settings.json'),
      resources,
      env: {},
      now: () => NOW,
      sleep: async () => {},
      log: () => {},
      attach: () => 0,
      claudeBin: 'claude',
      pollAttempts: 1,
      pollIntervalMs: 1,
      buildId: () => 'build-1',
    } as HierarchyDeps);
    const limits = readLimits({ boardDir: board }, { env: {}, now: NOW, resources });
    const handoff = capAndUsage({
      boardDir: board,
      now: NOW,
      config: {} as never,
      resources,
      isAlive: () => true,
      env: {},
    });

    expect(formatExecutorCap(status.executorCap!)).toContain(
      'limited by pacer allowance; extra repair slot: AISDLC-2)',
    );
    expect(status.executorCap!.cap).toBe(2);
    expect(limits.rows.find((r) => r.name === 'executor cap')?.value).toBe(2);
    expect(handoff.cap.cap).toBe(2);
  });
});
