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

import {
  closeStaleTickFiles,
  recordTickFailure,
  recordTickRecovered,
  TICK_ESCALATION_THRESHOLD,
} from './tick-failures.js';
import { createTickTimer, lastTickLine, runningTickStep } from './tick-log.js';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'tick-failures-'));
});
afterEach(() => rmSync(board, { recursive: true, force: true }));

const cause = (n: number) => ({
  message: `failure ${n}`,
  stderr: `err ${n}`,
  stdoutTail: 'x'.repeat(5000),
  durationSec: String(n * 7),
});
const at = (n: number) => new Date(Date.UTC(2026, 11, 12, 0, n));
const files = () => {
  const d = path.join(board, 'escalations');
  return existsSync(d) ? readdirSync(d).sort() : [];
};
const jsonFiles = () => files().filter((f) => f.endsWith('.json'));

describe('one open tick record (AISDLC-1577)', () => {
  it('five failing ticks with different durations leave one file with count 5', () => {
    const opened: boolean[] = [];
    for (let i = 1; i <= 5; i++) opened.push(recordTickFailure(board, cause(i), at(i)).opened);
    expect(opened).toEqual([false, false, true, false, false]);
    expect(jsonFiles()).toHaveLength(1);
    const body = JSON.parse(
      readFileSync(path.join(board, 'escalations', jsonFiles()[0] as string), 'utf-8'),
    );
    expect(body.taskId).toBe('TICK');
    expect(body.tickFailures).toMatchObject({
      count: 5,
      firstAt: at(1).toISOString(),
      lastAt: at(5).toISOString(),
    });
    expect(body.tickFailures.lastCause.message).toBe('failure 5');
    expect(body.tickFailures.lastCause.stderr).toBe('err 5');
    expect(body.tickFailures.lastCause.stdoutTail).toHaveLength(2000);
    expect(body.message).toContain('5 in a row');
  });

  it('two failures then a success leave no escalation file', () => {
    for (let i = 1; i < TICK_ESCALATION_THRESHOLD; i++) recordTickFailure(board, cause(i), at(i));
    expect(recordTickRecovered(board, at(9))).toEqual({ failures: 2 });
    expect(files()).toEqual([]);
    // the streak restarted: two more failures still open nothing
    recordTickFailure(board, cause(1), at(10));
    expect(recordTickFailure(board, cause(2), at(11)).opened).toBe(false);
  });

  it('three failures then a success leave one file, answered with the recovery reason', () => {
    for (let i = 1; i <= 3; i++) recordTickFailure(board, cause(i), at(i));
    const r = recordTickRecovered(board, at(9));
    expect(r.failures).toBe(3);
    expect(files()).toHaveLength(2);
    const marker = files().find((f) => f.endsWith('.answered')) as string;
    expect(readFileSync(path.join(board, 'escalations', marker), 'utf-8').trim()).toBe(
      `ticks recovered at ${at(9).toISOString()} after 3 failures`,
    );
    // a new failure after the recovery starts a fresh count
    expect(recordTickFailure(board, cause(1), at(12))).toMatchObject({ count: 1, opened: false });
  });

  it('a recovery with no failures does nothing', () => {
    expect(recordTickRecovered(board, at(1))).toEqual({ failures: 0 });
  });

  it('a record file removed by hand is not an error on recovery', () => {
    for (let i = 1; i <= 3; i++) recordTickFailure(board, cause(i), at(i));
    rmSync(path.join(board, 'escalations', jsonFiles()[0] as string));
    expect(recordTickRecovered(board, at(9))).toEqual({ failures: 3 });
  });
});

describe('one-off close of old TICK files (AISDLC-1577)', () => {
  const seed = () => {
    const dir = path.join(board, 'escalations');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'TICK-1.json'), '{"taskId":"TICK","message":"a"}');
    writeFileSync(path.join(dir, 'TICK-2.json'), '{"taskId":"TICK","message":"b"}');
    writeFileSync(path.join(dir, 'TICK-3.json'), 'not json');
    writeFileSync(path.join(dir, 'TICK-4.json'), '{"answeredAt":"2026-12-01T00:00:00Z"}');
    writeFileSync(path.join(dir, 'TICK-5.json'), '{}');
    writeFileSync(path.join(dir, 'TICK-5.answered'), 'by hand');
    writeFileSync(path.join(dir, 'AISDLC-9-1.json'), '{"taskId":"AISDLC-9"}');
    return dir;
  };

  it('marks unanswered TICK files answered only when the latest tick succeeded', () => {
    const dir = seed();
    expect(closeStaleTickFiles(board, at(1)).closed).toBe(0); // no tick yet
    const failed = createTickTimer(board);
    failed.finish(1);
    expect(closeStaleTickFiles(board, at(1))).toMatchObject({ closed: 0 });
    expect(existsSync(path.join(dir, 'TICK-1.answered'))).toBe(false);
    const ok = createTickTimer(board);
    ok.finish(0);
    expect(closeStaleTickFiles(board, at(2))).toEqual({ closed: 3 });
    for (const n of [1, 2, 3]) expect(existsSync(path.join(dir, `TICK-${n}.answered`))).toBe(true);
    expect(existsSync(path.join(dir, 'TICK-4.answered'))).toBe(false);
    expect(readFileSync(path.join(dir, 'TICK-5.answered'), 'utf-8')).toBe('by hand');
    expect(existsSync(path.join(dir, 'AISDLC-9-1.answered'))).toBe(false);
    expect(existsSync(path.join(dir, 'TICK-1.json'))).toBe(true); // never deleted
    expect(closeStaleTickFiles(board, at(3)).closed).toBe(0); // idempotent
  });

  it('a board with no escalations closes nothing', () => {
    createTickTimer(board).finish(0);
    expect(closeStaleTickFiles(board, at(1))).toEqual({ closed: 0 });
  });
});

describe('tick log (AISDLC-1577)', () => {
  it('records start, duration, exit code and each step, sync or async, even when a step throws', async () => {
    let t = 1000;
    const timer = createTickTimer(board, () => (t += 10));
    const a = timer.timed('a', (x: number) => x + 1);
    const b = timer.timed('b', async () => 'ok');
    const c = timer.timed('c', async () => {
      throw new Error('c failed');
    });
    const d = timer.timed('d', () => {
      throw new Error('d failed');
    });
    expect(a(1)).toBe(2);
    expect(await b()).toBe('ok');
    await expect(c()).rejects.toThrow('c failed');
    expect(() => d()).toThrow('d failed');
    timer.note('upkeep line');
    expect(runningTickStep(board)).toBe('d');
    timer.finish(1);
    const last = lastTickLine(board)!;
    expect(last).toMatchObject({ event: 'tick', exitCode: 1, failedStep: 'd' });
    expect(Object.keys(last.steps!)).toEqual(['a', 'b', 'c', 'd']);
    expect(last.durationMs).toBeGreaterThan(0);
    expect(runningTickStep(board)).toBeUndefined();
    const text = readFileSync(path.join(board, 'tick-log.jsonl'), 'utf-8');
    expect(text).toContain('"event":"upkeep"');
  });

  it('a tick that never finished is logged as aborted by the next tick, naming its step', () => {
    const first = createTickTimer(board);
    first.timed('listPrs', () => 1)();
    // the host aborts the tick here: no finish
    expect(runningTickStep(board)).toBe('listPrs');
    const second = createTickTimer(board);
    second.finish(0);
    const lines = readFileSync(path.join(board, 'tick-log.jsonl'), 'utf-8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    expect(lines[0]).toMatchObject({ event: 'aborted', failedStep: 'listPrs', exitCode: 1 });
    expect(lines[1]).toMatchObject({ event: 'tick', exitCode: 0 });
  });

  it("times nested parts without double counting and restores the parent's name (AISDLC-1681)", async () => {
    let t = 0;
    const timer = createTickTimer(board, () => t);
    await timer.part('outer', async () => {
      t += 5;
      timer.part('inner', () => {
        t += 20;
        expect(runningTickStep(board)).toBe('inner');
      });
      expect(runningTickStep(board)).toBe('outer');
      t += 1;
    });
    timer.finish(0);
    const last = lastTickLine(board)!;
    expect(last.steps).toEqual({ inner: 20, outer: 6 });
    expect(last.durationMs).toBe(26);
  });

  it('an aborted tick names the part that was running (AISDLC-1681)', () => {
    const first = createTickTimer(board);
    void first.part('flowKpis', () => new Promise<void>(() => undefined));
    createTickTimer(board).finish(0);
    const aborted = readFileSync(path.join(board, 'tick-log.jsonl'), 'utf-8').split('\n')[0]!;
    expect(JSON.parse(aborted)).toMatchObject({ event: 'aborted', failedStep: 'flowKpis' });
  });

  it('an unreadable running marker and a torn log line are skipped', () => {
    writeFileSync(path.join(board, 'tick-running.json'), '{bad');
    createTickTimer(board).finish(0);
    writeFileSync(path.join(board, 'tick-log.jsonl'), '{"event":"tick","exitCode":0}\n{torn\n');
    expect(lastTickLine(board)).toMatchObject({ exitCode: 0 });
    expect(lastTickLine(path.join(board, 'missing'))).toBeUndefined();
  });
});

describe('a successful tick closes older TICK files (AISDLC-1711)', () => {
  it('marks unanswered files from before it, with no manual command', () => {
    const dir = path.join(board, 'escalations');
    mkdirSync(dir, { recursive: true });
    const old = `TICK-${at(0).getTime()}`;
    const later = `TICK-${at(20).getTime()}`;
    for (const name of [old, later, 'AISDLC-9-1']) {
      writeFileSync(path.join(dir, `${name}.json`), '{}');
    }
    expect(recordTickRecovered(board, at(5))).toEqual({ failures: 0, staleClosed: 1 });
    expect(readFileSync(path.join(dir, `${old}.answered`), 'utf-8')).toContain('ticks recovered');
    expect(existsSync(path.join(dir, `${later}.answered`))).toBe(false);
    expect(existsSync(path.join(dir, 'AISDLC-9-1.answered'))).toBe(false);
    expect(recordTickRecovered(board, at(6))).toEqual({ failures: 0 });
  });
});
