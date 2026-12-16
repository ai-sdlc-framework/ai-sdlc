/** RFC-0066 phase 1 (AISDLC-1554): the hierarchy read seam writes nothing, never calls gh, and pages. */

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { appendGhCall, ghCallsPath } from './gh-calls.js';
import {
  MAX_PAGE_LIMIT,
  MAX_PANE_TAIL_LINES,
  paginate,
  readBoardCounts,
  readBoardItems,
  readHeldPrs,
  readPaneTail,
  readRoster,
  readSessionStatus,
  readWatchdogSummary,
  type ReadTarget,
} from './read.js';
import { writeLanding, type LandingRecord } from './reconcile.js';
import { readRosterChecked, writeRoster } from './roster.js';
import { hierarchyStatus, readHierarchyStatus, readStatusRows, repairHierarchy } from './status.js';
import type { CommandRunner, HierarchyDeps, RosterEntry } from './types.js';
import { spawnedExecutorName } from './validate.js';

const TASK = 'AISDLC-1505';
const NAME = spawnedExecutorName(TASK);
const NOW = new Date('2026-12-09T12:00:00.000Z');

let tmp: string;
let board: string;
let calls: { file: string; args: readonly string[] }[];
let run: CommandRunner;
let deps: HierarchyDeps;
let target: ReadTarget;
let cwdBefore: string;

const entry = (over: Partial<RosterEntry> = {}): RosterEntry =>
  ({
    role: 'executor',
    name: NAME,
    taskId: TASK,
    tmuxSession: NAME,
    tmuxWindow: NAME,
    paneId: '%1945',
    pid: 1,
    model: 'sonnet',
    permissionMode: 'bypassPermissions',
    startedAt: '2026-12-07T00:00:00.000Z',
    status: 'running',
    ...over,
  }) as RosterEntry;

/** Every file under `dir` with its content and mtime. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = path.join(d, n);
      if (statSync(p).isDirectory()) {
        out[`${p}/`] = 'dir';
        walk(p);
      } else out[p] = `${readFileSync(p, 'utf-8')}@${statSync(p).mtimeMs}`;
    }
  };
  walk(dir);
  return out;
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'hier-read-'));
  board = path.join(tmp, '.ai-sdlc', 'dispatch');
  for (const sub of ['queue', 'inflight', 'done', 'failed']) {
    mkdirSync(path.join(board, sub), { recursive: true });
  }
  calls = [];
  run = (file, args) => {
    calls.push({ file, args });
    const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
    if (args[0] === 'list-windows') return ok(`${NAME}\n`);
    if (args[0] === 'has-session') return ok();
    if (args[0] === 'display-message')
      return ok(args.at(-1) === '#{pane_id}' ? '%1946' : '%1946 7');
    if (args[0] === 'show-environment') return ok(`AI_SDLC_BOARD_DIR=${board}\n`);
    if (args[0] === 'show-options') return ok('1\n');
    if (args[0] === 'capture-pane') {
      const n = Number(String(args.at(-1)).replace('-', ''));
      return ok(Array.from({ length: n + 50 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
    }
    return ok();
  };
  deps = {
    run,
    boardDir: board,
    cwd: tmp,
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    env: {},
    now: () => NOW,
    sleep: async () => {},
    log: () => {},
    attach: () => 0,
    claudeBin: 'claude',
    pollAttempts: 1,
    pollIntervalMs: 1,
  };
  target = { projectRoot: tmp };
  writeRoster(board, { schemaVersion: 'v1', sessions: [entry()] });
  cwdBefore = process.cwd();
});
afterEach(() => {
  process.chdir(cwdBefore);
  removeFixtureDir(tmp);
});

const landing = (pr: number, over: Partial<LandingRecord> = {}): LandingRecord => ({
  pr,
  kind: 'task',
  owner: 'unowned',
  state: 'pending',
  action: 'wait',
  history: [],
  holdUntil: '2026-12-20T00:00:00.000Z',
  lastActionAt: '2026-12-09T10:00:00.000Z',
  ...over,
});

describe('the status read writes nothing (AC2)', () => {
  it('leaves a roster that status repairs, the ledger and the board untouched, and runs no gh', () => {
    const old = new Date(NOW.getTime() - 30 * 24 * 3600 * 1000).toISOString();
    appendGhCall(ghCallsPath(board), { at: old, session: 's', argv: ['api'], exit: 0 });
    const before = snapshot(tmp);
    const result = readHierarchyStatus(deps);
    expect(result.rows).toHaveLength(1);
    expect(snapshot(tmp)).toEqual(before);
    expect(calls.filter((c) => c.file === 'gh')).toEqual([]);
    expect(readRosterChecked(board).roster.sessions[0]?.paneId).toBe('%1945');
  });

  it('does not create board directories on a board that lacks them', () => {
    const bare = mkdtempSync(path.join(tmpdir(), 'hier-bare-'));
    try {
      const d = { ...deps, boardDir: path.join(bare, 'dispatch'), cwd: bare };
      readHierarchyStatus(d);
      expect(readdirSync(bare)).toEqual([]);
    } finally {
      removeFixtureDir(bare);
    }
  });

  it('the repair is what writes: pane id healed and the old ledger line pruned', () => {
    const old = new Date(NOW.getTime() - 30 * 24 * 3600 * 1000).toISOString();
    appendGhCall(ghCallsPath(board), { at: old, session: 's', argv: ['api'], exit: 0 });
    repairHierarchy(deps);
    expect(readRosterChecked(board).roster.sessions[0]?.paneId).toBe('%1946');
    expect(readFileSync(ghCallsPath(board), 'utf-8')).toBe('');
  });

  it('hierarchyStatus (cli-hierarchy status) is the repair followed by the read', () => {
    const r = hierarchyStatus(deps);
    expect(r.rows[0]?.entry.paneId).toBe('%1946');
    expect(readRosterChecked(board).roster.sessions[0]?.paneId).toBe('%1946');
  });

  it('the rows alone equal the rows of the full report (AISDLC-1638)', () => {
    expect(readStatusRows(deps)).toEqual(readHierarchyStatus(deps).rows);
  });

  it('the read calls start no gh process even when asked to', () => {
    readSessionStatus(target, {}, run);
    readPaneTail(target, NAME, 5, run);
    expect(calls.filter((c) => c.file === 'gh')).toEqual([]);
  });
});

describe('explicit root, never the working directory (AC3)', () => {
  it('serves the fixture project from an unrelated working directory', () => {
    writeLanding(board, landing(7));
    writeFileSync(
      path.join(board, 'watchdog-report.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        startedAt: 'x',
        durationMs: 1,
        boardDir: board,
        rows: [],
        cap: { cap: 1, limitedBy: 'x', queued: 0, inflight: 0 },
        load: {},
        usage: '',
        heldPrs: [],
        openGaps: 0,
      }),
    );
    const other = mkdtempSync(path.join(tmpdir(), 'hier-other-'));
    try {
      process.chdir(other);
      for (const t of [target, { boardDir: board }]) {
        expect(readRoster(t).items.map((e) => e.name)).toEqual([NAME]);
        expect(readSessionStatus(t, {}, run).items).toHaveLength(1);
        expect(readBoardCounts(t)).toMatchObject({ queued: 0 });
        expect(readHeldPrs(t, {}, () => NOW).items.map((h) => h.pr)).toEqual([7]);
        expect(readWatchdogSummary(t)?.openGaps).toBe(0);
        expect(readPaneTail(t, NAME, 3, run)?.lines).toHaveLength(3);
      }
      expect(readdirSync(other)).toEqual([]);
    } finally {
      process.chdir(cwdBefore);
      removeFixtureDir(other);
    }
  });

  it('refuses a target with neither root nor board', () => {
    expect(() => readRoster({} as ReadTarget)).toThrow(/projectRoot or boardDir/);
  });
});

describe('paging (AC4)', () => {
  const many = (n: number): RosterEntry[] =>
    Array.from({ length: n }, (_, i) =>
      entry({
        name: `planner-${i}`,
        role: 'planner',
        taskId: undefined,
        tmuxSession: 'ai-sdlc-hierarchy',
        tmuxWindow: `w${i}`,
      }),
    );

  it('roster: the cursor continues and total is the full count', () => {
    writeRoster(board, { schemaVersion: 'v1', sessions: many(5) });
    const a = readRoster(target, { limit: 2 });
    expect(a.items.map((e) => e.name)).toEqual(['planner-0', 'planner-1']);
    expect(a.total).toBe(5);
    const b = readRoster(target, { limit: 2, cursor: a.cursor! });
    expect(b.items.map((e) => e.name)).toEqual(['planner-2', 'planner-3']);
    const c = readRoster(target, { limit: 2, cursor: b.cursor! });
    expect(c.items.map((e) => e.name)).toEqual(['planner-4']);
    expect(c.cursor).toBeNull();
  });

  it('roster: a fixture larger than the limit returns at most the limit', () => {
    writeRoster(board, { schemaVersion: 'v1', sessions: many(MAX_PAGE_LIMIT + 20) });
    const p = readRoster(target, { limit: 100000 });
    expect(p.items).toHaveLength(MAX_PAGE_LIMIT);
    expect(p.total).toBe(MAX_PAGE_LIMIT + 20);
    expect(readRoster(target).items.length).toBeLessThanOrEqual(MAX_PAGE_LIMIT);
  });

  it('session status: pages rows with the full total', () => {
    writeRoster(board, { schemaVersion: 'v1', sessions: many(3) });
    const a = readSessionStatus(target, { limit: 2 }, run);
    expect(a.items).toHaveLength(2);
    expect(a.total).toBe(3);
    const b = readSessionStatus(target, { limit: 2, cursor: a.cursor! }, run);
    expect(b.items).toHaveLength(1);
    expect(b.cursor).toBeNull();
  });

  it('held PRs: pages, serves state and age from the landing record, and skips unheld PRs', () => {
    for (let pr = 1; pr <= 5; pr++) writeLanding(board, landing(pr));
    writeLanding(board, landing(6, { holdUntil: undefined }));
    writeLanding(board, landing(8, { landed: 'x', lastActionAt: undefined }));
    const a = readHeldPrs(target, { limit: 3 }, () => NOW);
    expect(a.items.map((h) => h.pr)).toEqual([1, 2, 3]);
    expect(a.total).toBe(6);
    expect(a.items[0]).toMatchObject({ state: 'open', ageMs: 2 * 3600 * 1000 });
    const b = readHeldPrs(target, { limit: 3, cursor: a.cursor! }, () => NOW);
    expect(b.items.map((h) => h.pr)).toEqual([4, 5, 8]);
    expect(b.items[2]).toMatchObject({ state: 'merged' });
    expect(b.items[2]?.ageMs).toBeUndefined();
  });

  it('a bad cursor starts over and a non-positive limit falls back', () => {
    const p = paginate([1, 2, 3], { cursor: 'junk', limit: 0 });
    expect(p.items).toEqual([1, 2, 3]);
    expect(paginate([1, 2, 3], { cursor: '-4' }).items).toEqual([1, 2, 3]);
  });
});

describe('pane tail (AC5)', () => {
  it('caps the line count in code', () => {
    const t = readPaneTail(target, NAME, 100000, run)!;
    expect(t.lines).toHaveLength(MAX_PANE_TAIL_LINES);
    expect(t.truncated).toBe(true);
    const capture = calls.find((c) => c.args[0] === 'capture-pane')!;
    expect(capture.args.at(-1)).toBe(`-${MAX_PANE_TAIL_LINES}`);
    expect(t.lines.at(-1)).toMatch(/^line \d+$/);
  });

  it('returns the requested number of lines, and nothing for a session off the roster', () => {
    expect(readPaneTail(target, NAME, 4, run)?.lines).toHaveLength(4);
    expect(readPaneTail(target, NAME, 0, run)?.lines).toHaveLength(30);
    expect(readPaneTail(target, 'not-rostered', 4, run)).toBeUndefined();
  });
});

describe('board counts and the gh guard', () => {
  it('counts an empty board without queue-order fields', () => {
    expect(readBoardCounts(target)).not.toHaveProperty('oldestQueued');
  });
});

describe('board items', () => {
  it('lists an empty board and creates no directory', () => {
    const before = readdirSync(tmp);
    expect(readBoardItems(target)).toEqual({ items: [], cursor: null, total: 0 });
    expect(readdirSync(tmp)).toEqual(before);
  });

  it('lists each state, newest done first, and survives unreadable files', () => {
    const put = (sub: string, name: string, body: string) => {
      mkdirSync(path.join(board, sub), { recursive: true });
      writeFileSync(path.join(board, sub, name), body);
    };
    put('inflight', 'AISDLC-2.dispatch.json', '{ not json');
    put('done', 'AISDLC-3.verdict.json', '{ not json');
    put('done', 'AISDLC-4.verdict.json', '[1]');
    put('done', 'notes.txt', 'ignored');
    put(
      'queue',
      'AISDLC-5.dispatch.json',
      JSON.stringify({ taskId: 'AISDLC-5', spec: { taskFile: '../outside.md' } }),
    );
    const all = readBoardItems(target);
    expect(all.items.map((i) => [i.taskId, i.state])).toEqual([
      ['AISDLC-5', 'queued'],
      ['AISDLC-2', 'inflight'],
      expect.arrayContaining(['done']),
      expect.arrayContaining(['done']),
    ]);
    expect(all.items[0]!.title).toBeUndefined();
    expect(readBoardItems(target, { state: 'failed' }).total).toBe(0);
  });
});

describe('board items carry the PR number and state (AISDLC-1609)', () => {
  const put = (sub: string, name: string, body: unknown) => {
    mkdirSync(path.join(board, sub), { recursive: true });
    writeFileSync(path.join(board, sub, name), JSON.stringify(body));
  };

  it('derives the state from landing records only, never guesses, and runs no gh', () => {
    const cases: [number, Partial<LandingRecord>, string | undefined][] = [
      [11, { state: 'pending' }, 'checks-running'],
      [12, { state: 'real-failure' }, 'checks-failing'],
      [13, { state: 'ready-to-flip' }, 'checks-green'],
      [14, { state: 'armed-clean' }, 'armed'],
      [15, { state: 'merged' }, 'merged'],
      [16, { state: 'behind-or-dirty' }, undefined],
      [17, { state: 'pending', closedUnlanded: 'x' }, undefined],
      [18, { state: 'armed-clean', landed: 'x' }, 'merged'],
    ];
    for (const [pr, over] of cases) {
      writeLanding(board, landing(pr, { taskId: `T-${pr}`, ...over }));
      put('done', `T-${pr}.verdict.json`, { prUrl: `https://x/pull/${pr}` });
    }
    put('done', 'T-20.verdict.json', { prUrl: 'https://x/pull/99' });
    put('inflight', 'T-21.dispatch.json', { workerId: 'w' });
    writeLanding(board, landing(21, { taskId: 'T-21', state: 'armed-clean' }));
    const { items } = readBoardItems(target);
    const of = (id: string) => items.find((i) => i.taskId === id)!;
    for (const [pr, , want] of cases) {
      expect(of(`T-${pr}`).prNumber).toBe(pr);
      expect(of(`T-${pr}`).prState).toBe(want);
    }
    expect(of('T-20').prNumber).toBe(99);
    expect(of('T-20')).not.toHaveProperty('prState');
    expect(of('T-21')).toMatchObject({ prNumber: 21, prState: 'armed' });
    expect(calls.filter((c) => c.file === 'gh')).toEqual([]);
  });

  it('omits both fields when nothing names a PR', () => {
    put('done', 'T-30.verdict.json', { prUrl: 'no number here' });
    const [item] = readBoardItems(target).items;
    expect(item).not.toHaveProperty('prNumber');
    expect(item).not.toHaveProperty('prState');
  });
});

describe('board items carry since where the board records it (AISDLC-1615)', () => {
  const put = (sub: string, name: string, body: unknown) => {
    mkdirSync(path.join(board, sub), { recursive: true });
    writeFileSync(path.join(board, sub, name), JSON.stringify(body));
  };

  it('reports queued-at, claimed-at and failed-at, and omits it when not recorded', () => {
    put('queue', 'T-1.dispatch.json', { taskId: 'T-1', dispatchedAt: '2026-12-01T10:00:00.000Z' });
    put('queue', 'T-2.dispatch.json', { taskId: 'T-2', dispatchedAt: 'not a date' });
    put('queue', 'T-3.dispatch.json', { taskId: 'T-3' });
    put('inflight', 'T-4.dispatch.json', { workerId: 'w' });
    put('failed', 'T-5.verdict.json', { completedAt: '2026-12-02T10:00:00.000Z' });
    put('failed', 'T-6.verdict.json', { outcome: 'x' });
    put('done', 'T-7.verdict.json', { completedAt: '2026-12-03T10:00:00.000Z' });
    const { items } = readBoardItems(target);
    const of = (id: string) => items.find((i) => i.taskId === id)!;
    expect(of('T-1').since).toBe('2026-12-01T10:00:00.000Z');
    expect(of('T-2')).not.toHaveProperty('since');
    expect(of('T-3')).not.toHaveProperty('since');
    expect(Date.parse(of('T-4').since!)).not.toBeNaN();
    expect(of('T-5').since).toBe('2026-12-02T10:00:00.000Z');
    expect(of('T-6')).not.toHaveProperty('since');
    expect(of('T-7')).not.toHaveProperty('since');
    expect(of('T-7').completedAt).toBe('2026-12-03T10:00:00.000Z');
  });
});

describe('package subpath (AC1)', () => {
  it('maps ./hierarchy to the seam module (reads and writes); the read module exports the six read calls', async () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf-8'),
    ) as { exports: Record<string, { import: string; types: string }> };
    expect(pkg.exports['./hierarchy']).toEqual({
      types: './dist/hierarchy/seam.d.ts',
      import: './dist/hierarchy/seam.js',
    });
    const mod = await import('./read.js');
    for (const name of [
      'readRoster',
      'readSessionStatus',
      'readBoardCounts',
      'readHeldPrs',
      'readWatchdogSummary',
      'readPaneTail',
    ]) {
      expect(typeof (mod as Record<string, unknown>)[name]).toBe('function');
    }
  });
});

describe('board items never report a filing PR as the task PR (AISDLC-1617)', () => {
  const put = (sub: string, name: string, body: unknown) => {
    mkdirSync(path.join(board, sub), { recursive: true });
    writeFileSync(path.join(board, sub, name), JSON.stringify(body));
  };

  it('shows no PR for a queued task whose only record is its filing PR', () => {
    put('queue', 'T-1.dispatch.json', { taskId: 'T-1' });
    writeLanding(
      board,
      landing(50, { taskId: 'T-1', kind: 'docs', headBranch: 'ai-sdlc/file-T-1', state: 'merged' }),
    );
    writeLanding(
      board,
      landing(51, { taskId: 'T-1', headBranch: 'ai-sdlc/update-T-1', state: 'merged' }),
    );
    const [item] = readBoardItems(target).items;
    expect(item).not.toHaveProperty('prNumber');
    expect(item).not.toHaveProperty('prState');
  });

  it('shows the code PR when the task has both a filing PR and a code PR', () => {
    put('queue', 'T-2.dispatch.json', { taskId: 'T-2' });
    writeLanding(
      board,
      landing(60, { taskId: 'T-2', kind: 'docs', headBranch: 'ai-sdlc/file-T-2', state: 'merged' }),
    );
    writeLanding(board, landing(61, { taskId: 'T-2', state: 'armed-clean' }));
    const [item] = readBoardItems(target).items;
    expect(item).toMatchObject({ prNumber: 61, prState: 'armed' });
  });

  it('ignores a filing PR named by a verdict URL for the state', () => {
    put('done', 'T-3.verdict.json', { prUrl: 'https://x/pull/70' });
    writeLanding(
      board,
      landing(70, { taskId: 'T-3', headBranch: 'ai-sdlc/file-T-3', state: 'merged' }),
    );
    const [item] = readBoardItems(target).items;
    expect(item).not.toHaveProperty('prState');
  });
});

describe('done and failed items carry the task file title (AISDLC-1617)', () => {
  const put = (sub: string, name: string, body: unknown) => {
    mkdirSync(path.join(board, sub), { recursive: true });
    writeFileSync(path.join(board, sub, name), JSON.stringify(body));
  };
  const file = (sub: string, name: string, body: string) => {
    mkdirSync(path.join(tmp, 'backlog', sub), { recursive: true });
    writeFileSync(path.join(tmp, 'backlog', sub, name), body);
  };

  it('reads the title from backlog/tasks and backlog/completed, absent when no file', () => {
    file('tasks', 'T-1 - Some-name.md', "---\nid: T-1\ntitle: 'fix(x): one'\n---\n");
    file('completed', 'T-2 - Other.md', '---\nid: T-2\ntitle: feat: two\n---\n');
    file('tasks', 'T-4 - NoTitle.md', '---\nid: T-4\n---\n');
    put('failed', 'T-1.verdict.json', {});
    put('done', 'T-2.verdict.json', {});
    put('done', 'T-3.verdict.json', {});
    put('done', 'T-4.verdict.json', {});
    const { items } = readBoardItems(target);
    const of = (id: string) => items.find((i) => i.taskId === id)!;
    expect(of('T-1').title).toBe('fix(x): one');
    expect(of('T-2').title).toBe('feat: two');
    expect(of('T-3')).not.toHaveProperty('title');
    expect(of('T-4')).not.toHaveProperty('title');
  });
});
