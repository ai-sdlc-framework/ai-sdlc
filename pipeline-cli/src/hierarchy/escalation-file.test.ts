import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPlannerNotifier } from './planner-notify.js';
import { closeEscalationFiles, notifyEscalation, writeEscalationFile } from './escalation-file.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'escalation-'));
  mkdirSync(path.join(board, 'failed'), { recursive: true });
});
afterEach(() => removeFixtureDir(board));

const now = new Date('2026-10-23T01:02:03Z');
const ok = (stdout: string) => ({ status: 0, stdout, stderr: '' });

describe('writeEscalationFile', () => {
  it('records the failure record, the log tail and the PR check summary', () => {
    const notes = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    writeFileSync(
      path.join(board, 'failed', 'AISDLC-9.diagnostic.json'),
      JSON.stringify({ taskId: 'AISDLC-9', outcome: 'failed', notes, prNumber: 77 }),
    );
    const calls: string[][] = [];
    const { file } = writeEscalationFile({
      boardDir: board,
      taskId: 'AISDLC-9',
      message: 'unknown shape',
      now,
      run: (f, args) => {
        calls.push([f, ...args]);
        return ok('build\tpass\nlint\tfail\n');
      },
    });
    const body = JSON.parse(readFileSync(file, 'utf-8'));
    expect(body.failureRecord.outcome).toBe('failed');
    expect(body.logTail).toHaveLength(20);
    expect(body.logTail.at(-1)).toBe('line 30');
    expect(body.prCheckSummary).toEqual(['build\tpass', 'lint\tfail']);
    expect(body.message).toBe('unknown shape');
    expect(calls).toEqual([['gh', 'pr', 'checks', '77']]);
  });

  it('writes empty sections when the board holds no record, and refuses a bad id', () => {
    const { file } = writeEscalationFile({
      boardDir: board,
      taskId: 'AISDLC-10',
      message: 'm',
      now,
      run: () => ok(''),
    });
    const body = JSON.parse(readFileSync(file, 'utf-8'));
    expect(body).toMatchObject({ failureRecord: null, logTail: [], prCheckSummary: [] });
    expect(() =>
      writeEscalationFile({
        boardDir: board,
        taskId: '../x',
        message: 'm',
        now,
        run: () => ok(''),
      }),
    ).toThrow(/not a valid task id/);
  });

  it('falls back to a verdict file and tolerates an unreadable record', () => {
    writeFileSync(path.join(board, 'failed', 'AISDLC-11.diagnostic.json'), '{broken');
    mkdirSync(path.join(board, 'done'), { recursive: true });
    writeFileSync(
      path.join(board, 'done', 'AISDLC-11.verdict.json'),
      JSON.stringify({ outcome: 'success' }),
    );
    const { file } = writeEscalationFile({
      boardDir: board,
      taskId: 'AISDLC-11',
      message: 'm',
      now,
      run: () => ok(''),
    });
    expect(JSON.parse(readFileSync(file, 'utf-8')).failureRecord).toEqual({ outcome: 'success' });
  });
});

describe('writeEscalationFile idempotence (AISDLC-1200)', () => {
  const go = (at: Date, message = 'stuck') =>
    writeEscalationFile({
      boardDir: board,
      taskId: 'AISDLC-12',
      message,
      now: at,
      run: () => ok(''),
    });
  const count = () => readdirSync(path.join(board, 'escalations')).length;

  it('writes one file for repeated calls and returns its path', () => {
    const first = go(now);
    for (let i = 1; i <= 5; i++)
      expect(go(new Date(now.getTime() + i * 60_000)).file).toBe(first.file);
    expect(count()).toBe(1);
  });

  it('writes a new file for a different message or head', () => {
    go(now);
    go(new Date(now.getTime() + 1000), 'other');
    expect(count()).toBe(2);
    writeFileSync(
      path.join(board, 'failed', 'AISDLC-12.diagnostic.json'),
      JSON.stringify({ outcome: 'failed' }),
    );
    go(new Date(now.getTime() + 2000));
    expect(count()).toBe(3);
    go(new Date(now.getTime() + 3000));
    expect(count()).toBe(3);
  });

  it('adds no second file while the first is open, however old, and writes one once it is answered (AISDLC-1551)', () => {
    const old = go(new Date(now.getTime() - 30 * 24 * 3600_000));
    expect(go(now).file).toBe(old.file);
    expect(count()).toBe(1);
    writeFileSync(old.file.replace(/\.json$/, '.answered'), '');
    const fresh = go(now);
    expect(fresh.file).not.toBe(old.file);
    expect(JSON.parse(readFileSync(fresh.file, 'utf-8')).createdAt).toBe(now.toISOString());
  });

  it('ignores unreadable and unrelated files', () => {
    mkdirSync(path.join(board, 'escalations'), { recursive: true });
    writeFileSync(
      path.join(board, 'escalations', `AISDLC-12-${now.getTime() - 1}.json`),
      '{broken',
    );
    writeFileSync(path.join(board, 'escalations', '.notified.json'), '{}');
    go(now);
    expect(count()).toBe(3);
  });
});

describe('writeEscalationFile unclassified folding (AISDLC-1655)', () => {
  const msg = (text: string, sender = 'executor-a') =>
    `unclassified message from ${sender}: ${text}`;
  const go = (minute: number, message: string, taskId = 'AISDLC-20') =>
    writeEscalationFile({
      boardDir: board,
      taskId,
      message,
      now: new Date(now.getTime() + minute * 60_000),
      run: () => ok(''),
    });
  const files = () => readdirSync(path.join(board, 'escalations'));
  const read = (file: string) => JSON.parse(readFileSync(file, 'utf-8'));
  const texts = ['one', 'two', 'three', 'four', 'five'];

  it('keeps one file with a count, the first createdAt and the latest text', () => {
    const results = texts.map((t, i) => go(i, msg(t)));
    expect(files()).toHaveLength(1);
    expect(results.map((r) => r.quiet ?? false)).toEqual([false, true, true, true, true]);
    expect(read(results[0]!.file)).toMatchObject({
      count: 5,
      createdAt: now.toISOString(),
      lastSeenAt: new Date(now.getTime() + 4 * 60_000).toISOString(),
      message: msg('one'),
      latestMessage: msg('five'),
    });
  });

  it('folds across a changed failure record and announces again after the window', () => {
    const { file } = go(0, msg('one'));
    writeFileSync(
      path.join(board, 'failed', 'AISDLC-20.diagnostic.json'),
      JSON.stringify({ outcome: 'failed' }),
    );
    expect(go(61, msg('two'))).toEqual({ file, quiet: false });
    expect(go(62, msg('three'))).toEqual({ file, quiet: true });
    expect(read(file).count).toBe(3);
  });

  it('keeps one file per sender', () => {
    texts.forEach((t, i) => go(i, msg(t, i % 2 ? 'executor-b' : 'executor-a')));
    expect(files()).toHaveLength(2);
  });

  it('opens a new file once the open one is answered, by marker or answeredAt', () => {
    const first = go(0, msg('one')).file;
    writeFileSync(first.replace(/\.json$/, '.answered'), '');
    const second = go(1, msg('two'));
    expect(second.file).not.toBe(first);
    expect(second.quiet).toBeUndefined();
    writeFileSync(
      second.file,
      JSON.stringify({ ...read(second.file), answeredAt: now.toISOString() }),
    );
    expect(go(2, msg('three')).file).not.toBe(second.file);
    expect(read(first).count).toBe(1);
  });

  it('dedupes only identical text when there is no task id', () => {
    go(0, msg('one'), 'UNKNOWN');
    go(1, msg('one'), 'UNKNOWN');
    expect(files()).toHaveLength(1);
    go(2, msg('two'), 'UNKNOWN');
    expect(files()).toHaveLength(2);
  });
});

describe('notifyEscalation (AISDLC-1190)', () => {
  it('sends one line, not a repeat within the hour, and again after it', () => {
    mkdirSync(path.join(board, 'escalations'), { recursive: true });
    const notify = vi.fn();
    const go = (at: Date, msg = 'stuck') =>
      notifyEscalation(board, 'TICK-1', msg, 'f.json', at, notify);
    expect(go(now)).toBe(true);
    expect(go(new Date(now.getTime() + 60_000))).toBe(false);
    expect(go(new Date(now.getTime() + 60_000), 'other')).toBe(true);
    expect(go(new Date(now.getTime() + 61 * 60_000))).toBe(true);
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify.mock.calls[0]![0]).toContain('TICK-1');
  });

  it('does not record a failed send', () => {
    mkdirSync(path.join(board, 'escalations'), { recursive: true });
    const bad = vi.fn(() => {
      throw new Error('no planner');
    });
    expect(notifyEscalation(board, 'T', 'm', 'f', now, bad)).toBe(false);
    const good = vi.fn();
    expect(notifyEscalation(board, 'T', 'm', 'f', now, good)).toBe(true);
  });

  it('delivers through the planner socket path and never the pane', () => {
    mkdirSync(path.join(board, 'escalations'), { recursive: true });
    writeFileSync(
      path.join(board, 'hierarchy.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        sessions: [
          {
            role: 'planner',
            name: 'planner',
            tmuxSession: 'planner',
            tmuxWindow: 'planner',
            model: 'opus',
            permissionMode: 'default',
            startedAt: '2026-11-01T00:00:00Z',
            status: 'running',
            paneId: '',
            pid: 4242,
            project: 'p',
          },
        ],
      }),
    );
    const sock = vi.fn();
    const pane = vi.fn();
    const notify = createPlannerNotifier(board, vi.fn() as never, pane, sock, () => true);
    expect(notifyEscalation(board, 'T', 'm', 'f.json', now, notify)).toBe(true);
    expect(sock.mock.calls[0]![0]).toBe('uds:/tmp/cc-socks/4242.sock');
    expect(sock.mock.calls[0]![1]).toContain('Escalation for T');
    expect(pane).not.toHaveBeenCalled();
  });
});

describe('closeEscalationFiles and the planner (AISDLC-1831)', () => {
  const put = (name: string, message: string) => {
    mkdirSync(path.join(board, 'escalations'), { recursive: true });
    writeFileSync(path.join(board, 'escalations', `${name}.json`), JSON.stringify({ message }));
  };
  const markers = () =>
    readdirSync(path.join(board, 'escalations'))
      .filter((f) => f.endsWith('.answered'))
      .sort();

  it('closes the newest UNKNOWN file from the planner and keeps one from an executor', () => {
    put('UNKNOWN-1000', 'unclassified message from executor-alpha: help');
    put('UNKNOWN-2000', 'unclassified message from planner: wrong directory');
    const dry = closeEscalationFiles(board, now, { dryRun: true });
    expect(dry.closed.map((c) => c.file)).toEqual(['UNKNOWN-2000.json']);
    expect(markers()).toEqual([]);
    expect(closeEscalationFiles(board, now).closed).toEqual(dry.closed);
    expect(markers()).toEqual(['UNKNOWN-2000.answered']);
  });

  it('knows the planner by its roster name, and keeps files of other kinds', () => {
    writeFileSync(
      path.join(board, 'hierarchy.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        sessions: [
          {
            role: 'planner',
            name: 'proj-planner',
            pid: 1,
            startedAt: now.toISOString(),
            status: 'running',
          },
        ],
      }),
    );
    put('UNKNOWN-1000', 'message from proj-planner failed in the dispatch host: boom');
    put('UNKNOWN-2000', 'unclassified message from proj-planner: wrong directory');
    put('AISDLC-1-1000', 'unclassified message from proj-planner: about a task');
    expect(closeEscalationFiles(board, now).closed.map((c) => c.file)).toEqual([
      'UNKNOWN-2000.json',
    ]);
  });

  it('still knows the default planner name when the roster is unreadable', () => {
    writeFileSync(path.join(board, 'hierarchy.json'), '{');
    put('UNKNOWN-1000', 'unclassified message from planner: hello');
    expect(closeEscalationFiles(board, now).closed).toHaveLength(1);
  });
});
