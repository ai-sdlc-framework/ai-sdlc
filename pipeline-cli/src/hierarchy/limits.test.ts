import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LOG_LIMITS } from '@ai-sdlc/reference/log';
import { afterAll, describe, expect, it } from 'vitest';

import { DEFAULT_AGENT_TIMEOUT_MS } from '../harness-defaults.js';
import { VERIFY_SLOT_COUNT } from '../runtime/verify-slots.js';
import { DEFAULT_VERIFY_TIMEOUT_MS } from '../steps/verify-commands.js';
import { DEFAULT_FIVE_HOUR_MARGIN, DEFAULT_SEVEN_DAY_MARGIN } from './budget.js';
import { DISK_LIMITS, DISK_UNITS } from './disk-report.js';
import { DEFAULT_EXECUTORS_MAX } from './executor-cap.js';
import { DEFAULT_QUOTA_FLOOR } from './gh-calls.js';
import { readLimits, type LimitRow, type LimitsOptions } from './limits.js';
import { MIN_AVAILABLE_BYTES } from './preflight.js';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// The shared preset itself, which is outside this package's type check.
const { resolveMaxWorkers, sharedTestConfig } = (await import(
  new URL('../../../vitest.shared.mjs', import.meta.url).href
)) as {
  resolveMaxWorkers: (env: Record<string, string>) => number;
  sharedTestConfig: { testTimeout: number };
};

const GIB = 1024 ** 3;
const NOW = new Date('2026-12-24T12:00:00.000Z');
const roomy = () => ({ availableBytes: 16 * GIB, loadAvg1: 1, cpus: 8 });

function project(files: Record<string, unknown> = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'limits-'));
  dirs.push(root);
  const board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
  // 5 minutes of half idle CPU: one executor above the running ones may start
  const readings = [0, 300_000].map((ms) => ({
    at: NOW.getTime() - 300_000 + ms,
    idle: ms / 2,
    total: ms,
  }));
  for (const [name, content] of Object.entries({ 'cpu-readings.json': { readings }, ...files })) {
    const file = path.join(board, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return { root, board, home: path.join(root, 'home') };
}

function read(p: ReturnType<typeof project>, opts: LimitsOptions = {}) {
  const { rows } = readLimits(
    { projectRoot: p.root },
    {
      home: p.home,
      now: NOW,
      resources: roomy,
      ...opts,
      // verify slots count per host; the project's own directory stands in for it
      env: { AI_SDLC_VERIFY_SLOTS_ROOT: p.board, ...opts.env },
    },
  );
  const by = new Map(rows.map((r) => [r.name, r]));
  return { rows, row: (name: string): LimitRow => by.get(name)! };
}

const NAMES = [
  'executors.max',
  'board ceiling',
  'pacer allowance',
  'load headroom',
  'executor cap',
  'idle CPU',
  'load against cores',
  'available memory floor',
  'resourceGate',
  ...Object.keys(DISK_LIMITS).map((k) => `disk.${k}`),
  'log.maxAgeDays',
  'log.maxDirBytes',
  'log.maxFileBytes',
  'vitest workers',
  'verify slots',
  'test timeout',
  'verify timeout',
  'agent timeout',
  'budget pacer 7d',
  'budget pacer 5h',
  'github quota floor',
  'warning.diskFree',
  'warning.memoryWithSwap',
  'warning.load',
  'warning.processLaunches',
  'warning.launchdJobSilent',
];

const usage = (utilization: number) => {
  const window = (hours: number) => ({
    utilization,
    resetsAt: new Date(NOW.getTime() + hours * 3_600_000).toISOString(),
  });
  const sample = { at: NOW.toISOString(), fiveHour: window(1), sevenDay: window(120) };
  return { available: true, sample, samples: [sample] };
};

describe('the limits of a project that uses the defaults', () => {
  const p = project();
  const { rows, row } = read(p);

  it('has every row, each with a source and what happens', () => {
    expect(rows.map((r) => r.name)).toEqual(NAMES);
    for (const r of rows) {
      expect(r.source, r.name).toBe('code');
      expect(r.sourceName, r.name).not.toBe('');
      expect(r.whenReached, r.name).not.toBe('');
    }
  });

  it('gives the constant that enforces each code limit', () => {
    const expected: Record<string, number | boolean> = {
      'executors.max': DEFAULT_EXECUTORS_MAX,
      'available memory floor': MIN_AVAILABLE_BYTES,
      resourceGate: false,
      'log.maxAgeDays': LOG_LIMITS.maxAgeDays,
      'log.maxDirBytes': LOG_LIMITS.maxDirBytes,
      'log.maxFileBytes': LOG_LIMITS.maxFileBytes,
      'vitest workers': resolveMaxWorkers({}),
      'verify slots': VERIFY_SLOT_COUNT,
      'test timeout': sharedTestConfig.testTimeout,
      'verify timeout': DEFAULT_VERIFY_TIMEOUT_MS,
      'agent timeout': DEFAULT_AGENT_TIMEOUT_MS,
      'budget pacer 7d': DEFAULT_SEVEN_DAY_MARGIN,
      'budget pacer 5h': DEFAULT_FIVE_HOUR_MARGIN,
      'github quota floor': DEFAULT_QUOTA_FLOOR,
    };
    for (const [key, limit] of Object.entries(DISK_LIMITS)) expected[`disk.${key}`] = limit;
    for (const [name, value] of Object.entries(expected)) {
      expect(row(name).value, name).toBe(value);
      expect(row(name).default, name).toBe(value);
    }
    for (const key of Object.keys(DISK_LIMITS) as (keyof typeof DISK_LIMITS)[]) {
      expect(row(`disk.${key}`).unit).toBe(DISK_UNITS[key]);
    }
  });

  it('says what is not measured instead of showing 0', () => {
    const unmeasured = rows.filter((r) => !r.measured);
    for (const r of unmeasured) expect(r.current, r.name).toBeNull();
    for (const name of [
      'disk.worktreeCount',
      'log.maxDirBytes',
      'test timeout',
      'budget pacer 7d',
      'github quota floor',
    ]) {
      expect(row(name).measured, name).toBe(false);
    }
    expect(row('verify slots')).toMatchObject({ measured: true, current: 0 });
    expect(row('executor cap')).toMatchObject({ value: 1, limitedBy: 'load headroom' });
    expect(row('idle CPU')).toMatchObject({ value: 15, current: 50, measured: true });
    expect(row('load headroom').detail).toBe('idle CPU 50.0% over 5 min, 15% needed');
  });
});

describe('a budget override', () => {
  it('marks only the windows it exempts', () => {
    const sample = usage(90);
    const p = project({
      'usage.json': sample,
      'budget-override.json': { sevenDay: sample.sample.sevenDay.resetsAt },
    });
    const { row } = read(p);
    expect(row('budget pacer 7d').detail).toContain('override active');
    expect(row('budget pacer 5h').detail).not.toContain('override active');
  });
});

describe('the limits of a project that overrides them', () => {
  const p = project({
    'config.json': {
      executors: { max: 5 },
      budget: { marginPoints: 4, fiveHourMarginPoints: 20 },
    },
    'scale.json': { max: 2, reason: 'quiet night', since: '', by: 'op' },
    'usage.json': usage(1),
    'disk-report.json': {
      measuredAt: NOW.toISOString(),
      partial: true,
      metrics: [{ key: 'worktreeCount', value: 7 }],
      oldProcesses: [],
      prunableVersions: [],
    },
    'gh-calls.jsonl': `${JSON.stringify({
      at: NOW.toISOString(),
      argv: ['api', 'x'],
      resource: 'core',
      remaining: 4000,
    })}\n`,
    'verify-slots/slot-0/pid': String(process.pid),
  });
  const logs = path.join(p.root, 'logs');
  mkdirSync(logs);
  writeFileSync(path.join(logs, 'control-service-2026-12-22.jsonl'), 'abc\n');
  writeFileSync(path.join(logs, 'pipeline-cli-2026-12-24.jsonl'), 'abcdefg\n');

  it('names the file or the env variable each value came from', () => {
    const { row } = read(p, {
      env: {
        AI_SDLC_VITEST_MAX_WORKERS: '7',
        AI_SDLC_GH_QUOTA_FLOOR: '50',
        AI_SDLC_LOG_DIR: logs,
      },
    });
    expect(row('executors.max')).toMatchObject({ value: 5, source: 'file', default: 3 });
    expect(row('board ceiling')).toMatchObject({ value: 2, source: 'file', detail: 'quiet night' });
    expect(row('executor cap')).toMatchObject({ value: 1, limitedBy: 'load headroom' });
    expect(row('budget pacer 7d')).toMatchObject({ value: 4, source: 'file', measured: true });
    expect(row('budget pacer 5h')).toMatchObject({ value: 20, source: 'file' });
    expect(row('vitest workers')).toMatchObject({ value: 7, source: 'env' });
    expect(row('github quota floor')).toMatchObject({ value: 50, source: 'env', current: 4000 });
    expect(row('disk.worktreeCount')).toMatchObject({ current: 7, measured: true });
    expect(row('disk.worktreeCount').detail).toContain('lower bound');
    expect(row('log.maxAgeDays').current).toBe(2);
    expect(row('log.maxDirBytes').current).toBe(12);
    expect(row('log.maxFileBytes').current).toBe(8);
    expect(row('verify slots').current).toBe(1);
  });

  it('reads executors.max from the environment first', () => {
    const { row } = read(p, { env: { AI_SDLC_EXECUTORS_MAX: '9' } });
    expect(row('executors.max')).toMatchObject({
      value: 9,
      source: 'env',
      sourceName: 'AI_SDLC_EXECUTORS_MAX',
    });
  });
});

describe('a cap of 0', () => {
  it.each([
    ['the memory floor', { availableBytes: GIB, loadAvg1: 0, cpus: 8 }, 'memory'],
    ['an unmeasured CPU', { availableBytes: null, loadAvg1: 0, cpus: 8 }, '15% needed'],
  ])('names the load headroom for %s', (_what, resources, detail) => {
    const p = project({ 'cpu-readings.json': { readings: [] } });
    const { row } = read(p, { resources: () => resources });
    expect(row('executor cap')).toMatchObject({ value: 0, limitedBy: 'load headroom' });
    expect(row('load headroom').value).toBe(0);
    expect(row('load headroom').detail).toContain(detail);
  });

  it('names the pacer allowance over the budget line', () => {
    const { row } = read(project({ 'usage.json': usage(99) }));
    expect(row('executor cap')).toMatchObject({ value: 0, limitedBy: 'pacer allowance' });
    expect(row('pacer allowance')).toMatchObject({ value: 0 });
    expect(row('pacer allowance').detail).toContain('sevenDay');
  });

  it('keeps a row for a machine that cannot be measured', () => {
    const { row } = read(project(), {
      resources: () => {
        throw new Error('no vm_stat');
      },
    });
    expect(row('load headroom')).toMatchObject({ value: null });
    expect(row('available memory floor')).toMatchObject({ measured: false, current: null });
  });
});
