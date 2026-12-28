import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runPlaybook, type PlaybookDeps } from '../hierarchy/playbook.js';
import { claimNext, collectVerdicts, writeManifest } from './board.js';
import { completeTask } from './complete.js';
import {
  isWaitingForMain,
  itemsLine,
  runRedMainTick,
  writeRedMain,
  listParkedRedMain,
  type RedMainCheck,
} from './red-main.js';
import type { DispatchManifest } from './types.js';

const SHA = 'baeab969d'.padEnd(40, '0');
const GREEN = 'c'.repeat(40);
const COMMAND = 'pnpm format:check';
const ITEMS = ['.ai-sdlc/decisions/evidence/DEC-0596.json'];
const now = () => new Date('2026-12-25T01:00:00Z');
const check = (passed: boolean, startedAt = '2026-12-25T02:00:00Z'): RedMainCheck => ({
  command: COMMAND,
  sha: GREEN,
  passed,
  startedAt,
});

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'red-main-'));
});
afterEach(() => removeFixtureDir(board));

const manifest = (taskId: string): DispatchManifest => ({
  schemaVersion: 'v1',
  taskId,
  branch: `ai-sdlc/${taskId.toLowerCase()}-x`,
  worktree: `.worktrees/${taskId.toLowerCase()}`,
  baseSha: SHA,
  workerKind: 'any',
  dispatchedAt: '2026-12-25T00:00:00Z',
  dispatchedBy: 'test',
  spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: [COMMAND] },
});

function park(taskId: string, items = ITEMS, over: { decisionIds?: string[] } = {}) {
  writeManifest(board, manifest(taskId));
  claimNext(board, 'in-session-agent', now, { workerId: 'executor-a' });
  writeRedMain(board, {
    schemaVersion: 'v1',
    taskId,
    command: COMMAND,
    items,
    mainSha: SHA,
    detectedAt: now().toISOString(),
  });
  return completeTask(board, {
    taskId,
    outcome: 'failed',
    workerId: 'executor-a',
    now,
    ...over,
  });
}

const tick = (checks: RedMainCheck[] = [], sent: string[] = [], fail = false) =>
  runRedMainTick({
    boardDir: board,
    now,
    checks,
    notifyPlanner: (t) => {
      if (fail) throw new Error('no planner');
      sent.push(t);
    },
  });

const names = (dir: string) =>
  existsSync(path.join(board, dir)) ? readdirSync(path.join(board, dir)) : [];

describe('completing a task that is red on main', () => {
  it('writes a parked verdict, names no decision and leaves the playbook nothing to escalate', async () => {
    const result = park('AISDLC-1', ITEMS, { decisionIds: ['DEC-0647'] });
    expect(result.verdict).toMatchObject({ outcome: 'blocked', cause: 'waiting-for-main' });
    expect(result.verdict.decisionIds).toBeUndefined();
    expect(result.verdict.notes).toContain('waiting for main');
    expect(result.verdict.notes).toContain(SHA.slice(0, 9));
    expect(result.verdict.notes).toContain(ITEMS[0]);
    expect(names('blocked')).toEqual(['AISDLC-1.dispatch.json']);
    expect(names('inflight')).toEqual([]);
    const parked = JSON.parse(
      readFileSync(path.join(board, 'blocked', 'AISDLC-1.dispatch.json'), 'utf-8'),
    ) as DispatchManifest;
    expect(parked.block?.reason).toBe('waiting for main');
    expect(parked.iterationsAttempted).toBeUndefined();
    expect(parked.retryCount).toBeUndefined();
    expect(isWaitingForMain(board, 'AISDLC-1')).toBe(true);

    const outcome = await runPlaybook(collectVerdicts(board)[0]!, {
      emit: () => {},
      workerId: 'dispatch',
    } as unknown as PlaybookDeps);
    expect(outcome.escalation).toBeUndefined();
  });

  it('refuses the cause without a record, and drops a stale record on success', () => {
    writeManifest(board, manifest('AISDLC-2'));
    claimNext(board, 'in-session-agent', now, { workerId: 'executor-a' });
    const base = { taskId: 'AISDLC-2', workerId: 'executor-a' };
    expect(() =>
      completeTask(board, { ...base, outcome: 'blocked', cause: 'waiting-for-main' }),
    ).toThrow(/no red-main record/);
    writeRedMain(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-2',
      command: COMMAND,
      items: ITEMS,
      mainSha: SHA,
      detectedAt: now().toISOString(),
    });
    completeTask(board, { ...base, outcome: 'success', now });
    expect(names('red-main')).toEqual([]);
  });
});

describe('the tick', () => {
  it('tells the planner once per cause and retries an undelivered line', () => {
    park('AISDLC-1');
    park('AISDLC-2');
    expect(tick([], [], true)).toMatchObject({ notified: 0, waiting: true });
    const sent: string[] = [];
    tick([], sent);
    tick([], sent);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(ITEMS[0]);
    park('AISDLC-3', ['other.md']);
    tick([], sent);
    expect(sent).toHaveLength(2);
  });

  it('keeps waiting while main is red, then re-enters each task once with the rebase note', () => {
    park('AISDLC-1');
    expect(tick([check(false)]).reentered).toEqual([]);
    const passed = [check(true)];
    expect(tick(passed)).toMatchObject({ reentered: ['AISDLC-1'], waiting: false });
    expect(tick(passed).reentered).toEqual([]);
    expect(names('queue')).toEqual(['AISDLC-1.dispatch.json']);
    const queued = JSON.parse(
      readFileSync(path.join(board, 'queue', 'AISDLC-1.dispatch.json'), 'utf-8'),
    ) as DispatchManifest;
    expect(queued.block).toBeUndefined();
    expect(queued.resume).toMatchObject({ developerRound: true, rebaseOntoMain: true });
    expect(queued.resume?.note).toContain('Rebase and rerun');
    expect(collectVerdicts(board)).toEqual([]);
  });

  it('releases a task once none of its items fails, though the command is still red', () => {
    park('AISDLC-1');
    const sent: string[] = [];
    tick([], sent);
    const checks = [{ ...check(false), items: ['other.md'] }];
    expect(tick(checks, sent)).toMatchObject({ reentered: ['AISDLC-1'], waiting: false });
    const queued = JSON.parse(
      readFileSync(path.join(board, 'queue', 'AISDLC-1.dispatch.json'), 'utf-8'),
    ) as DispatchManifest;
    expect(queued.resume?.note).toContain('still fails there on other items');
    expect(queued.resume?.note).not.toContain('green again');
    // The released cause is new when it comes back.
    rmSync(path.join(board, 'queue', 'AISDLC-1.dispatch.json'));
    park('AISDLC-2');
    tick([], sent);
    expect(sent).toHaveLength(2);
  });

  it('keeps a task parked while one of its items fails, and when the run cannot be read', () => {
    park('AISDLC-1', ['a.md', 'b.md']);
    expect(tick([{ ...check(false), items: ['b.md', 'other.md'] }]).reentered).toEqual([]);
    expect(tick([check(false)])).toMatchObject({ reentered: [], waiting: true });
    expect(listParkedRedMain(board)[0]?.mainSha).toBe(GREEN);
  });

  it('keeps a task parked while the file or suite of its test fails as a whole', () => {
    park('AISDLC-1', ['a.test.ts > suite > t']);
    for (const item of ['a.test.ts', 'a.test.ts > suite']) {
      expect(tick([{ ...check(false), items: [item] }]).reentered).toEqual([]);
    }
  });

  it('judges two tasks of one command by their own items', () => {
    park('AISDLC-1', ['a.md']);
    park('AISDLC-2', ['b.md']);
    const sent: string[] = [];
    tick([], sent);
    const checks = [{ ...check(false), items: ['b.md'] }];
    expect(tick(checks, sent)).toMatchObject({ reentered: ['AISDLC-1'], waiting: true });
    expect(listParkedRedMain(board).map((r) => r.taskId)).toEqual(['AISDLC-2']);
    // The cause still waiting is not reported again.
    expect(sent).toHaveLength(2);
  });

  it('leaves a manifest someone else holds', () => {
    park('AISDLC-1');
    const file = path.join(board, 'blocked', 'AISDLC-1.dispatch.json');
    const held = JSON.parse(readFileSync(file, 'utf-8')) as DispatchManifest;
    held.block!.reason = 'planner hold';
    writeManifest(board, manifest('AISDLC-9'));
    writeFileSync(file, JSON.stringify(held));
    expect(tick([check(true)]).reentered).toEqual([]);
    expect(names('blocked')).toEqual(['AISDLC-1.dispatch.json']);
  });

  it('does not judge a task parked after the finished job started', () => {
    park('AISDLC-1');
    const sent: string[] = [];
    tick([], sent);
    expect(tick([check(true, '2026-12-25T00:30:00Z')], sent).reentered).toEqual([]);
    expect(listParkedRedMain(board)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('reports the next red of a command once a check of it has passed', () => {
    const sent: string[] = [];
    park('AISDLC-1');
    tick([], sent);
    tick([check(true)], sent);
    // The re-entered task leaves the queue, so the next claim is the new one.
    rmSync(path.join(board, 'queue', 'AISDLC-1.dispatch.json'));
    park('AISDLC-2');
    tick([], sent);
    expect(sent).toHaveLength(2);
  });

  it('bounds the planner line', () => {
    expect(
      itemsLine(
        Array.from({ length: 100 }, () => 'x'.repeat(50)),
        120,
      ),
    ).toMatch(/\(\+98 more\)$/);
  });
});
