import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { heldPrs, readPrHeld, type WatchdogContext } from './handoff-readers.js';
import { readLanding, reconcile, writeLanding, type ReconcilePr } from './reconcile.js';
import { checkOnMain, fetchMainSha } from './superseded.js';
import type { CommandRunner } from './types.js';

const HEAD = 'a'.repeat(40);
const HEAD_2 = 'b'.repeat(40);
const MAIN = 'c'.repeat(40);
const MERGE = `fbd99eb38${'0'.repeat(31)}`;
const BLOB = 'd'.repeat(40);
const FILE = '.ai-sdlc/model-routing.yaml';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(os.tmpdir(), 'landed-elsewhere-'));
});
afterEach(() => removeFixtureDir(board));

interface World {
  head: string;
  main: string;
  files: string[];
  differs?: boolean;
  unreadable?: boolean;
  /** path -> PR that last touched it on main. */
  landedBy?: Record<string, number>;
}

function setup(over: Partial<World> = {}) {
  const world: World = { head: HEAD, main: MAIN, files: [FILE], ...over };
  const calls: string[] = [];
  const run: CommandRunner = (file, args) => {
    calls.push([file, ...args].join(' '));
    const ok = (stdout: string) => ({ status: 0, stdout, stderr: '' });
    if (args[0] === 'pr' && args[1] === 'view') {
      return ok(
        JSON.stringify({
          state: 'OPEN',
          headRefName: 'fix/planner-allow-chrome',
          headRefOid: world.head,
          title: 'fix: allow chrome',
          isCrossRepository: false,
          files: world.files.map((p) => ({ path: p })),
        }),
      );
    }
    if (file === 'git') {
      const by = world.landedBy?.[args[args.length - 1]!] ?? 3783;
      return ok(`${MERGE}\tfix: allow chrome (#${by})\n`);
    }
    if (args[0] === 'api') {
      if (world.unreadable) return { status: 1, stdout: '', stderr: 'HTTP 502' };
      return ok(world.differs && args[1]!.endsWith(world.main) ? MERGE : BLOB);
    }
    return ok('');
  };
  const pass = () =>
    reconcile(
      [
        {
          prNumber: 3780,
          taskId: '',
          headBranch: 'fix/planner-allow-chrome',
          headSha: world.head,
          unownedReason: 'no task',
        } as ReconcilePr,
      ],
      {
        boardDir: board,
        execute: () => ({ ran: true }),
        checkOnMain: (pr, headSha, prior) =>
          checkOnMain(run, { cwd: board, pr, headSha, mainSha: world.main, prior }),
      },
    );
  return { world, calls, pass };
}

const ctx = (): WatchdogContext =>
  ({ boardDir: board, now: new Date('2026-12-21T00:00:00.000Z') }) as WatchdogContext;
const pending = () => readPrHeld(ctx()).map((i) => i.id);

describe('a held PR whose change is already on main (AISDLC-1679)', () => {
  it('is not pending, is not closed or commented on, and stays listed naming the merged PR', () => {
    const { pass, calls } = setup();
    const report = pass();
    expect(report.records[0]).toMatchObject({ action: 'route-to-planner' });
    expect(report.records[0]!.onMain).toEqual({
      headSha: HEAD,
      mainSha: MAIN,
      by: { pr: 3783, mergeCommit: MERGE },
    });
    expect(pending()).toEqual([]);
    expect(heldPrs(ctx())).toEqual([
      expect.objectContaining({ pr: 3780, reason: expect.stringContaining('#3783 (fbd99eb38') }),
    ]);
    expect(calls.filter((c) => /pr (close|comment)/.test(c))).toEqual([]);
  });

  it.each<[string, Partial<World>]>([
    ['a file differs on main', { differs: true }],
    ['a file is unreadable', { unreadable: true }],
    ['the file list may be truncated', { files: Array.from({ length: 100 }, (_, i) => `f${i}`) }],
    ['the file list is empty', { files: [] }],
    ['files landed through different PRs', { files: ['a', 'b'], landedBy: { a: 1, b: 2 } }],
  ])('stays pending when %s', (_name, over) => {
    setup(over).pass();
    expect(pending()).toEqual(['pr-3780']);
  });

  it('is pending again on a new head until that head is checked', () => {
    const { pass, world } = setup();
    pass();
    const r = readLanding(board, 3780)!;
    writeLanding(board, { ...r, headSha: HEAD_2 });
    expect(pending()).toEqual(['pr-3780']);
    writeLanding(board, r);

    world.head = HEAD_2;
    world.differs = true;
    pass();
    expect(pending()).toEqual(['pr-3780']);

    world.differs = false;
    world.main = HEAD;
    pass();
    expect(pending()).toEqual([]);
  });

  it('reads nothing again while head and main are unchanged', () => {
    for (const differs of [false, true]) {
      const { pass, calls } = setup({ differs });
      pass();
      const first = calls.length;
      expect(first).toBeGreaterThan(0);
      pass();
      expect(calls).toHaveLength(first);
      removeFixtureDir(board);
    }
  });

  it('keeps a label hold pending whatever main holds', () => {
    writeLanding(board, {
      pr: 3780,
      kind: 'task',
      owner: 'machine',
      state: 'no-match',
      action: 'held',
      headSha: HEAD,
      onMain: { headSha: HEAD, mainSha: MAIN, by: { pr: 3783, mergeCommit: MERGE } },
      history: [],
    });
    expect(pending()).toEqual(['pr-3780']);
  });

  it('records nothing when the PR head moved since the facts were read', () => {
    const { world } = setup({ head: HEAD_2 });
    const run: CommandRunner = () => ({
      status: 0,
      stdout: JSON.stringify({ state: 'OPEN', headRefOid: world.head, files: [] }),
      stderr: '',
    });
    expect(checkOnMain(run, { cwd: board, pr: 1, headSha: HEAD, mainSha: MAIN })).toBeUndefined();
  });
});

describe('fetchMainSha', () => {
  const runner =
    (fetchStatus: number, sha: string): CommandRunner =>
    (_file, args) => ({
      status: args[0] === 'fetch' ? fetchStatus : 0,
      stdout: `${sha}\n`,
      stderr: '',
    });

  it('returns the fetched commit, and nothing when the fetch or the sha fails', () => {
    expect(fetchMainSha(runner(0, MAIN), '.')).toBe(MAIN);
    expect(fetchMainSha(runner(1, MAIN), '.')).toBeUndefined();
    expect(fetchMainSha(runner(0, 'nonsense'), '.')).toBeUndefined();
  });
});
