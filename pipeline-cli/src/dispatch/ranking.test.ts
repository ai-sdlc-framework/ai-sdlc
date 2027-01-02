import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { PRIORITY_RANK } from '../hierarchy/brief.js';
import {
  claimNext,
  ensureBoardDirs,
  peekQueueOrder,
  rankingShadow,
  readQueuedManifest,
  requeueInflight,
  writeManifest,
} from './board.js';
import { ageBonus, compareRankKeys, readRankingMode, shadowLine } from './ranking.js';
import { reprioritizeQueued } from './reprioritize.js';
import { requeueFailed, snapshotFailedManifest } from './requeue.js';
import { resumeDone } from './resume.js';
import type { DispatchManifest } from './types.js';

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

function mkRepo(
  mode: string | null,
  tasks: { id: string; priority: string; deps?: string[] }[],
): string {
  const root = mkdtempSync(path.join(tmpdir(), 'ranking-'));
  roots.push(root);
  mkdirSync(path.join(root, 'backlog', 'tasks'), { recursive: true });
  mkdirSync(path.join(root, '.ai-sdlc'), { recursive: true });
  if (mode) writeFileSync(path.join(root, '.ai-sdlc', 'dispatch.yaml'), `ranking: ${mode}\n`);
  for (const t of tasks) {
    const deps = t.deps?.length
      ? `dependencies:\n${t.deps.map((d) => `  - ${d}`).join('\n')}\n`
      : '';
    writeFileSync(
      path.join(root, 'backlog', 'tasks', `${t.id.toLowerCase()} - t.md`),
      `---\nid: ${t.id}\ntitle: t\nstatus: To Do\npriority: ${t.priority}\n${deps}---\n`,
    );
  }
  // The task file `manifest` names; it lists no dependencies.
  writeFileSync(path.join(root, 'x.md'), '---\nid: X-1\ntitle: t\n---\n');
  return path.join(root, '.ai-sdlc', 'dispatch');
}

function manifest(taskId: string, o: Partial<DispatchManifest> = {}): DispatchManifest {
  return {
    schemaVersion: 'v1',
    taskId,
    branch: `ai-sdlc/${taskId.toLowerCase()}`,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'any',
    dispatchedAt: '2026-11-01T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'x.md', budgetMs: 1, verifyCommands: [] },
    ...o,
  } as DispatchManifest;
}

function enqueue(
  board: string,
  ms: Record<string, number>,
  o: Record<string, Partial<DispatchManifest>> = {},
) {
  ensureBoardDirs(board);
  for (const id of Object.keys(ms)) {
    const file = writeManifest(board, manifest(id, o[id]));
    utimesSync(file, ms[id] / 1000, ms[id] / 1000);
  }
}

const fixture = [
  { id: 'AISDLC-1', priority: 'low' },
  { id: 'AISDLC-2', priority: 'critical', deps: ['AISDLC-1'] },
  { id: 'AISDLC-3', priority: 'high' },
];

describe('effective-priority ranking', () => {
  it('claims a low leaf that unblocks a critical task before an unrelated high task', () => {
    const board = mkRepo('effective-priority', fixture);
    enqueue(
      board,
      { 'AISDLC-3': 1000, 'AISDLC-1': 2000 },
      { 'AISDLC-3': { priority: 1 }, 'AISDLC-1': { priority: 3 } },
    );
    const res = claimNext(board, 'claude-p-shell');
    expect(res.manifest?.taskId).toBe('AISDLC-1');
  });

  it('with no config file the board orders by the RFC-0062 tuple', () => {
    const board = mkRepo(null, [
      { id: 'AISDLC-1', priority: 'low' },
      { id: 'AISDLC-2', priority: 'critical', deps: ['AISDLC-1'] },
      { id: 'AISDLC-3', priority: 'high' },
      { id: 'AISDLC-4', priority: 'medium' },
      { id: 'AISDLC-5', priority: 'medium' },
      { id: 'AISDLC-6', priority: 'medium', deps: ['AISDLC-5'] },
      { id: 'AISDLC-7', priority: 'critical' },
    ]);
    // Enqueue order is the reverse of the expected claim order.
    enqueue(
      board,
      {
        'AISDLC-4': 1000,
        'AISDLC-5': 2000,
        'AISDLC-3': 3000,
        'AISDLC-1': 4000,
        'AISDLC-7': 5000,
      },
      { 'AISDLC-7': { wave: 1 } },
    );
    expect(peekQueueOrder(board).map((e) => e.taskId)).toEqual([
      'AISDLC-1',
      'AISDLC-3',
      'AISDLC-5',
      'AISDLC-4',
      'AISDLC-7',
    ]);
    expect(rankingShadow(board)).toBeUndefined();
  });

  it('ranking: legacy keeps wave, manifest priority, enqueue time', () => {
    const board = mkRepo('legacy', fixture);
    enqueue(
      board,
      { 'AISDLC-9': 1000, 'AISDLC-8': 2000, 'AISDLC-7': 3000, 'AISDLC-6': 4000 },
      {
        'AISDLC-9': { wave: 1, priority: 0 },
        'AISDLC-8': { priority: 2 },
        'AISDLC-7': { priority: 2 },
        'AISDLC-6': { priority: 1 },
      },
    );
    expect(peekQueueOrder(board).map((e) => e.taskId)).toEqual([
      'AISDLC-6',
      'AISDLC-8',
      'AISDLC-7',
      'AISDLC-9',
    ]);
  });

  it('legacy mode reports the divergence', () => {
    const board = mkRepo('legacy', fixture);
    enqueue(
      board,
      { 'AISDLC-3': 1000, 'AISDLC-1': 2000 },
      { 'AISDLC-3': { priority: 1 }, 'AISDLC-1': { priority: 3 } },
    );
    expect(peekQueueOrder(board).map((e) => e.taskId)).toEqual(['AISDLC-3', 'AISDLC-1']);
    expect(rankingShadow(board)).toBe(
      'ranking: diverges at position 1: legacy AISDLC-3, effective-priority AISDLC-1',
    );
  });

  it('ties order by critical path, then id; mtime never matters', () => {
    const tasks = [
      { id: 'AISDLC-10', priority: 'medium' },
      { id: 'AISDLC-11', priority: 'medium' },
      { id: 'AISDLC-12', priority: 'medium' },
      { id: 'AISDLC-13', priority: 'medium', deps: ['AISDLC-12'] },
    ];
    const orders = [
      { 'AISDLC-10': 1, 'AISDLC-11': 2, 'AISDLC-12': 3 },
      { 'AISDLC-10': 3, 'AISDLC-11': 2, 'AISDLC-12': 1 },
    ].map((m) => {
      const board = mkRepo('effective-priority', tasks);
      enqueue(board, Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v * 1e6])));
      return peekQueueOrder(board).map((e) => e.taskId);
    });
    expect(orders[0]).toEqual(['AISDLC-12', 'AISDLC-10', 'AISDLC-11']);
    expect(orders[1]).toEqual(orders[0]);
  });

  it('shadow line says identical when orders agree', () => {
    const board = mkRepo('legacy', [{ id: 'AISDLC-1', priority: 'high' }]);
    enqueue(board, { 'AISDLC-1': 1000 });
    expect(rankingShadow(board)).toBe('ranking: identical');
  });

  it('shadow is absent in effective-priority mode', () => {
    const board = mkRepo('effective-priority', []);
    expect(rankingShadow(board)).toBeUndefined();
  });
});

describe('ranking helpers', () => {
  it('PRIORITY_RANK covers all four levels with critical first', () => {
    expect(PRIORITY_RANK).toEqual({ critical: 0, high: 1, medium: 2, low: 3 });
  });

  it('critical sorts first in legacy mode', () => {
    const board = mkRepo('legacy', []);
    enqueue(
      board,
      { 'AISDLC-1': 1000, 'AISDLC-2': 2000 },
      {
        'AISDLC-1': { priority: PRIORITY_RANK.low },
        'AISDLC-2': { priority: PRIORITY_RANK.critical },
      },
    );
    expect(peekQueueOrder(board)[0].taskId).toBe('AISDLC-2');
  });

  it('age bonus clamps and orders ties before id', () => {
    const now = Date.parse('2027-01-01T00:00:00Z');
    expect(ageBonus(undefined, now)).toBe(0);
    expect(ageBonus('2026-12-25T00:00:00Z', now)).toBe(0);
    expect(ageBonus('2020-01-01T00:00:00Z', now)).toBe(1);
    const k = { wave: 0, effectivePriority: 2, criticalPathLength: 0, id: 'B' };
    expect(compareRankKeys({ ...k, ageBonus: 1 }, { ...k, ageBonus: 0, id: 'A' })).toBeLessThan(0);
    expect(compareRankKeys({ ...k, ageBonus: 0 }, { ...k, ageBonus: 0, id: 'A' })).toBeGreaterThan(
      0,
    );
  });

  it('readRankingMode tolerates bad config and no root', () => {
    expect(readRankingMode(undefined)).toBe('effective-priority');
    const board = mkRepo(null, []);
    const root = path.dirname(path.dirname(board));
    expect(readRankingMode(root)).toBe('effective-priority');
    for (const body of [': : [', '', 'other: 1\n', 'ranking: nonsense\n']) {
      writeFileSync(path.join(root, '.ai-sdlc', 'dispatch.yaml'), body);
      expect(readRankingMode(root)).toBe('effective-priority');
    }
  });

  it('shadowLine handles unequal lengths', () => {
    expect(shadowLine(['A'], ['A', 'B'])).toContain('legacy -');
  });
});

describe('reprioritize under effective-priority (AISDLC-1992)', () => {
  const order = (board: string) => peekQueueOrder(board).map((e) => e.taskId);
  const setup = () => {
    const board = mkRepo('effective-priority', [
      { id: 'AISDLC-1', priority: 'high' },
      { id: 'AISDLC-2', priority: 'low' },
    ]);
    enqueue(
      board,
      { 'AISDLC-1': 1_000, 'AISDLC-2': 2_000 },
      { 'AISDLC-2': { priority: 0 }, 'AISDLC-1': { priority: 3 } },
    );
    return board;
  };

  it('ignores a manifest number copied at enqueue', () => {
    expect(order(setup())).toEqual(['AISDLC-1', 'AISDLC-2']);
  });

  it('lists a task marked 0 before a high task of the same wave', () => {
    const board = setup();
    reprioritizeQueued(board, 'AISDLC-2', { priority: 0 });
    expect(order(board)).toEqual(['AISDLC-2', 'AISDLC-1']);
  });

  it('keeps the mark after a requeue and a resume', () => {
    const board = setup();
    reprioritizeQueued(board, 'AISDLC-2', { priority: 0 });
    const claim = () => claimNext(board, 'in-session-agent', () => new Date(), {}).manifest;
    const marked = { priority: 0, priorityPinned: true };

    expect(claim()?.taskId).toBe('AISDLC-2');
    expect(requeueInflight(board, 'AISDLC-2', 1)).toBe(true);
    expect(readQueuedManifest(board, 'AISDLC-2')).toMatchObject(marked);
    expect(order(board)[0]).toBe('AISDLC-2');

    const verdict = (dir: string, outcome: string) =>
      writeFileSync(
        path.join(board, dir, 'AISDLC-2.verdict.json'),
        JSON.stringify({ schemaVersion: 'v1', taskId: 'AISDLC-2', outcome }),
      );
    const inflight = path.join(board, 'inflight', 'AISDLC-2.dispatch.json');

    const failed = claim()!;
    snapshotFailedManifest(board, failed);
    verdict('failed', 'failed');
    rmSync(inflight);
    requeueFailed(board, 'AISDLC-2');
    expect(readQueuedManifest(board, 'AISDLC-2')).toMatchObject(marked);

    const done = claim()!;
    writeFileSync(path.join(board, 'done', 'AISDLC-2.manifest.json'), JSON.stringify(done));
    verdict('done', 'success');
    rmSync(inflight);
    resumeDone(board, 'AISDLC-2', { note: 'fix the review findings' }, { resumedBy: 'test' });
    expect(readQueuedManifest(board, 'AISDLC-2')).toMatchObject(marked);
    expect(order(board)[0]).toBe('AISDLC-2');
  });
});
