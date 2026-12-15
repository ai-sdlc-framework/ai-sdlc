/** RFC-0066 phase 7 (AISDLC-1568): the drill-down reads take an id from a list, never a path, and are bounded. */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  MAX_ITEM_TEXT_BYTES,
  MAX_LOG_TAIL_LINES,
  looksLikePath,
  readTaskEscalation,
  readTaskLogTail,
  readTaskVerdict,
  readUnansweredEscalations,
} from './read.js';

let root: string;
let board: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'read-item-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  for (const sub of ['queue', 'inflight', 'done', 'failed', 'escalations']) {
    mkdirSync(path.join(board, sub), { recursive: true });
  }
});
afterEach(() => removeFixtureDir(root));

const target = () => ({ projectRoot: root });
const write = (rel: string, body: unknown) =>
  writeFileSync(path.join(board, rel), typeof body === 'string' ? body : JSON.stringify(body));

describe('looksLikePath', () => {
  it.each(['a/b', 'a\\b', '..', '.x', '~', 'C:x', 'a\0b', 'a..b'])('%s', (v) => {
    expect(looksLikePath(v)).toBe(true);
  });
  it('accepts a task id', () => expect(looksLikePath('AISDLC-12.3')).toBe(false));
});

describe('readTaskVerdict', () => {
  it('prefers the diagnostic of a failed item and cuts a large record', () => {
    write('failed/AISDLC-1.verdict.json', { outcome: 'verdict-one' });
    write('failed/AISDLC-1.diagnostic.json', { outcome: 'diag', notes: 'x'.repeat(100_000) });
    const r = readTaskVerdict(target(), 'AISDLC-1');
    expect(r).toMatchObject({ ok: true, kind: 'diagnostic', state: 'failed', truncated: true });
    if (r.ok) expect(Buffer.byteLength(r.text)).toBeLessThanOrEqual(MAX_ITEM_TEXT_BYTES);
  });
  it('reads a done verdict with its fields', () => {
    write('done/AISDLC-2.verdict.json', {
      outcome: 'done',
      prUrl: 'https://x/pull/1',
      completedAt: '2026-12-10T00:00:00.000Z',
    });
    expect(readTaskVerdict(target(), 'AISDLC-2')).toMatchObject({
      ok: true,
      state: 'done',
      outcome: 'done',
      prUrl: 'https://x/pull/1',
      completedAt: '2026-12-10T00:00:00.000Z',
      truncated: false,
    });
  });
  it('refuses a path, an unlisted id, and an item with no record yet', () => {
    write('queue/AISDLC-3.dispatch.json', { taskId: 'AISDLC-3' });
    expect(readTaskVerdict(target(), '../x')).toEqual({ ok: false, reason: 'looks-like-a-path' });
    expect(readTaskVerdict(target(), 'AISDLC-99')).toEqual({ ok: false, reason: 'not-in-list' });
    expect(readTaskVerdict(target(), 'AISDLC-3')).toEqual({ ok: false, reason: 'no-record' });
  });
});

describe('readTaskLogTail', () => {
  it('returns the last lines, clamps the request and cuts a long line', () => {
    const notes =
      Array.from({ length: 300 }, (_, i) => `l${i}`).join('\n') + `\n${'y'.repeat(2000)}\n`;
    write('failed/AISDLC-4.verdict.json', { notes });
    const some = readTaskLogTail(target(), 'AISDLC-4', 2);
    expect(some).toMatchObject({ ok: true, truncated: true });
    if (some.ok) {
      expect(some.lines).toHaveLength(2);
      expect(some.lines[0]).toBe('l299');
      expect(some.lines[1]).toHaveLength(1000);
    }
    const big = readTaskLogTail(target(), 'AISDLC-4', 99_999);
    if (big.ok) expect(big.lines).toHaveLength(MAX_LOG_TAIL_LINES);
  });
  it('is empty for a record with no notes and refuses an unlisted id', () => {
    write('done/AISDLC-5.verdict.json', { outcome: 'done' });
    expect(readTaskLogTail(target(), 'AISDLC-5')).toEqual({
      ok: true,
      taskId: 'AISDLC-5',
      lines: [],
      truncated: false,
    });
    expect(readTaskLogTail(target(), 'NOPE-1')).toEqual({ ok: false, reason: 'not-in-list' });
    expect(readTaskLogTail(target(), 'a/b')).toEqual({ ok: false, reason: 'looks-like-a-path' });
  });
});

describe('escalations', () => {
  it('lists unanswered ones, newest first, one per task, and pages', () => {
    write('escalations/AISDLC-1-100.json', { message: 'old' });
    write('escalations/AISDLC-1-200.json', { message: 'new', createdAt: 'c' });
    write('escalations/AISDLC-2-300.json', { message: 'two' });
    write('escalations/AISDLC-2-300.answered', '');
    write('escalations/AISDLC-3-400.json', { answeredAt: 'x' });
    write('escalations/AISDLC-4-500.json', { message: 'four' });
    write('escalations/notes.txt', 'ignored');
    const all = readUnansweredEscalations(target());
    expect(all.items.map((e) => e.taskId)).toEqual(['AISDLC-4', 'AISDLC-1']);
    expect(all.items[1]).toMatchObject({
      file: 'AISDLC-1-200.json',
      message: 'new',
      createdAt: 'c',
    });
    expect(readUnansweredEscalations(target(), { limit: 1 }).cursor).toBe('1');
  });
  it('returns the newest file of a listed task with its answered state, cut to the bound', () => {
    write('escalations/AISDLC-6-100.json', { message: 'm'.repeat(100_000) });
    write('escalations/AISDLC-7-100.json', { message: 'a' });
    write('escalations/AISDLC-7-100.answered', '');
    const r = readTaskEscalation(target(), 'AISDLC-6');
    expect(r).toMatchObject({ ok: true, answered: false, truncated: true });
    if (r.ok) expect(Buffer.byteLength(r.text)).toBeLessThanOrEqual(MAX_ITEM_TEXT_BYTES);
    expect(readTaskEscalation(target(), 'AISDLC-7')).toMatchObject({ ok: true, answered: true });
  });
  it('refuses a path and an id with no file; an empty folder lists nothing', () => {
    expect(readTaskEscalation(target(), '../../x')).toEqual({
      ok: false,
      reason: 'looks-like-a-path',
    });
    expect(readTaskEscalation(target(), 'AISDLC-8')).toEqual({ ok: false, reason: 'not-in-list' });
    expect(readUnansweredEscalations(target()).total).toBe(0);
    removeFixtureDir(path.join(board, 'escalations'));
    expect(readUnansweredEscalations(target()).total).toBe(0);
  });
});
