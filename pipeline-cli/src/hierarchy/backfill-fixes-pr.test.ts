import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runDispatchCli } from '../cli/dispatch.js';
import { checkEligibility, loadEligibilityContext } from '../dispatch/board.js';
import type { DispatchManifest } from '../dispatch/types.js';
import type { CommandRunner } from './types.js';
import { backfillFixesPr } from './backfill-fixes-pr.js';

const TARGET = 41;
const STACKED = 42;
const HEAD = 'ai-sdlc/aisdlc-1-target';
const follower = { taskId: 'AISDLC-3', fixesPr: TARGET, after: ['AISDLC-2'] } as DispatchManifest;

let board: string;

beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'backfill-'));
  mkdirSync(path.join(board, 'done'));
  mkdirSync(path.join(board, 'backlog', 'tasks'), { recursive: true });
  writeFileSync(
    path.join(board, 'backlog', 'tasks', 'aisdlc-3 - t.md'),
    '---\nid: AISDLC-3\ntitle: t\n---\n',
  );
});
afterEach(() => rmSync(board, { recursive: true, force: true }));

const verdictPath = () => path.join(board, 'done', 'AISDLC-2.verdict.json');
const manifestPath = () => path.join(board, 'done', 'AISDLC-2.manifest.json');
const readVerdictText = () => readFileSync(verdictPath(), 'utf-8');

function seed(
  verdict: Record<string, unknown> = {},
  manifest: string | null = JSON.stringify({ fixesPr: TARGET, prHeadRef: HEAD }),
): void {
  writeFileSync(
    verdictPath(),
    JSON.stringify({
      schemaVersion: 'v1',
      taskId: 'AISDLC-2',
      outcome: 'success',
      completedAt: '2026-12-25T00:00:00.000Z',
      prNumber: STACKED,
      ...verdict,
    }),
  );
  if (manifest !== null) writeFileSync(manifestPath(), manifest);
}

function gh(answer: { state: string; baseRefName: string } | null) {
  return vi.fn<CommandRunner>(() =>
    answer
      ? { status: 0, stdout: JSON.stringify(answer), stderr: '' }
      : { status: 1, stdout: '', stderr: 'offline' },
  );
}

const followerEligible = () =>
  checkEligibility(follower, loadEligibilityContext(board, board)).eligible;

describe('backfillFixesPr', () => {
  it('patches a verdict whose PR is the target, without a GitHub call', () => {
    seed({ prNumber: TARGET });
    const run = gh(null);
    expect(followerEligible()).toBe(false);
    expect(backfillFixesPr(board, run, board)).toEqual(['AISDLC-2']);
    expect(JSON.parse(readVerdictText()).fixesPr).toBe(TARGET);
    expect(followerEligible()).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it('patches when the stacked PR is merged into the target head branch', () => {
    seed();
    expect(followerEligible()).toBe(false);
    const run = gh({ state: 'MERGED', baseRefName: HEAD });
    expect(backfillFixesPr(board, run, board)).toEqual(['AISDLC-2']);
    expect(followerEligible()).toBe(true);
    const verdict = JSON.parse(readVerdictText());
    expect(verdict.landed).toBeUndefined();
    expect(loadEligibilityContext(board, board).doneTaskIds.has('AISDLC-2')).toBe(false);
  });

  it.each([
    ['open', { state: 'OPEN', baseRefName: HEAD }],
    ['closed without a merge', { state: 'CLOSED', baseRefName: HEAD }],
    ['merged into another branch', { state: 'MERGED', baseRefName: 'main' }],
  ])('keeps the follower held while the stacked PR is %s', (_name, answer) => {
    seed();
    const before = readVerdictText();
    expect(backfillFixesPr(board, gh(answer), board)).toEqual([]);
    expect(readVerdictText()).toBe(before);
    expect(followerEligible()).toBe(false);
  });

  it.each<[string, Record<string, unknown>, string | null]>([
    ['a missing prNumber', { prNumber: undefined }, JSON.stringify({ fixesPr: TARGET })],
    ['a missing manifest', {}, null],
    ['an unreadable manifest', {}, '{not json'],
    ['a manifest without prHeadRef', {}, JSON.stringify({ fixesPr: TARGET })],
    ['a failed GitHub read', {}, JSON.stringify({ fixesPr: TARGET, prHeadRef: HEAD })],
  ])('leaves the verdict unchanged with %s', (_name, verdict, manifest) => {
    seed(verdict, manifest);
    const before = readVerdictText();
    expect(backfillFixesPr(board, gh(null), board)).toEqual([]);
    expect(readVerdictText()).toBe(before);
  });

  it('survives a runner that throws', () => {
    seed();
    const run: CommandRunner = () => {
      throw new Error('spawn failed');
    };
    expect(backfillFixesPr(board, run, board)).toEqual([]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['a manifest without fixesPr', {}, '{}'],
    ['a landed verdict', { landed: 'x' }, JSON.stringify({ fixesPr: TARGET, prHeadRef: HEAD })],
    ['a non-success verdict', { outcome: 'iterate-needed' }, JSON.stringify({ fixesPr: TARGET })],
  ])('makes no GitHub call for %s', (_name, verdict, manifest) => {
    seed(verdict, manifest);
    const run = gh({ state: 'MERGED', baseRefName: HEAD });
    expect(backfillFixesPr(board, run, board)).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it('changes nothing on a second pass', () => {
    seed();
    const run = gh({ state: 'MERGED', baseRefName: HEAD });
    backfillFixesPr(board, run, board);
    const after = readVerdictText();
    expect(backfillFixesPr(board, run, board)).toEqual([]);
    expect(readVerdictText()).toBe(after);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['merged first', STACKED],
    ['open first', STACKED + 1],
  ])('reads each stacked PR separately with the %s', (_name, mergedPr) => {
    seed();
    writeFileSync(
      path.join(board, 'done', 'AISDLC-4.verdict.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        taskId: 'AISDLC-4',
        outcome: 'success',
        completedAt: '2026-12-25T00:00:01.000Z',
        prNumber: STACKED + 1,
      }),
    );
    writeFileSync(
      path.join(board, 'done', 'AISDLC-4.manifest.json'),
      JSON.stringify({ fixesPr: TARGET, prHeadRef: HEAD }),
    );
    const run = vi.fn<CommandRunner>((_cmd, args) => ({
      status: 0,
      stdout: JSON.stringify({
        state: args[2] === String(mergedPr) ? 'MERGED' : 'OPEN',
        baseRefName: HEAD,
      }),
      stderr: '',
    }));
    const expected = mergedPr === STACKED ? 'AISDLC-2' : 'AISDLC-4';
    expect(backfillFixesPr(board, run, board)).toEqual([expected]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('runs in one `cli-dispatch reconcile` pass', async () => {
    seed({ prNumber: TARGET });
    const facts = path.join(board, 'facts.json');
    writeFileSync(facts, '[]');
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const code = await runDispatchCli(['reconcile', '--board-dir', board, '--facts', facts], {
        cwd: board,
        ghRun: gh(null),
      });
      expect(code).toBe(0);
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining('AISDLC-2: fixesPr added'));
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
    expect(followerEligible()).toBe(true);
  });
});
