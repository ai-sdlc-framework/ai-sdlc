/** The executor cap follows the idle CPU of the last 5 minutes (AISDLC-1808, DEC-0696). */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { writeManifest } from '../dispatch/board.js';
import type { DispatchManifest } from '../dispatch/types.js';
import type { BudgetStatus } from './budget.js';
import {
  CPU_READINGS_FILENAME,
  readIdleCpu,
  recordCpuReading,
  restartCpuWindow,
  systemCpuTimes,
} from './cpu-idle.js';
import { executorCap, formatExecutorCap } from './executor-cap.js';
import { readComponentLiveness } from './handoff-readers.js';
import { writeScaleCeiling } from './scale.js';
import type { ResourceSnapshot } from './types.js';

const GIB = 1024 ** 3;
const MIN = 60_000;
const T0 = Date.parse('2026-12-27T12:00:00.000Z');
// Load far above the core count: it no longer matters.
const busy: ResourceSnapshot = { availableBytes: 16 * GIB, loadAvg1: 30, cpus: 12 };
const behind: BudgetStatus = { at: 'x', overridden: true };
const env = { AI_SDLC_EXECUTORS_MAX: '5' };

let tmp: string;
let board: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'cpu-idle-'));
  board = path.join(tmp, 'board');
  mkdirSync(board, { recursive: true });
});
afterEach(() => removeFixtureDir(tmp));

/** One reading per minute from `from` to `to`, at a constant idle share. */
function measure(idlePercent: number, from = 0, to = 5): void {
  for (let m = from; m <= to; m++) {
    recordCpuReading(board, new Date(T0 + m * MIN), {
      idle: m * 1000 * idlePercent,
      total: m * 100_000,
    });
  }
}

const capAt = (minute: number, live: number, resources = busy, budget = behind) =>
  executorCap(board, T0 + minute * MIN, env, budget, { resources, live });

describe('idle CPU cap', () => {
  it('allows one more executor at 15 percent idle whatever the load', () => {
    measure(15);
    expect(capAt(5, 2)).toMatchObject({ cap: 3, headroom: 3 });
  });

  it('starts nothing under 15 percent and keeps the running executors', () => {
    measure(14);
    expect(capAt(5, 2)).toMatchObject({ cap: 2, winner: 'load headroom' });
    expect(capAt(5, 0).cap).toBe(0);
  });

  it('measures a new window after each start', () => {
    measure(40);
    expect(capAt(5, 1).cap).toBe(2);
    restartCpuWindow(board, new Date(T0 + 5 * MIN), { idle: 200_000, total: 500_000 });
    measure(40, 6, 9);
    expect(capAt(9, 2).cap).toBe(2);
    measure(40, 10, 10);
    expect(capAt(10, 2).cap).toBe(3);
  });

  it('averages the last 5 minutes only', () => {
    measure(90);
    for (let m = 6; m <= 10; m++) {
      recordCpuReading(board, new Date(T0 + m * MIN), {
        idle: 450_000 + (m - 5) * 1000,
        total: m * 100_000,
      });
    }
    expect(readIdleCpu(board, T0 + 10 * MIN).percent).toBeCloseTo(1);
  });

  it('keeps executors.max, the board ceiling, the pacer and the memory floor', () => {
    measure(80);
    expect(capAt(5, 5)).toMatchObject({ cap: 5, winner: 'executors.max' });
    const inBand: BudgetStatus = {
      at: 'x',
      overridden: false,
      sevenDay: { name: 'sevenDay', utilization: 50, line: 50, ahead: 0, margin: 2, resetsAt: 'x' },
    };
    expect(capAt(5, 3, busy, inBand)).toMatchObject({ cap: 1, winner: 'pacer allowance' });
    expect(capAt(5, 3, { ...busy, availableBytes: GIB })).toMatchObject({
      cap: 0,
      winner: 'load headroom',
    });
    writeScaleCeiling(board, { max: 2, reason: 'x', since: 's', by: 'p' });
    expect(capAt(5, 3)).toMatchObject({ cap: 2, winner: 'board ceiling' });
  });

  it.each([
    ['no file', () => {}],
    ['a short window', () => measure(80, 0, 4)],
    ['a broken file', () => writeFileSync(path.join(board, CPU_READINGS_FILENAME), '{bad')],
    [
      'a broken entry',
      () => writeFileSync(path.join(board, CPU_READINGS_FILENAME), '{"readings":[null]}'),
    ],
    [
      'a gap in the readings',
      () => {
        measure(80, 0, 1);
        measure(80, 14, 15);
      },
    ],
    [
      'counters that went backwards',
      () => {
        measure(80);
        recordCpuReading(board, new Date(T0 + 6 * MIN), { idle: 10, total: 100 });
      },
    ],
    [
      'counters that did not move',
      () => {
        for (const m of [0, 5])
          recordCpuReading(board, new Date(T0 + m * MIN), { idle: 1, total: 2 });
      },
    ],
    ['a stale window', () => measure(80, -20, -15)],
    ['times that are not numbers', () => recordCpuReading(board, new Date(T0), {} as never)],
    ['no times', () => recordCpuReading(board, new Date(T0), undefined)],
  ])('starts nothing with %s', (_what, arrange) => {
    arrange();
    expect(capAt(6, 2)).toMatchObject({ cap: 2, idle: { percent: null } });
  });

  it('prints the idle percent and the limit', () => {
    expect(formatExecutorCap(capAt(0, 0))).toContain(
      'idle CPU not measured over 5 min yet, 15% needed',
    );
    measure(23);
    expect(formatExecutorCap(capAt(5, 0))).toContain('idle CPU 23.0% over 5 min, 15% needed');
  });

  it('reads the counters of this machine', () => {
    const t = systemCpuTimes();
    expect(t.total).toBeGreaterThan(t.idle);
  });
});

describe('watchdog report under the CPU limit', () => {
  const items = (minute: number) =>
    readComponentLiveness({
      boardDir: board,
      now: new Date(T0 + minute * MIN),
      config: {} as never,
      resources: () => busy,
      isAlive: () => true,
      env: {},
    }).filter((i) => i.id === 'executor-cap');

  beforeEach(() => {
    for (const [dir, id] of [
      ['inflight', 'AISDLC-1'],
      ['queue', 'AISDLC-2'],
    ] as const) {
      const manifest = {
        schemaVersion: 'v1',
        taskId: id,
        workerKind: 'in-session-agent',
        dispatchedAt: new Date(T0).toISOString(),
        spec: {},
      } as unknown as DispatchManifest;
      if (dir === 'queue') writeManifest(board, manifest);
      else {
        mkdirSync(path.join(board, dir), { recursive: true });
        writeFileSync(path.join(board, dir, `${id}.dispatch.json`), JSON.stringify(manifest));
      }
    }
  });

  it('reports waiting tasks with the idle percent when the cap equals the running count', () => {
    measure(8);
    expect(items(5)).toMatchObject([
      {
        since: null,
        detail:
          'cap 1 with 1 claimable of 1 queued (limited by load headroom: idle CPU 8.0% over 5 min, 15% needed)',
      },
    ]);
  });

  it('ages a filling window from when it is due to be full', () => {
    measure(80, 0, 1);
    expect(items(1)).toMatchObject([{ since: new Date(T0 + 5 * MIN).toISOString() }]);
  });

  it('is quiet when one more may start', () => {
    measure(80);
    expect(items(5)).toEqual([]);
  });
});
