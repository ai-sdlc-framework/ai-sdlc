/** The executor cap on the tick log line (AISDLC-1779). */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import type { BudgetStatus } from './budget.js';
import { executorCap, type ExecutorCap } from './executor-cap.js';
import { writeScaleCeiling } from './scale.js';
import { createTickTimer, lastTickLine, TICK_LOG_FILE } from './tick-log.js';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'tick-log-'));
});
afterEach(() => removeFixtureDir(board));

const NOW = Date.parse('2026-12-27T12:00:00.000Z');

function logged(c: ExecutorCap) {
  const timer = createTickTimer(board);
  timer.cap(c);
  timer.finish(0);
  return lastTickLine(board);
}

describe('tick log executor cap (AISDLC-1779)', () => {
  it('names executors.max', () => {
    expect(logged(executorCap(board, NOW))).toMatchObject({
      cap: 3,
      limitedBy: 'executors.max',
    });
  });

  it('names the board ceiling', () => {
    writeScaleCeiling(board, {
      max: 2,
      reason: 'test',
      since: new Date(NOW).toISOString(),
      by: 'test',
    });
    expect(logged(executorCap(board, NOW))).toMatchObject({
      cap: 2,
      limitedBy: 'board ceiling',
    });
  });

  it('names the pacer allowance', () => {
    const budget = { sevenDay: { name: '7d', ahead: 10, margin: 1 } } as unknown as BudgetStatus;
    expect(logged(executorCap(board, NOW, {}, budget))).toMatchObject({
      cap: 0,
      limitedBy: 'pacer allowance',
    });
  });

  it('names the load headroom', () => {
    const resources = { availableBytes: null, loadAvg1: 0, cpus: 4 };
    const c = executorCap(board, NOW, {}, undefined, { resources, live: 1 });
    expect(logged(c)).toMatchObject({ cap: 1, limitedBy: 'load headroom' });
  });

  it('keeps the first cap of the tick', () => {
    const timer = createTickTimer(board);
    const first = executorCap(board, NOW);
    timer.cap(first);
    timer.cap({ ...first, cap: 1, winner: 'load headroom' });
    timer.finish(0);
    expect(lastTickLine(board)).toMatchObject({ cap: 3, limitedBy: 'executors.max' });
  });

  it('reads an old line without the fields', () => {
    const old = { event: 'tick', startedAt: new Date(NOW).toISOString(), exitCode: 0 };
    writeFileSync(path.join(board, TICK_LOG_FILE), JSON.stringify(old) + '\n');
    const line = lastTickLine(board);
    expect(line).toEqual(old);
    expect(line?.cap).toBeUndefined();
    expect(line?.limitedBy).toBeUndefined();
  });
});
