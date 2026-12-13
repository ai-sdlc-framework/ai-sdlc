// AISDLC-1575: one handoff path per planner rotation, a proof that names a stray file, and the read warning.
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { handoffPath, writeHandoff } from './handoff.js';
import { checkHandoffProof, markRotation, newerResumeElsewhere } from './handoff-proof.js';
import { readRotateRequest } from './rotate-request.js';

let tmp: string;
let boardDir: string;
let memory: string;
const before = new Date('2026-12-12T23:59:50.000Z');
const after = new Date('2026-12-13T00:00:10.000Z');
const resume = (text: string) => `## RESUME HERE\n${text}\n`;
const day = (stamp: string) => path.join(memory, `project_planner_handoff_${stamp}.md`);
const touch = (file: string, when: Date) => utimesSync(file, when, when);

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'handoff-rotation-path-'));
  boardDir = path.join(tmp, '.ai-sdlc', 'dispatch');
  memory = path.join(tmp, '.claude', 'memory');
  mkdirSync(boardDir, { recursive: true });
  mkdirSync(memory, { recursive: true });
});
afterEach(() => removeFixtureDir(tmp));

describe('one handoff path per rotation (AISDLC-1575 AC-2)', () => {
  it('mark at 23:59:50Z, the session edit and the write after midnight all use the same file', () => {
    const marked = markRotation('planner', 'p1', { boardDir, now: () => before });
    expect(marked.file).toBe(day('2026_12_12'));
    expect(readRotateRequest(boardDir, 'p1')?.file).toBe(day('2026_12_12'));
    // the session runs `handoff write --pin` and rewrites the RESUME block in the named file
    writeHandoff({ role: 'planner', name: 'p1', boardDir, now: () => before, pin: marked.file });
    writeFileSync(marked.file, readFileSync(marked.file, 'utf-8') + resume('eight RFC answers'));
    // the module's write runs after midnight
    const w = writeHandoff({
      role: 'planner',
      name: 'p1',
      boardDir,
      now: () => after,
      pin: marked.file,
    });
    expect(w.file).toBe(marked.file);
    expect(readFileSync(marked.file, 'utf-8')).toContain('eight RFC answers');
    // without the pin the clock moves the write to the next day's file: the fault
    expect(handoffPath({ role: 'planner', name: 'p1', boardDir }, after)).toBe(day('2026_12_13'));
  });

  it('refuses a pin that is not a dated planner handoff in the memory directory', () => {
    for (const pin of [path.join(tmp, 'other.md'), path.join(memory, 'MEMORY.md')])
      expect(() => handoffPath({ role: 'planner', boardDir, pin }, after)).toThrow(/not a planner/);
  });

  it('reuses the recorded request and path while its baseline still matches', () => {
    const first = markRotation('planner', 'p1', { boardDir, now: () => before });
    const again = markRotation('planner', 'p1', { boardDir, now: () => after });
    expect(again).toMatchObject({ since: first.since, file: first.file });
  });
});

describe('the proof names a stray handoff file (AISDLC-1575 AC-3)', () => {
  const mark = () => markRotation('planner', 'p1', { boardDir, now: () => before });

  it('refuses when the RESUME block was rewritten in another handoff file, naming both paths', () => {
    writeFileSync(day('2026_12_12'), resume('old'));
    const m = mark();
    writeFileSync(day('2026_12_13'), resume('eight RFC answers'));
    touch(day('2026_12_13'), after);
    writeHandoff({ role: 'planner', name: 'p1', boardDir, now: () => after, pin: m.file });
    const r = checkHandoffProof('planner', 'p1', m.since, { boardDir, now: () => after });
    expect(r.proven).toBe(false);
    expect(r.reason).toContain(day('2026_12_13'));
    expect(r.reason).toContain(day('2026_12_12'));
  });

  it('refuses when the reply names another file than the rotation file', () => {
    writeFileSync(day('2026_12_12'), resume('old'));
    const m = mark();
    const r = checkHandoffProof('planner', 'p1', m.since, {
      boardDir,
      now: () => after,
      reply: 'Done: project_planner_handoff_2026_12_13.md',
    });
    expect(r.proven).toBe(false);
    expect(r.reason).toContain(day('2026_12_13'));
    expect(r.reason).toContain(day('2026_12_12'));
  });

  it('proves a block rewritten in the rotation file, even when the clock has moved on', () => {
    writeFileSync(day('2026_12_12'), resume('old'));
    const m = mark();
    writeFileSync(day('2026_12_12'), resume('new'));
    touch(day('2026_12_12'), after);
    const r = checkHandoffProof('planner', 'p1', m.since, {
      boardDir,
      now: () => after,
      reply: day('2026_12_12').replace(memory, '$MEM'),
    });
    expect(r).toMatchObject({ proven: true, file: day('2026_12_12') });
  });

  it('ignores an unreadable memory directory and a non-planner role', () => {
    const m = mark();
    expect(checkHandoffProof('planner', 'p1', m.since, { boardDir }).reason).toContain(
      'does not exist',
    );
    expect(newerResumeElsewhere(path.join(tmp, 'nowhere', 'x.md'))).toBeUndefined();
  });
});

describe('newerResumeElsewhere (AISDLC-1575 AC-4)', () => {
  it('names another day with a newer, different RESUME block; not an inherited one', () => {
    writeFileSync(day('2026_12_13'), resume('stale'));
    touch(day('2026_12_13'), before);
    writeFileSync(day('2026_12_12'), resume('eight RFC answers'));
    touch(day('2026_12_12'), after);
    const hit = newerResumeElsewhere(day('2026_12_13'));
    expect(hit?.file).toBe(day('2026_12_12'));
    // same block in both files: nothing newer to report
    writeFileSync(day('2026_12_13'), resume('eight RFC answers'));
    touch(day('2026_12_13'), before);
    expect(newerResumeElsewhere(day('2026_12_13'))).toBeUndefined();
    // the older file is not newer than the one read
    expect(newerResumeElsewhere(day('2026_12_12'))).toBeUndefined();
  });

  it('picks the newest of several files and skips ones without a block', () => {
    writeFileSync(day('2026_12_13'), resume('a'));
    touch(day('2026_12_13'), before);
    writeFileSync(day('2026_12_11'), resume('b'));
    touch(day('2026_12_11'), after);
    writeFileSync(day('2026_12_12'), resume('c'));
    touch(day('2026_12_12'), new Date(after.getTime() + 5000));
    writeFileSync(day('2026_12_10'), 'no block');
    touch(day('2026_12_10'), new Date(after.getTime() + 9000));
    expect(newerResumeElsewhere(day('2026_12_13'))?.file).toBe(day('2026_12_12'));
  });
});
