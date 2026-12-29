/** Outward-action ledger of the handoff (AISDLC-1049): note, render, append-only. */

import { appendFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  briefHandoffView,
  HANDOFF_BEGIN,
  HANDOFF_END,
  type HandoffOptions,
  LEDGER_RENDER_LIMIT,
  ledgerPath,
  noteLedger,
  readHandoff,
  readLedger,
  writeHandoff,
} from './handoff.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let repo: string;
let board: string;
let opts: HandoffOptions;
let tick = 0;
const now = () => new Date(Date.UTC(2026, 9, 22, 12, 0, tick++));

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), 'ledger-'));
  board = path.join(repo, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
  tick = 0;
  opts = { role: 'planner', boardDir: board, now };
});
afterEach(() => removeFixtureDir(repo));

describe('handoff note', () => {
  it('appends a timestamped JSON line next to the handoff', () => {
    const r = noteLedger(opts, { kind: 'filed', url: 'https://x/1', summary: 'issue' });
    expect(r.file).toBe(path.join(repo, '.claude', 'memory', 'handoff_ledger_planner.jsonl'));
    const line = JSON.parse(readFileSync(r.file, 'utf-8').trim());
    expect(line).toMatchObject({ role: 'planner', kind: 'filed', url: 'https://x/1' });
    expect(line.summary).toBe('issue');
    expect(line.at).toBe('2026-10-22T12:00:00.000Z');
  });

  it('refuses an invalid kind with the allowed list and an empty url', () => {
    expect(() => noteLedger(opts, { kind: 'bogus', url: 'u' })).toThrow(
      /filed, commented, opened, closed, sent/,
    );
    expect(() => noteLedger(opts, { kind: 'sent', url: ' ' })).toThrow(/url/);
  });

  it('places a dispatch ledger under the board handoff dir', () => {
    expect(ledgerPath({ role: 'operator-dispatch', boardDir: board })).toBe(
      path.join(board, 'handoff', 'handoff_ledger_operator-dispatch.jsonl'),
    );
  });
});

describe('ledger rendering', () => {
  it('renders the newest 20 newest-first and read shows a fresh note', () => {
    expect(writeHandoff(opts).content).toContain('## Outward actions\n- (none)');
    for (let i = 0; i < 25; i++) noteLedger(opts, { kind: 'commented', url: `https://x/${i}` });
    const { content } = writeHandoff(opts);
    const section = content.split('## Outward actions')[1]!.split('<!--')[0]!;
    const rows = section.trim().split('\n');
    expect(rows).toHaveLength(LEDGER_RENDER_LIMIT);
    expect(rows[0]).toContain('https://x/24');
    expect(rows.at(-1)).toContain('https://x/5');
    noteLedger(opts, { kind: 'filed', url: 'https://x/new', summary: 'why' });
    const r = readHandoff(opts);
    expect(r.regenerated).toBe(true);
    expect(r.content).toContain('filed https://x/new (why)');
  });
});

describe('pending asks (AISDLC-1163)', () => {
  const section = (content: string) =>
    content.split('## Pending asks')[1]!.split('## Outward actions')[0]!.trim();

  it('shows (none) when empty and refuses an ask without ref or summary', () => {
    expect(section(writeHandoff(opts).content)).toBe('- (none)');
    expect(() => noteLedger(opts, { kind: 'asked', summary: 's' })).toThrow(/--ref/);
    expect(() => noteLedger(opts, { kind: 'settled' })).toThrow(/--ref/);
    expect(() => noteLedger(opts, { kind: 'asked', operatorOnly: 'money', ref: 'r' })).toThrow(
      /--summary/,
    );
    expect(
      noteLedger(opts, { kind: 'asked', operatorOnly: 'money', ref: 'r', summary: 's' }).entry,
    ).toMatchObject({
      kind: 'asked',
      ref: 'r',
      url: '',
    });
  });

  it('drops an ask once settled', () => {
    noteLedger(opts, { kind: 'asked', operatorOnly: 'money', ref: 'DEC-1', summary: 'ok?' });
    expect(section(writeHandoff(opts).content)).toContain('DEC-1 (ok?)');
    noteLedger(opts, { kind: 'settled', ref: 'DEC-1' });
    expect(section(writeHandoff(opts).content)).toBe('- (none)');
  });

  it('keeps two asks on different refs and settles only the named one', () => {
    noteLedger(opts, { kind: 'asked', operatorOnly: 'money', ref: 'a', summary: 'first' });
    noteLedger(opts, { kind: 'asked', operatorOnly: 'money', ref: 'b', summary: 'second' });
    noteLedger(opts, { kind: 'settled', ref: 'a' });
    const s = section(writeHandoff(opts).content);
    expect(s).toContain('b (second)');
    expect(s).not.toContain('first');
  });

  it('lists an ask older than the 20-entry render window', () => {
    noteLedger(opts, { kind: 'asked', operatorOnly: 'money', ref: 'old', summary: 'still open' });
    for (let i = 0; i < 25; i++) noteLedger(opts, { kind: 'commented', url: `https://x/${i}` });
    const { content } = writeHandoff(opts);
    expect(section(content)).toContain('old (still open)');
    expect(content.split('## Outward actions')[1]).not.toContain('asked');
  });
});

describe('default read view (AISDLC-1535)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const T0 = Date.UTC(2026, 11, 7, 12);
  const daysAgo = (d: number): HandoffOptions => ({ ...opts, now: () => new Date(T0 - d * DAY) });
  const today = () => daysAgo(0);
  const ask = (d: number, ref: string, summary: string) =>
    noteLedger(daysAgo(d), { kind: 'asked', operatorOnly: 'money', ref, summary });
  const brief = () => briefHandoffView(today(), readHandoff(today()));
  const block = (view: string) =>
    view.slice(view.indexOf(HANDOFF_BEGIN), view.indexOf(HANDOFF_END) + HANDOFF_END.length);
  const asks = (view: string) =>
    block(view).split('## Pending asks\n')[1]!.split('\n<!--')[0]!.split('\n');

  it('prints one line per ref, the newest, and leaves the file complete', () => {
    ask(2, 'DEC-1', 'first wording');
    ask(1, 'DEC-1', 'second wording');
    const view = brief();
    expect(asks(view)).toEqual([
      '- 2026-12-06T12:00:00.000Z DEC-1 (second wording) [operator-only: money]',
    ]);
    const written = readHandoff(today()).content;
    expect(written).toContain('first wording');
    expect(written).toContain('## Outward actions');
  });

  it('counts asks older than 7 days on one line; the file lists them all', () => {
    ask(20, 'old-a', 'a');
    ask(8, 'old-b', 'b');
    ask(20, 'again', 'stale wording');
    ask(7, 'edge', 'exactly seven days');
    ask(1, 'again', 'asked again');
    const view = brief();
    expect(asks(view)).toEqual([
      '- 2026-11-30T12:00:00.000Z edge (exactly seven days) [operator-only: money]',
      '- 2026-12-06T12:00:00.000Z again (asked again) [operator-only: money]',
      '- 2 older asks (handoff read --full lists them)',
    ]);
    const full = readHandoff(today()).content;
    for (const ref of ['old-a', 'old-b', 'edge', 'again']) expect(full).toContain(ref);
  });

  it('shows only the count when every open ask is old, and (none) when there are none', () => {
    expect(asks(brief())).toEqual(['- (none)']);
    ask(30, 'old', 'a');
    expect(asks(brief())).toEqual(['- 1 older asks (handoff read --full lists them)']);
  });

  it('dropped needs --ref, closes every ask of the key, and a later ask reopens it', () => {
    expect(() => noteLedger(today(), { kind: 'dropped' })).toThrow(/--ref/);
    ask(3, 'k', 'one');
    ask(2, 'k', 'two');
    const { entry } = noteLedger(daysAgo(1), { kind: 'dropped', ref: 'k', summary: 'moot' });
    expect(entry).toMatchObject({ kind: 'dropped', ref: 'k', url: '', summary: 'moot' });
    expect(asks(brief())).toEqual(['- (none)']);
    ask(0, 'k', 'three');
    expect(asks(brief())).toEqual(['- 2026-12-07T12:00:00.000Z k (three) [operator-only: money]']);
  });

  it('keeps the prose and the file path, and falls back when there is no block', () => {
    const written = writeHandoff(today());
    appendFileSync(written.file, '\n## RESUME HERE\nmy notes\n');
    const result = readHandoff(today());
    const view = briefHandoffView(today(), result);
    expect(view).toContain('## RESUME HERE\nmy notes');
    expect(view.endsWith(written.file)).toBe(true);
    expect(briefHandoffView(today(), { ...result, content: 'just notes' })).toBe(
      `just notes\n\n${written.file}`,
    );
  });

  it('keeps the block within 4,000 bytes on a long history', () => {
    // 50 asks over 30 days on 40 keys, so 10 keys are asked twice.
    for (let i = 0; i < 50; i++) {
      ask(30 - (i * 30) / 49, `DEC-${1000 + (i % 40)}`, `May the planner proceed with item ${i}?`);
    }
    for (let i = 0; i < 40; i++) {
      noteLedger(daysAgo(1), { kind: 'commented', url: `https://example.test/issues/${i}` });
    }
    const withTranscript: HandoffOptions = {
      ...today(),
      transcript: { archiveDir: path.join(repo, '.claude', 'transcripts') },
    };
    const result = readHandoff(withTranscript);
    result.state.transcript = `digest ${'x'.repeat(12000)}`;
    const out = block(briefHandoffView(withTranscript, result));
    expect(result.content).toContain('## Transcript');
    expect(out).not.toContain('## Outward actions');
    expect(out).not.toContain('## Transcript');
    expect(out).toMatch(/- \d+ older asks \(handoff read --full lists them\)/);
    expect(Buffer.byteLength(out, 'utf-8')).toBeLessThanOrEqual(4000);
  });
});

describe('append-only guarantee', () => {
  it('a rewrite never drops, reorders or rewrites ledger lines', () => {
    noteLedger(opts, { kind: 'filed', url: 'https://x/a' });
    const file = ledgerPath(opts);
    appendFileSync(file, 'not json\n');
    noteLedger(opts, { kind: 'opened', url: 'https://x/b' });
    const before = readFileSync(file, 'utf-8');
    writeHandoff(opts);
    writeHandoff(opts);
    expect(readFileSync(file, 'utf-8')).toBe(before);
    expect(readLedger(file, 20).map((e) => e.url)).toEqual(['https://x/b', 'https://x/a']);
    expect(readLedger(path.join(repo, 'missing.jsonl'), 5)).toEqual([]);
  });
});
