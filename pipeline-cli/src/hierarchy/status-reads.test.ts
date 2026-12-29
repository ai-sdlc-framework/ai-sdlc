/** AISDLC-1781: one `status` run reads the board, the backlog graph and the gh call log once. */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const counts = vi.hoisted(() => ({ listBoard: 0, graph: 0, ghLog: 0, landing: 0 }));
const boardFails = vi.hoisted(() => ({ value: false }));

vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const readFileSync = ((file: unknown, ...rest: unknown[]) => {
    if (String(file).endsWith('gh-calls.jsonl')) counts.ghLog++;
    if (/[\\/]landing[\\/]\d+\.json$/.test(String(file))) counts.landing++;
    return (real.readFileSync as (...a: unknown[]) => unknown)(file, ...rest);
  }) as typeof real.readFileSync;
  return { ...real, default: { ...real, readFileSync }, readFileSync };
});

vi.mock('../deps/dependency-graph.js', async (original) => {
  const real = await original<typeof import('../deps/dependency-graph.js')>();
  return {
    ...real,
    buildDependencyGraph: (...a: Parameters<typeof real.buildDependencyGraph>) => {
      counts.graph++;
      return real.buildDependencyGraph(...a);
    },
  };
});

vi.mock('../dispatch/board.js', async (original) => {
  const real = await original<typeof import('../dispatch/board.js')>();
  return {
    ...real,
    listBoard: (...a: Parameters<typeof real.listBoard>) => {
      counts.listBoard++;
      if (boardFails.value) throw new Error('unreadable board');
      return real.listBoard(...a);
    },
  };
});

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { callsPerSession, ghCallsPath, ledgerQuota, readGhCalls } from './gh-calls.js';
import { writeRoster } from './roster.js';
import { hierarchyStatus } from './status.js';
import type { HierarchyDeps } from './types.js';

const NOW = new Date('2026-12-26T12:00:00.000Z');

let tmp: string;
let board: string;
let deps: HierarchyDeps;

function put(file: string, body: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
}

function task(id: string, extra = ''): void {
  put(
    path.join(tmp, 'backlog', 'tasks', `${id.toLowerCase()} - fixture.md`),
    `---\nid: ${id}\ntitle: fixture\nstatus: To Do\n${extra}---\n\n## Description\n\nx\n`,
  );
}

function manifest(sub: string, taskId: string, extra: object): void {
  put(path.join(board, sub, `${taskId}.dispatch.json`), {
    schemaVersion: 'v1',
    taskId,
    workerKind: 'any',
    dispatchedAt: '2026-12-26T10:00:00.000Z',
    ...extra,
  });
}

function landing(pr: number, extra: object): void {
  put(path.join(board, 'landing', `${pr}.json`), {
    pr,
    taskId: `AISDLC-${pr}`,
    kind: 'task',
    owner: 'unowned',
    action: 'wait',
    state: 'ci-pending',
    history: [],
    ...extra,
  });
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'status-reads-'));
  board = path.join(tmp, '.ai-sdlc', 'dispatch');
  mkdirSync(path.join(tmp, 'sessions'), { recursive: true });
  writeRoster(board, { schemaVersion: 'v1', sessions: [] });

  task('AISDLC-1');
  task('AISDLC-2', 'dependencies:\n  - AISDLC-1\n');
  manifest('queue', 'AISDLC-10', {
    after: ['AISDLC-1'],
    noClaimBefore: '2026-12-26T13:00:00.000Z',
  });
  manifest('blocked', 'AISDLC-11', { block: { reason: 'needs a ruling' } });
  landing(7, {});
  landing(8, { landed: '2026-12-20T00:00:00.000Z' });
  put(path.join(board, 'failed', 'AISDLC-12.verdict.json'), {
    taskId: 'AISDLC-12',
    outcome: 'failed',
    prNumber: 7,
    signedAt: '2026-12-26T11:00:00.000Z',
    completedAt: '2026-12-26T11:00:00.000Z',
  });
  const call = (at: string) => JSON.stringify({ at, session: 'planner', args: 'pr view' });
  put(
    ghCallsPath(board),
    `${call('2026-12-01T00:00:00.000Z')}\n${call('2026-12-26T11:30:00.000Z')}\n`,
  );

  deps = {
    run: () => ({ status: 0, stdout: '', stderr: '' }),
    boardDir: board,
    cwd: tmp,
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    env: {},
    now: () => NOW,
    sleep: async () => {},
    log: () => {},
    attach: () => 0,
    claudeBin: 'claude',
    pollAttempts: 1,
    pollIntervalMs: 1,
  };
  Object.assign(counts, { listBoard: 0, graph: 0, ghLog: 0, landing: 0 });
  boardFails.value = false;
});

afterEach(() => {
  removeFixtureDir(tmp);
});

describe('one status run', () => {
  it('calls listBoard once, builds the graph once, reads the gh log and each record once', () => {
    hierarchyStatus(deps);
    expect(counts).toEqual({ listBoard: 1, graph: 1, ghLog: 1, landing: 2 });
  });

  it('reports the same board as before', () => {
    const result = hierarchyStatus(deps);
    expect(result.blocked).toEqual([{ taskId: 'AISDLC-11', reason: 'needs a ruling' }]);
    expect(result.waiting).toEqual([
      { taskId: 'AISDLC-10', resumeAfter: '2026-12-26T13:00:00.000Z' },
    ]);
    expect(result.held).toEqual([{ taskId: 'AISDLC-10', dependency: 'AISDLC-1', class: 'absent' }]);
    expect(result.unbriefedWaiting).toEqual([
      { taskId: 'AISDLC-2', waitsOn: [{ id: 'AISDLC-1', missing: false }] },
    ]);
    expect(result.stuck?.map((s) => [s.pr, s.taskId, s.ageMinutes])).toEqual([
      [7, 'AISDLC-12', 60],
    ]);
    expect(result.unowned).toBe(1);
    expect(result.prTable).toHaveLength(2);
    expect(result.ghCallsPerHour).toEqual({ planner: 1 });
    // The expired line is still pruned from the log.
    expect(readFileSync(ghCallsPath(board), 'utf-8').trim().split('\n')).toHaveLength(1);
  });

  it('gives the counts and quota of the whole call log when it reads only the end (AISDLC-1838)', () => {
    const at = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
    const line = (min: number, extra: object = {}) =>
      JSON.stringify({ at: at(min), session: 'planner', argv: ['pr', 'view'], exit: 0, ...extra });
    const reset = Math.floor(NOW.getTime() / 1000) + 600;
    const old = Array.from({ length: 5000 }, (_, i) => line(9000 - i));
    put(
      ghCallsPath(board),
      `${[...old, line(30, { quota: { core: { remaining: 500, reset } } }), line(20), line(10, { argv: ['api', 'x'] })].join('\n')}\n`,
    );
    const whole = readGhCalls(ghCallsPath(board));
    const result = hierarchyStatus(deps);
    expect(result.ghCallsPerHour).toEqual(callsPerSession(whole, NOW));
    expect(result.quota).toEqual(ledgerQuota(whole, NOW));
    expect(result.quota).toEqual({ core: 499 });
  });

  it('keeps the rest of the report when the board cannot be listed', () => {
    boardFails.value = true;
    const result = hierarchyStatus(deps);
    expect(result.blocked).toBeUndefined();
    expect(result.stuck).toBeUndefined();
    expect(result.prTable).toHaveLength(2);
  });
});
