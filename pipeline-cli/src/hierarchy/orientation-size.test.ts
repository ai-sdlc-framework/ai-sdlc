/** AISDLC-1537: the default `status` and `brief-status` count instead of list. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { renderBriefBlock } from './brief-format.js';
import { briefStatus, formatBriefStatus } from './brief-status.js';
import { formatStatus, type StatusResult, type StatusRow } from './status.js';
import { runHierarchyCli } from '../cli/hierarchy.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeFixtureDir(d);
});

const nn = (i: number) => String(i).padStart(2, '0');

function row(i: number): StatusRow {
  const name = `p-executor-${nn(i)}`;
  return {
    entry: {
      role: 'executor',
      name,
      tmuxSession: name,
      tmuxWindow: name,
      model: 'sonnet',
      permissionMode: 'default',
      pid: i + 1,
      startedAt: '2026-01-01T00:00:00.000Z',
    },
    state: 'idle',
    attached: false,
    module: { state: 'loaded' },
  } as StatusRow;
}

function bigStatus(): StatusResult {
  return {
    rows: Array.from({ length: 12 }, (_, i) => row(i)),
    board: { queued: 30, inflight: 0, done: 140, failed: 0 },
    webhook: { state: 'off', reason: 'no secret' },
    scheduler: { state: 'off' },
    unbriefed: Array.from({ length: 60 }, (_, i) => `AISDLC-${1000 + i}`),
    unbriefedWaiting: [{ taskId: 'AISDLC-900', waitsOn: [{ id: 'AISDLC-901', missing: false }] }],
    // two dependencies per task: the default line counts tasks, not rows
    held: Array.from({ length: 60 }, (_, i) => ({
      taskId: `AISDLC-${2000 + (i % 30)}`,
      dependency: `AISDLC-${3000 + i}`,
      class: 'waiting',
    })),
    blocked: [
      { taskId: 'AISDLC-1', reason: 'first' },
      { taskId: 'AISDLC-2', reason: 'second' },
    ],
    routedToPlanner: [
      { pr: 5, waitMs: 60_000, reason: 'Build failed' },
      { pr: 6, waitMs: 60_000, reason: 'DIRTY' },
    ],
    ghCallsPerHour: Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`p-executor-${nn(i)}`, i + 1]),
    ),
    quota: { core: 4000, graphql: 12 },
  } as unknown as StatusResult;
}

/** A board with 150 briefs, the first 140 finished. */
function bigBoard(): string {
  const d = mkdtempSync(path.join(os.tmpdir(), 'orientation-size-'));
  dirs.push(d);
  mkdirSync(path.join(d, 'briefs'));
  mkdirSync(path.join(d, 'done'));
  for (let i = 0; i < 150; i++) {
    const task = `AISDLC-${4000 + i}`;
    const block = renderBriefBlock([{ task, after: [], wave: 1 }]);
    writeFileSync(path.join(d, 'briefs', `brief-${1000 + i}.md`), `# b\n\n${block}\n`);
    if (i < 140) writeFileSync(path.join(d, 'done', `${task}.verdict.json`), '{}');
  }
  return d;
}

const bytes = (lines: string[]) => Buffer.byteLength(`${lines.join('\n')}\n`);

async function cli(argv: string[], boardDir: string): Promise<string[]> {
  const out: string[] = [];
  const code = await runHierarchyCli(argv, {
    boardDir,
    cwd: boardDir,
    env: {},
    resolveRoot: (c) => c,
    run: () => ({ status: 1, stdout: '', stderr: '' }),
    registryDir: path.join(boardDir, 'sessions'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
    loadPolicy: () => ({ forcePushMode: 'lease', operational: [] }),
    now: () => new Date('2026-01-01T00:00:00.000Z'),
    log: (l) => out.push(l),
  });
  expect(code).toBe(0);
  return out;
}

describe('default status output (AISDLC-1537)', () => {
  it('prints counts and no per-id lists', () => {
    const lines = formatStatus(bigStatus(), 0);
    expect(lines).toContain('60 unbriefed, 1 waiting (--ids lists them)');
    expect(lines).toContain('held: 30 tasks waiting on dependencies (--ids lists them)');
    const text = lines.join('\n');
    for (const id of ['AISDLC-1000', 'AISDLC-900', 'AISDLC-2000', 'AISDLC-3000']) {
      expect(text).not.toContain(id);
    }
  });

  it('lists every id with ids', () => {
    const lines = formatStatus(bigStatus(), 0, { ids: true });
    const text = lines.join('\n');
    expect(text).toContain('unbriefed (dispatchable, on no brief, not on the board): AISDLC-1000,');
    expect(text).toContain('AISDLC-900 waits on AISDLC-901');
    expect(lines).toContain('held: AISDLC-2000 (waits on AISDLC-3000) [waiting]');
    expect(lines.filter((l) => l.startsWith('held: '))).toHaveLength(60);
    expect(text).not.toContain('--ids lists them');
  });

  it('keeps one held for planner line and one blocked line per item', () => {
    const lines = formatStatus(bigStatus(), 0);
    expect(lines.filter((l) => l.startsWith('held for planner: '))).toHaveLength(2);
    expect(lines.filter((l) => l.startsWith('blocked: '))).toEqual([
      'blocked: AISDLC-1: first',
      'blocked: AISDLC-2: second',
    ]);
  });

  it('names three gh callers and counts the rest unless ids is set', () => {
    const gh = (ids: boolean) =>
      formatStatus(bigStatus(), 0, { ids }).find((l) => l.startsWith('gh calls last hour:'));
    expect(gh(false)).toBe(
      'gh calls last hour: 78 total: p-executor-11 12, p-executor-10 11, p-executor-09 10, 9 more; remaining core 4000, graphql 12',
    );
    expect(gh(true)?.match(/p-executor-\d\d \d+/g)).toHaveLength(12);
    expect(gh(true)).not.toContain('more');
  });

  it('stays within 3000 bytes, which the full lists exceed', () => {
    expect(bytes(formatStatus(bigStatus(), 0))).toBeLessThanOrEqual(3000);
    expect(bytes(formatStatus(bigStatus(), 0, { ids: true }))).toBeGreaterThan(3000);
  });
});

describe('default brief-status output (AISDLC-1537)', () => {
  it('omits finished briefs, prints the hidden count and stays within 2000 bytes', () => {
    const rows = briefStatus(bigBoard());
    const lines = formatBriefStatus(rows);
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe('brief-1140.md: 0 of 1 task(s) done');
    expect(lines.at(-1)).toBe('140 finished briefs hidden (--all lists them)');
    expect(bytes(lines)).toBeLessThanOrEqual(2000);
    expect(bytes(formatBriefStatus(rows, { all: true }))).toBeGreaterThan(2000);
  });

  it('lists every brief with all and keeps unreadable ones by default', () => {
    const d = bigBoard();
    writeFileSync(path.join(d, 'briefs', 'bad.md'), 'no block here');
    const rows = briefStatus(d);
    expect(formatBriefStatus(rows, { all: true })).toHaveLength(151);
    expect(formatBriefStatus(rows)[0]).toMatch(/^bad\.md: unreadable/);
  });

  it('is wired to --all, and --json still prints every brief', async () => {
    const d = bigBoard();
    const every = formatBriefStatus(briefStatus(d), { all: true });
    expect(await cli(['brief-status'], d)).toHaveLength(11);
    expect(await cli(['brief-status', '--all'], d)).toEqual(every);
    expect(await cli(['brief-status', '--json'], d)).toEqual(every);
  });
});

describe('cli status flags (AISDLC-1537)', () => {
  it('wires --ids and leaves --json unchanged by it', async () => {
    const d = bigBoard();
    mkdirSync(path.join(d, 'queue'));
    writeFileSync(
      path.join(d, 'queue', 'AISDLC-10.dispatch.json'),
      JSON.stringify({ taskId: 'AISDLC-10', after: ['AISDLC-404'] }),
    );
    expect(await cli(['status'], d)).toContain(
      'held: 1 tasks waiting on dependencies (--ids lists them)',
    );
    expect((await cli(['status', '--ids'], d)).join('\n')).toContain(
      'held: AISDLC-10 (waits on AISDLC-404)',
    );
    const json = await cli(['status', '--json'], d);
    expect(JSON.parse(json[0]!).held).toEqual([
      { taskId: 'AISDLC-10', dependency: 'AISDLC-404', class: 'absent' },
    ]);
    expect(await cli(['status', '--json', '--ids'], d)).toEqual(json);
  });
});
