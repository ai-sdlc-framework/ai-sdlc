import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runHierarchyCli } from '../cli/hierarchy.js';
import { noteLedger, readHandoff, readOpenProposals, writeHandoff } from './handoff.js';
import { HANDOFF_ROWS } from './handoff-table.js';
import { ORIENT_BUDGET_CHARS } from './orient.js';
import { openGapLines, runWatchdog } from './watchdog.js';

const DAY = 24 * 60 * 60_000;
const START = Date.parse('2026-01-01T12:00:00.000Z');

let root: string;
let boardDir: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'unfiled-'));
  boardDir = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(boardDir, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const at = (days: number) => () => new Date(START + days * DAY);
const note = (kind: string, ref: string, summary?: string, days = 0) =>
  noteLedger(
    { role: 'planner', boardDir, now: at(days) },
    { kind, ref, ...(summary ? { summary } : {}) },
  );

async function orient(days: number): Promise<string> {
  const out: string[] = [];
  const code = await runHierarchyCli(['orient', '--role', 'planner'], {
    boardDir,
    cwd: root,
    env: {},
    resolveRoot: (c: string) => c,
    run: () => ({ status: 1, stdout: '', stderr: '' }),
    registryDir: path.join(boardDir, 'sessions'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
    loadPolicy: () => ({ forcePushMode: 'lease' as const, operational: [] }),
    now: at(days),
    log: (l: string) => out.push(l),
  });
  expect(code).toBe(0);
  return out.join('\n');
}

describe('proposed tasks (AISDLC-1774)', () => {
  it('records only a titled proposal of the planner', () => {
    expect(() => note('task-proposed', 'a')).toThrow('--summary is required');
    expect(() => noteLedger({ role: 'planner', boardDir }, { kind: 'task-proposed' })).toThrow(
      '--ref is required',
    );
    expect(() =>
      noteLedger({ role: 'executor', boardDir }, { kind: 'task-proposed', ref: 'a', summary: 't' }),
    ).toThrow('planner only');
  });

  it('refuses to settle a proposal without the id that settled it', () => {
    note('task-proposed', 'a', 'title');
    expect(() => note('settled', 'a')).toThrow('must name the task or decision id');
    expect(() => note('settled', 'a', 'done')).toThrow('must name the task or decision id');
    note('settled', 'a', 'AISDLC-12');
    expect(readOpenProposals(boardDir, at(0)())).toEqual([]);
    // An ask that was never a proposal is settled as before.
    note('settled', 'some-ask');
  });

  it('survives a handoff write and a clear', () => {
    note('task-proposed', 'a', 'keep me');
    writeHandoff({ role: 'planner', boardDir, now: at(0) });
    // A clear drops the session context; the next read, a day later, starts from disk.
    const read = readHandoff({ role: 'planner', boardDir, now: at(1) });
    expect(read.content).toContain('## Unfiled tasks');
    expect(read.content).toContain('a (keep me)');
    expect(readOpenProposals(boardDir, at(1)()).map((p) => p.ref)).toEqual(['a']);
  });

  it('keeps the first date of a ref proposed twice and reopens a dropped one', () => {
    note('task-proposed', 'a', 'first', 0);
    note('task-proposed', 'a', 'second', 2);
    expect(readOpenProposals(boardDir, at(2)())).toMatchObject([
      { at: at(0)().toISOString(), summary: 'second' },
    ]);
    note('dropped', 'a', undefined, 3);
    note('task-proposed', 'a', 'again', 4);
    expect(readOpenProposals(boardDir, at(4)())).toMatchObject([{ at: at(4)().toISOString() }]);
  });

  it('orient lists open ones with their age, oldest first, without settled or dropped', async () => {
    note('task-proposed', 'old', 'the old one', 0);
    note('task-proposed', 'filed', 'filed one', 0);
    note('task-proposed', 'gone', 'dropped one', 0);
    note('task-proposed', 'new', 'the new one', 4.75);
    note('settled', 'filed', 'AISDLC-9', 1);
    note('dropped', 'gone', undefined, 1);
    const text = await orient(5);
    expect(text).toContain('unfiled tasks: 2 open');
    expect(text).toContain('old age 5d: the old one');
    expect(text).toContain('new age 6h: the new one');
    expect(text.indexOf('the old one')).toBeLessThan(text.indexOf('the new one'));
    expect(text).not.toContain('filed one');
    expect(text).not.toContain('dropped one');
  });

  it('orient stays within budget with 50 open and names the command for the rest', async () => {
    for (let i = 0; i < 50; i++) note('task-proposed', `p${i}`, `title ${i} ${'x'.repeat(200)}`);
    const text = await orient(1);
    expect(text.length).toBeLessThanOrEqual(ORIENT_BUDGET_CHARS);
    expect(text).toContain('unfiled tasks: 50 open');
    expect(text).toContain('and 40 more: run `cli-hierarchy handoff read --role planner --full`');
    // The default read view only counts them; the full file has every one.
    const full = readHandoff({ role: 'planner', boardDir, now: at(1) });
    expect(full.content).toContain('p49 (');
  });

  it('the watchdog reports one older than 3 days once a day, with the instruction', () => {
    note('task-proposed', 'a', 'slow one');
    const sent: string[] = [];
    const run = (days: number) =>
      runWatchdog(boardDir, {
        rows: HANDOFF_ROWS.filter((r) => r.id === 'unfiled-task'),
        now: at(days),
        env: {},
        sendToPlanner: (text) => {
          sent.push(text);
          return `${sent.length}-abc`;
        },
      });
    expect(run(2.9).openGaps).toBe(0);
    const first = run(3.1);
    expect(first.openGaps).toBe(1);
    expect(sent).toHaveLength(1);
    const instruction =
      'file, timebox or drop it now, do not ask again (no reply means go ahead for classes a and b)';
    expect(sent[0]).toContain(instruction);
    expect(openGapLines(first).join('\n')).toContain(instruction);
    run(3.1 + 1 / 24);
    run(3.1 + 23 / 24);
    expect(sent).toHaveLength(1);
    run(4.2);
    expect(sent).toHaveLength(2);
    note('dropped', 'a', undefined, 4.3);
    expect(run(6).openGaps).toBe(0);
    expect(sent).toHaveLength(2);
  });
});
