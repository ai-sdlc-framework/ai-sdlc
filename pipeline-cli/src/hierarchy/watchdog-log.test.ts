/** AISDLC-1931: a run reads each log once and only its end, the log is bounded, slow runs are named. */

import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  slowRuns,
  trimWatchdogLog,
  watchdogLogLines,
  WATCHDOG_LOG_LIMIT_BYTES,
} from './watchdog-log.js';
import { formatWatchdogStatus, runWatchdogLocked, type WatchdogDeps } from './watchdog.js';
import { consecutiveFailures } from './watchdog-repairs.js';
import { runComponentRestarts, type ComponentActuators } from './watchdog-restarts.js';
import type { HierarchyDeps } from './types.js';

const io = vi.hoisted(() => ({
  /** Bytes read through a descriptor, per file. */
  bytes: new Map<string, number>(),
  /** Whole-file reads and directory listings, by path. */
  whole: [] as string[],
  listed: [] as string[],
}));

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const fds = new Map<number, string>();
  return {
    ...fs,
    openSync: (...a: Parameters<typeof fs.openSync>) => {
      const fd = fs.openSync(...a);
      fds.set(fd, String(a[0]));
      return fd;
    },
    readSync: (fd: number, ...a: unknown[]) => {
      const n = (fs.readSync as (...x: unknown[]) => number)(fd, ...a);
      const file = fds.get(fd)!;
      io.bytes.set(file, (io.bytes.get(file) ?? 0) + n);
      return n;
    },
    readFileSync: (...a: Parameters<typeof fs.readFileSync>) => {
      io.whole.push(String(a[0]));
      return fs.readFileSync(...a);
    },
    readdirSync: (...a: Parameters<typeof fs.readdirSync>) => {
      io.listed.push(String(a[0]));
      return fs.readdirSync(...a);
    },
  };
});

const NOW = new Date('2026-12-29T12:00:00.000Z');
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;
const MB = 1024 * 1024;

let root: string;
let board: string;
let log: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'wd-log-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  log = path.join(board, 'watchdog.jsonl');
  mkdirSync(board, { recursive: true });
  io.bytes.clear();
  io.whole.length = 0;
  io.listed.length = 0;
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (rel: string, body: unknown): void => {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
};

/** Run lines, as the watchdog writes them, of at least `bytes` in all. */
const filler = (bytes: number, durationMs = 100): string => {
  const line = JSON.stringify({ at: ago(HOUR), durationMs, pad: 'x'.repeat(1000) }) + '\n';
  return line.repeat(Math.ceil(bytes / line.length));
};

const repair = (item: string, result: string, at: string): string =>
  JSON.stringify({
    repairAttempt: {
      at,
      repair: 'requeue-claim',
      row: 'claim-to-verdict',
      item,
      action: 'x',
      result,
    },
  }) + '\n';

const restart = (result: string, at: string, component = 'scheduler'): string =>
  JSON.stringify({ componentRestart: { at, component, evidence: 'dead', result } }) + '\n';

const deps = (): WatchdogDeps => ({
  now: () => NOW,
  env: { HOME: root, AI_SDLC_LOG_DIR: path.join(root, 'logs') },
  sendToPlanner: () => '1-test',
});

describe('a run over a board with long logs', () => {
  function fixture(): string[] {
    for (let i = 0; i < 2000; i++) put(`backlog/completed/aisdlc-${i} - done.md`, '');
    for (let pr = 1; pr <= 400; pr++) {
      put(`.ai-sdlc/dispatch/landing/${pr}.json`, {
        pr,
        state: 'merged',
        action: 'none',
        kind: 'task',
        taskId: `AISDLC-${pr}`,
        headBranch: `ai-sdlc/aisdlc-${pr}`,
        history: [],
      });
    }
    for (const id of ['AISDLC-9001', 'AISDLC-9002']) {
      put(`.ai-sdlc/dispatch/failed/${id}.verdict.json`, {
        taskId: id,
        outcome: 'failed',
        completedAt: ago(2 * HOUR),
      });
      put(`.ai-sdlc/dispatch/failed/${id}.manifest.json`, { taskId: id });
    }
    const big = filler(10 * MB);
    const logs = ['watchdog.jsonl', 'gh-calls.jsonl', 'tick-log.jsonl'].map((n) => {
      put(`.ai-sdlc/dispatch/${n}`, big);
      return path.join(board, n);
    });
    return logs;
  }

  it('reads each growing log at most once and only its tail', async () => {
    const logs = fixture();
    const sizes = new Map(logs.map((f) => [f, statSync(f).size]));
    const hierarchy = {
      boardDir: board,
      cwd: root,
      env: {},
      now: () => NOW,
      run: () => ({ status: 1, stdout: '', stderr: '' }),
      log: () => {},
    } as unknown as HierarchyDeps;
    await runComponentRestarts(hierarchy, {} as ComponentActuators, {
      hostName: () => undefined,
      webhook: () => undefined,
      judgmentDown: () => undefined,
    });
    runWatchdogLocked(board, deps());

    for (const file of logs) {
      expect(io.whole).not.toContain(file);
      expect(io.bytes.get(file)).toBeGreaterThan(0);
      expect(io.bytes.get(file)).toBeLessThan(sizes.get(file)!);
    }
    // Its own end, and then only the line the run appended.
    expect(io.bytes.get(log)).toBeLessThan(WATCHDOG_LOG_LIMIT_BYTES + 10_000);
    // The escalation and merge-to-landed rows each list the completed tasks at most once.
    const completed = path.join(root, 'backlog', 'completed');
    expect(io.listed.filter((d) => d === completed).length).toBeLessThanOrEqual(2);
    expect(statSync(log).size).toBeLessThan(WATCHDOG_LOG_LIMIT_BYTES);

    // The errors of a failure already looked up are not read again.
    io.bytes.clear();
    runWatchdogLocked(board, deps());
    expect(io.bytes.get(path.join(board, 'gh-calls.jsonl'))).toBeUndefined();
    expect(io.bytes.get(path.join(board, 'tick-log.jsonl'))).toBeUndefined();
  });

  it('keeps the quoted error of the run before', () => {
    put('backlog/completed/.keep', '');
    put('.ai-sdlc/dispatch/failed/AISDLC-9001.verdict.json', {
      taskId: 'AISDLC-9001',
      outcome: 'failed',
      completedAt: ago(2 * HOUR),
    });
    put('.ai-sdlc/dispatch/failed/AISDLC-9001.manifest.json', {});
    put(
      '.ai-sdlc/dispatch/tick-log.jsonl',
      JSON.stringify({ startedAt: ago(3 * HOUR), event: 'aborted', taskId: 'AISDLC-9001' }) + '\n',
    );
    const detail = (): string | undefined => {
      const r = runWatchdogLocked(board, deps());
      return 'overlap' in r
        ? undefined
        : r.rows.find((x) => x.id === 'failed-verdict')?.pending[0]?.detail;
    };
    const first = detail();
    expect(first).toContain('last error:');
    rmSync(path.join(board, 'tick-log.jsonl'));
    expect(detail()).toBe(first);
  });
});

describe('the log limit', () => {
  it('trims the log and still finds a repair and an escalation inside their retry window', async () => {
    const failed = ['AISDLC-1', 'AISDLC-1', 'AISDLC-1']
      .map((i) => repair(i, 'failed', ago(HOUR)))
      .join('');
    writeFileSync(
      log,
      filler(100_000) +
        repair('OLD-GONE', 'failed', ago(48 * HOUR)) +
        repair('AISDLC-2', 'failed', ago(48 * HOUR)) +
        failed +
        repair('AISDLC-1', 'skipped', ago(HOUR)) +
        restart('restarted', ago(3 * HOUR)) +
        restart('restarted', ago(2 * HOUR)) +
        restart('escalated', ago(HOUR)) +
        restart('recovered', ago(50 * HOUR), 'webhook') +
        filler(WATCHDOG_LOG_LIMIT_BYTES - 50_000),
    );
    // A lookup before the trim, then an append, as in a run.
    expect(consecutiveFailures(board, 'requeue-claim', 'AISDLC-1')).toBe(3);
    appendFileSync(log, repair('AISDLC-3', 'failed', ago(0)));

    trimWatchdogLog(board, NOW, new Set(['AISDLC-2']));

    expect(statSync(log).size).toBeLessThan(WATCHDOG_LOG_LIMIT_BYTES);
    expect(consecutiveFailures(board, 'requeue-claim', 'AISDLC-1')).toBe(3);
    expect(consecutiveFailures(board, 'requeue-claim', 'AISDLC-2')).toBe(1);
    expect(consecutiveFailures(board, 'requeue-claim', 'AISDLC-3')).toBe(1);
    expect(consecutiveFailures(board, 'requeue-claim', 'OLD-GONE')).toBe(0);
    expect(readFileSync(log, 'utf8')).toContain('"recovered"');

    const lines = watchdogLogLines(board).filter((l) => l.includes('"scheduler"'));
    expect(lines).toHaveLength(3);
  });

  it('leaves a log under the limit, and a missing one, alone', () => {
    trimWatchdogLog(board, NOW, new Set());
    expect(watchdogLogLines(board)).toEqual([]);
    writeFileSync(log, 'a\nhalf');
    trimWatchdogLog(board, NOW, new Set());
    expect(readFileSync(log, 'utf8')).toBe('a\nhalf');
    expect(watchdogLogLines(board)).toEqual(['a']);
    appendFileSync(log, ' line\n');
    expect(watchdogLogLines(board)).toEqual(['a', 'half line']);
  });
});

describe('status and slow runs', () => {
  const runs = (slow: number, fast: number): void => {
    const line = (durationMs: number): string => JSON.stringify({ at: ago(0), durationMs }) + '\n';
    writeFileSync(log, line(100).repeat(30) + line(8_000).repeat(slow) + line(900).repeat(fast));
    put('.ai-sdlc/dispatch/watchdog-report.json', { startedAt: ago(0), openGaps: 0, rows: [] });
  };

  it('names slow runs when most recent runs are over 5 seconds', () => {
    runs(12, 8);
    expect(formatWatchdogStatus(board, NOW)).toContain(
      'watchdog slow: 12 of the last 20 runs took over 5s (median 8.0s)',
    );
  });

  it('says nothing when half or fewer are slow', () => {
    runs(10, 10);
    expect(slowRuns(board)).toBeUndefined();
    expect(formatWatchdogStatus(board, NOW).join('\n')).not.toContain('slow');
    rmSync(log);
    expect(slowRuns(board)).toBeUndefined();
  });
});
