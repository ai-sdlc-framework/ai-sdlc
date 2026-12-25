import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readEscalationToAnswer, type WatchdogContext } from './handoff-readers.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const opened = vi.hoisted(() => [] as string[]);
vi.mock('node:fs', async (orig) => {
  const actual = await orig<typeof import('node:fs')>();
  return {
    ...actual,
    default: actual,
    readFileSync: ((...a: Parameters<typeof actual.readFileSync>) => {
      opened.push(String(a[0]));
      return actual.readFileSync(...a);
    }) as typeof actual.readFileSync,
  };
});

const AT = '2026-01-01T00:00:00.000Z';

describe('escalation files with an answered marker (AISDLC-1697)', () => {
  let root: string;
  let dir: string;
  const put = (name: string, body: string) => writeFileSync(path.join(dir, name), body);
  const esc = (taskId: string, over: Record<string, unknown> = {}) =>
    JSON.stringify({ taskId, createdAt: AT, ...over });
  const read = () =>
    readEscalationToAnswer({
      boardDir: path.join(root, 'board'),
      repoRoot: root,
      now: new Date(),
      isAlive: () => true,
    } as unknown as WatchdogContext);

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'esc-'));
    dir = path.join(root, 'board', 'escalations');
    mkdirSync(dir, { recursive: true });
    opened.length = 0;
  });
  afterEach(() => removeFixtureDir(root));

  it('does not open a file that has a marker', () => {
    put('AISDLC-1-1.json', esc('AISDLC-1'));
    put('AISDLC-1-1.answered', 'ruled\n');
    put('AISDLC-2-1.json', esc('AISDLC-2'));

    expect(read()).toEqual([{ id: 'AISDLC-2-1.json', since: AT, detail: 'AISDLC-2' }]);
    expect(opened).toContain(path.join(dir, 'AISDLC-2-1.json'));
    expect(opened).not.toContain(path.join(dir, 'AISDLC-1-1.json'));
  });

  it('keeps open, answeredAt and completed-task results, and leaves existing files as they were', () => {
    mkdirSync(path.join(root, 'backlog', 'completed'), { recursive: true });
    writeFileSync(path.join(root, 'backlog', 'completed', 'aisdlc-5 - done.md'), '');
    const files: Record<string, string> = {
      'AISDLC-3-1.json': esc('AISDLC-3'),
      'AISDLC-4-1.json': esc('AISDLC-4', { answeredAt: AT }),
      'AISDLC-5-1.json': esc('AISDLC-5'),
      'AISDLC-6-1.json': esc('AISDLC-6'),
      'AISDLC-6-1.answered': 'ruled\n',
    };
    for (const [name, body] of Object.entries(files)) put(name, body);

    expect(read().map((i) => i.id)).toEqual(['AISDLC-3-1.json']);
    for (const [name, body] of Object.entries(files)) {
      expect(readFileSync(path.join(dir, name), 'utf8')).toBe(body);
    }
    expect(existsSync(path.join(dir, 'AISDLC-4-1.answered'))).toBe(false);
  });
});

describe('failure escalations superseded by a successful retry (#3646)', () => {
  let root: string;
  let board: string;
  let dir: string;
  const put = (rel: string, body: unknown) => {
    const file = path.join(board, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  };
  const read = () =>
    readEscalationToAnswer({
      boardDir: board,
      repoRoot: root,
      now: new Date('2026-01-02T00:00:00.000Z'),
      isAlive: () => true,
    } as unknown as WatchdogContext);

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'esc-retry-'));
    board = path.join(root, '.ai-sdlc', 'dispatch');
    dir = path.join(board, 'escalations');
    mkdirSync(dir, { recursive: true });
  });
  afterEach(() => removeFixtureDir(root));

  it('supersedes the original failure after a draft PR retry succeeds, preserving the record and reason', () => {
    const escalation = {
      taskId: 'DEMO-42',
      createdAt: AT,
      message:
        'DEMO-42 failed (missing-manifest) and the dispatch session cannot unblock it: stuck',
      failureRecord: {
        taskId: 'DEMO-42',
        outcome: 'failed',
        cause: 'missing-manifest',
        completedAt: AT,
      },
    };
    put('escalations/DEMO-42-1.json', escalation);
    // The PR is still a draft awaiting review: no merged landing record and no completed task on main.
    put('landing/7.json', {
      pr: 7,
      kind: 'task',
      taskId: 'DEMO-42',
      owner: 'reconcile',
      state: 'pending',
      action: 'wait',
      lastActionAt: '2026-01-01T01:00:00.000Z',
      history: [],
    });
    expect(read().map((i) => i.id)).toEqual(['DEMO-42-1.json']);

    const completedAt = '2026-01-01T01:00:00.000Z';
    put('done/DEMO-42.verdict.json', {
      taskId: 'DEMO-42',
      outcome: 'success',
      prNumber: 7,
      completedAt,
    });

    expect(read()).toEqual([]);
    expect(read()).toEqual([]);
    const marker = readFileSync(path.join(dir, 'DEMO-42-1.answered'), 'utf8');
    expect(marker).toContain('DEMO-42');
    expect(marker).toContain('successful retry');
    expect(marker).toContain(completedAt);
    expect(marker).toContain(path.join('done', 'DEMO-42.verdict.json'));
    expect(JSON.parse(readFileSync(path.join(dir, 'DEMO-42-1.json'), 'utf8'))).toEqual(escalation);
  });

  it('keeps unrelated, ambiguous, later-failure and intervening-failure escalations open', () => {
    const failed = (taskId: string, completedAt: string) => ({
      taskId,
      outcome: 'failed',
      cause: 'missing-manifest',
      completedAt,
    });
    const message = (taskId: string) =>
      `${taskId} failed (missing-manifest) and the dispatch session cannot unblock it: stuck`;
    put('escalations/OTHER-1-1.json', {
      taskId: 'OTHER-1',
      createdAt: AT,
      message: message('OTHER-1'),
      failureRecord: failed('OTHER-1', AT),
    });
    put('done/OTHER-1.verdict.json', {
      taskId: 'OTHER-1',
      outcome: 'failed',
      completedAt: '2026-01-01T01:00:00.000Z',
    });
    put('escalations/SAME-1-1.json', {
      taskId: 'SAME-1',
      createdAt: AT,
      message: message('SAME-1'),
      failureRecord: failed('SAME-1', '2026-01-01T01:00:00.000Z'),
    });
    put('done/SAME-1.verdict.json', {
      taskId: 'SAME-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });
    put('escalations/NOFAIL-1-1.json', { taskId: 'NOFAIL-1', createdAt: AT });
    put('done/NOFAIL-1.verdict.json', {
      taskId: 'NOFAIL-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });
    put('escalations/NOTFAILED-1-1.json', {
      taskId: 'NOTFAILED-1',
      createdAt: AT,
      message: message('NOTFAILED-1'),
      failureRecord: { taskId: 'NOTFAILED-1', outcome: 'success', completedAt: AT },
    });
    put('done/NOTFAILED-1.verdict.json', {
      taskId: 'NOTFAILED-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });
    put('escalations/LATER-1-1.json', {
      taskId: 'LATER-1',
      createdAt: AT,
      message: message('LATER-1'),
      failureRecord: failed('LATER-1', '2026-01-01T02:00:00.000Z'),
    });
    put('done/LATER-1.verdict.json', {
      taskId: 'LATER-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });
    put('escalations/BETWEEN-1-1.json', {
      taskId: 'BETWEEN-1',
      createdAt: AT,
      message: message('BETWEEN-1'),
      failureRecord: failed('BETWEEN-1', AT),
    });
    put('escalations/BETWEEN-1-2.json', {
      taskId: 'BETWEEN-1',
      createdAt: '2026-01-01T00:30:00.000Z',
      message: message('BETWEEN-1'),
      failureRecord: failed('BETWEEN-1', '2026-01-01T00:30:00.000Z'),
    });
    put('done/BETWEEN-1.verdict.json', {
      taskId: 'BETWEEN-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });
    put('escalations/DISK-1-1.json', {
      taskId: 'DISK-1',
      createdAt: AT,
      message: message('DISK-1'),
      failureRecord: failed('DISK-1', AT),
    });
    put('failed/DISK-1.verdict.json', failed('DISK-1', '2026-01-01T00:30:00.000Z'));
    put('done/DISK-1.verdict.json', {
      taskId: 'DISK-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });

    expect(
      read()
        .map((i) => i.id)
        .sort(),
    ).toEqual(
      [
        'BETWEEN-1-1.json',
        'DISK-1-1.json',
        'LATER-1-1.json',
        'NOFAIL-1-1.json',
        'NOTFAILED-1-1.json',
        'OTHER-1-1.json',
        'SAME-1-1.json',
      ].sort(),
    );
    expect(existsSync(path.join(dir, 'BETWEEN-1-2.answered'))).toBe(true);
    expect(existsSync(path.join(dir, 'BETWEEN-1-1.answered'))).toBe(false);
    // A later read still keeps the earlier failure: the answered later escalation remains a link.
    expect(read().map((i) => i.id)).toContain('BETWEEN-1-1.json');
    expect(existsSync(path.join(dir, 'BETWEEN-1-1.answered'))).toBe(false);
  });

  it('keeps a question open even when it carries an earlier failure record and a retry succeeds', () => {
    put('escalations/QUESTION-1-1.json', {
      taskId: 'QUESTION-1',
      createdAt: AT,
      message:
        'QUESTION-1: dependency preflight refused; returned to the queue. waiting on OTHER-1',
      failureRecord: {
        taskId: 'QUESTION-1',
        outcome: 'failed',
        cause: 'missing-manifest',
        completedAt: AT,
      },
    });
    put('done/QUESTION-1.verdict.json', {
      taskId: 'QUESTION-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });

    expect(read().map((i) => i.id)).toEqual(['QUESTION-1-1.json']);
    expect(existsSync(path.join(dir, 'QUESTION-1-1.answered'))).toBe(false);
  });

  it('compares the success with lastSeenAt, the latest time the escalation was seen', () => {
    const failure = (taskId: string) => ({
      taskId,
      outcome: 'failed',
      cause: 'missing-manifest',
      completedAt: AT,
    });
    put('escalations/REOPEN-1-1.json', {
      taskId: 'REOPEN-1',
      createdAt: AT,
      lastSeenAt: '2026-01-01T02:00:00.000Z',
      message:
        'REOPEN-1 failed (missing-manifest) and the dispatch session cannot unblock it: stuck',
      failureRecord: failure('REOPEN-1'),
    });
    put('done/REOPEN-1.verdict.json', {
      taskId: 'REOPEN-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });
    put('escalations/SEEN-1-1.json', {
      taskId: 'SEEN-1',
      createdAt: AT,
      lastSeenAt: '2026-01-01T00:30:00.000Z',
      message: 'SEEN-1 failed (missing-manifest) and the dispatch session cannot unblock it: stuck',
      failureRecord: failure('SEEN-1'),
    });
    put('done/SEEN-1.verdict.json', {
      taskId: 'SEEN-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });

    expect(read().map((i) => i.id)).toEqual(['REOPEN-1-1.json']);
    expect(existsSync(path.join(dir, 'REOPEN-1-1.answered'))).toBe(false);
    expect(existsSync(path.join(dir, 'SEEN-1-1.answered'))).toBe(true);
  });

  it('leaves an escalation whose recorded outcome is blocked open after a later success', () => {
    put('escalations/BLOCKED-1-1.json', {
      taskId: 'BLOCKED-1',
      createdAt: AT,
      message: 'BLOCKED-1 failed (blocked) and the dispatch session cannot unblock it: waiting',
      failureRecord: {
        taskId: 'BLOCKED-1',
        outcome: 'blocked',
        cause: 'missing-manifest',
        completedAt: AT,
      },
    });
    put('done/BLOCKED-1.verdict.json', {
      taskId: 'BLOCKED-1',
      outcome: 'success',
      completedAt: '2026-01-01T01:00:00.000Z',
    });

    expect(read().map((i) => i.id)).toEqual(['BLOCKED-1-1.json']);
    expect(existsSync(path.join(dir, 'BLOCKED-1-1.answered'))).toBe(false);
  });
});
