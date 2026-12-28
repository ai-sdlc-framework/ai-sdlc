/** AISDLC-1846: a queued task with an open pull request is claimed before new work. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { claimNext, peekQueueOrder, writeManifest } from './board.js';
import type { DispatchManifest } from './types.js';

let root: string;
let board: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'open-pr-order-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(path.join(board, 'landing'), { recursive: true });
});
afterEach(() => removeFixtureDir(root));

function queue(taskId: string, extra: Partial<DispatchManifest> = {}): void {
  writeManifest(board, {
    schemaVersion: 'v1',
    taskId,
    branch: `ai-sdlc/${taskId.toLowerCase()}`,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'any',
    dispatchedAt: '2026-05-20T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'x.md', verifyCommands: ['pnpm build'] },
    ...extra,
  });
}

function landing(pr: number, extra: Record<string, unknown>): void {
  writeFileSync(path.join(board, 'landing', `${pr}.json`), JSON.stringify({ pr, ...extra }));
}

const resume = (prNumber: number): DispatchManifest['resume'] => ({
  note: 'again',
  prNumber,
  resumedAt: '2026-05-20T10:00:00.000Z',
  resumedBy: 'test',
});

const order = (): string[] => peekQueueOrder(board).map((e) => e.taskId);

describe.each(['legacy', 'effective-priority'])('open pull request first, %s ranking', (mode) => {
  beforeEach(() => {
    writeFileSync(path.join(root, '.ai-sdlc', 'dispatch.yaml'), `ranking: ${mode}\n`);
  });

  it.each([
    ['a resumed pull request', { resume: resume(5) }],
    ['a fixed pull request', { fixesPr: 5 }],
  ])('claims a task with %s before a more urgent new task (AC3)', (_name, extra) => {
    queue('T-1', { priority: 0, wave: 0 });
    queue('T-2', { priority: 3, wave: 1, ...extra });
    expect(order()).toEqual(['T-2', 'T-1']);
    const claim = claimNext(board, 'in-session-agent', undefined, { workerId: 'one' });
    expect(claim.claimed && claim.manifest?.taskId).toBe('T-2');
  });

  it('finds the pull request of a plain re-queued task in landing/ (AC3)', () => {
    queue('T-1', { priority: 0 });
    queue('T-2', { priority: 3 });
    landing(5, { kind: 'task', taskId: 'T-2' });
    expect(order()).toEqual(['T-2', 'T-1']);
  });

  it('gives a landed, closed or filing pull request no precedence', () => {
    queue('T-1', { priority: 0 });
    queue('T-2', { priority: 3, resume: resume(5) });
    queue('T-3', { priority: 3 });
    queue('T-4', { priority: 3 });
    landing(5, { kind: 'task', taskId: 'T-2', landed: '2026-05-20T11:00:00.000Z' });
    landing(6, { kind: 'task', taskId: 'T-3', closedUnlanded: '2026-05-20T11:00:00.000Z' });
    landing(7, { kind: 'docs', taskId: 'T-4' });
    writeFileSync(path.join(board, 'landing', '8.json'), 'not json');
    expect(order()[0]).toBe('T-1');
  });

  it('never claims a held, blocked or ineligible task for having a pull request (AC4)', () => {
    queue('T-1', { priority: 3 });
    queue('T-2', {
      resume: resume(5),
      ruling: { text: 'hold', until: 'T-9', at: '2026-05-20T10:00:00.000Z' },
    });
    queue('T-3', { resume: resume(6), blockedBy: 'DEC-1' });
    queue('T-4', { resume: resume(7), after: ['T-9'] });
    queue('T-5', { resume: resume(8), noClaimBefore: '2999-01-01T00:00:00.000Z' });
    expect(order()).toEqual(['T-1']);
    const claim = claimNext(board, 'in-session-agent');
    expect(claim.claimed && claim.manifest?.taskId).toBe('T-1');
    expect(claimNext(board, 'in-session-agent').claimed).toBe(false);
  });
});
