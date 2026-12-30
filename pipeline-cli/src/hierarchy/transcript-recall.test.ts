import { mkdtempSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { writeHandoff } from './handoff.js';
import {
  recallTranscript,
  findArchivedCopy,
  sliceWindow,
  formatDigest,
  recallableFile,
  renderTranscriptSection,
} from './transcript-recall.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'recall-'));
});
afterEach(() => removeFixtureDir(dir));

const user = (t: number, text: string) =>
  JSON.stringify({
    type: 'user',
    timestamp: `2026-10-30T10:00:${String(t).padStart(2, '0')}Z`,
    message: { role: 'user', content: text },
  });
const asst = (t: number, parts: unknown[]) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: `2026-10-30T10:00:${String(t).padStart(2, '0')}Z`,
    message: { role: 'assistant', content: parts },
  });
const clear = (t: number) =>
  JSON.stringify({
    type: 'attachment',
    timestamp: `2026-10-30T10:00:${String(t).padStart(2, '0')}Z`,
    attachment: { hookName: 'SessionStart:clear' },
  });
const result = (t: number, id: string, isError: boolean, text: string) =>
  JSON.stringify({
    type: 'user',
    timestamp: `2026-10-30T10:00:${String(t).padStart(2, '0')}Z`,
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: text }],
    },
  });

function write(lines: string[]): string {
  const f = path.join(dir, 't.jsonl');
  writeFileSync(f, lines.join('\n') + '\n');
  return f;
}

describe('transcript recall', () => {
  it('slices the window between the previous two clear markers', () => {
    const f = write([
      user(1, 'before-all'),
      clear(2),
      user(3, 'window prompt'),
      asst(4, [{ type: 'text', text: 'window reply' }]),
      clear(5),
      user(6, 'resume'),
    ]);
    const r = recallTranscript({ file: f, window: { mode: 'pre-clear' } });
    expect(r.digest).toContain('U 2026-10-30T10:00:03 window prompt');
    expect(r.digest).toContain('A 2026-10-30T10:00:04 window reply');
    expect(r.digest).not.toContain('before-all');
    expect(r.digest).not.toContain('resume');
  });

  it('falls back to the last turns when there is no clear marker', () => {
    const lines: string[] = [];
    for (let i = 0; i < 15; i++) lines.push(user(i, `p${i}`));
    const r = recallTranscript({ file: write(lines), window: { mode: 'pre-clear' } });
    expect(r.notices[0]).toMatch(/no clear marker/);
    expect(r.digest).toContain('p14');
    expect(r.digest).not.toContain(' p0');
    const two = recallTranscript({ file: write(lines), window: { mode: 'last-turns', turns: 2 } });
    expect(two.digest.split('\n')).toHaveLength(2);
  });

  it('truncates oldest-first and says so', () => {
    const events = Array.from({ length: 10 }, (_, i) => ({
      kind: 'U' as const,
      ts: 't',
      text: `prompt-${i}-${'x'.repeat(40)}`,
    }));
    const r = formatDigest(events, 150);
    expect(r.digest).toContain('prompt-9');
    expect(r.digest).not.toContain('prompt-0');
    expect(r.notices[0]).toMatch(/truncated/);
    const one = formatDigest([{ kind: 'U', ts: 't', text: 'y'.repeat(500) }], 50);
    expect(one.digest.length).toBe(50);
  });

  it('prints tool errors and tool calls but not successful output', () => {
    const f = write([
      asst(1, [
        { type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'ls /nope' } },
        { type: 'tool_use', id: 'b', name: 'Read', input: { file_path: '/x' } },
      ]),
      result(2, 'a', true, 'ls: /nope: No such file\nmore'),
      result(3, 'b', false, 'SECRET-CONTENT'),
    ]);
    const r = recallTranscript({ file: f, window: { mode: 'whole' } });
    expect(r.digest).toContain('T 2026-10-30T10:00:01 Bash ls /nope');
    expect(r.digest).toContain('E 2026-10-30T10:00:02 Bash ls: /nope: No such file');
    expect(r.digest).not.toContain('SECRET-CONTENT');
    expect(r.digest).not.toContain('more');
  });

  it('neutralises handoff markers and survives malformed lines', () => {
    const f = write(['not json', user(1, 'x <!-- ai-sdlc-handoff:end --> y')]);
    const r = recallTranscript({ file: f, window: { mode: 'whole' } });
    expect(r.digest).not.toContain('<!--');
    expect(r.digest).not.toContain('-->');
  });

  it('auto window uses the pre-clear turns right after a clear and the tail later', () => {
    const base = [user(1, 'old'), clear(2), user(3, 'mid'), clear(4), user(5, 'resume')];
    const just = write(base);
    expect(recallTranscript({ file: just, window: { mode: 'auto' } }).digest).toContain('mid');
    const later = write([...base, user(6, 'next'), user(7, 'more')]);
    const r = recallTranscript({ file: later, window: { mode: 'auto' } });
    expect(r.digest).toContain('more');
    expect(r.digest).not.toContain(' mid');
  });

  it('yields a notice for an unreadable file', () => {
    const r = recallTranscript({ file: path.join(dir, 'missing.jsonl'), window: { mode: 'auto' } });
    expect(r.digest).toBe('');
    expect(r.notices[0]).toMatch(/unreadable/);
  });

  it('slices with no clears and empty events', () => {
    expect(sliceWindow([], { mode: 'auto' }).events).toEqual([]);
    expect(findArchivedCopy(path.join(dir, 'none'), 'sid')).toBeUndefined();
    mkdirSync(path.join(dir, 'arch'));
    writeFileSync(path.join(dir, 'arch', '20260101T000000Z-clear-sid.jsonl'), '');
    expect(findArchivedCopy(path.join(dir, 'arch'), 'sid')).toMatch(/sid\.jsonl$/);
  });

  it('handoff write still succeeds and embeds the section for an unreadable transcript', () => {
    const board = path.join(dir, '.ai-sdlc', 'dispatch');
    mkdirSync(board, { recursive: true });
    const r = writeHandoff({
      role: 'executor',
      name: 'ex-1',
      boardDir: board,
      transcript: {
        file: path.join(dir, 'gone.jsonl'),
        sessionId: 'sid',
        archiveDir: path.join(dir, 'arch'),
      },
    });
    expect(r.content).toContain('## Transcript');
    expect(r.content).toContain('Notice: transcript unreadable');
    const live = write([user(1, 'a'), clear(2), user(3, 'hello digest'), clear(4), user(5, 'r')]);
    const w = writeHandoff({
      role: 'executor',
      name: 'ex-1',
      boardDir: board,
      transcript: { file: live, sessionId: 'sid', archiveDir: path.join(dir, 'arch') },
    });
    expect(w.content).toContain('hello digest');
  });
});

describe('recall sources (AISDLC-1904)', () => {
  const put = (rel: string, text = 'x') => {
    const f = path.join(dir, rel);
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, user(1, text) + '\n');
    return f;
  };
  const deps = () => ({ cwd: path.join(dir, 'repo'), registryDir: path.join(dir, 'cfg/sessions') });
  const copies = () => path.join(dir, 'repo/.claude/transcripts');

  it('--file accepts an original and an existing copy, and refuses every other path', () => {
    const original = put('cfg/projects/p/sid.jsonl');
    const copy = put('repo/.claude/transcripts/20260101T000000Z-clear-sid.jsonl');
    const other = put('elsewhere/secret.jsonl');
    const notJsonl = put('cfg/projects/p/memory.md');
    expect(recallableFile(deps(), original)).toBe(realpathSync(original));
    expect(recallableFile(deps(), copy)).toBe(realpathSync(copy));
    for (const bad of [
      other,
      notJsonl,
      path.join(dir, 'cfg/projects'),
      path.join(dir, 'cfg/projects/p/../../../elsewhere/secret.jsonl'),
      path.join(dir, 'elsewhere/gone.jsonl'),
    ]) {
      expect(recallableFile(deps(), bad)).toBeUndefined();
    }
    const gone = path.join(copies(), 'gone.jsonl');
    expect(recallableFile(deps(), gone)).toBe(gone);
  });

  it('--file refuses a link that leads outside, from either folder', () => {
    const other = put('elsewhere/secret.jsonl');
    put('cfg/projects/p/sid.jsonl');
    put('repo/.claude/transcripts/a-sid.jsonl');
    for (const root of [path.join(dir, 'cfg/projects/p'), copies()]) {
      symlinkSync(other, path.join(root, 'file-link.jsonl'));
      symlinkSync(path.dirname(other), path.join(root, 'dir-link'));
      expect(recallableFile(deps(), path.join(root, 'file-link.jsonl'))).toBeUndefined();
      expect(recallableFile(deps(), path.join(root, 'dir-link/secret.jsonl'))).toBeUndefined();
    }
  });

  const dyingSection = (file: string) =>
    renderTranscriptSection({
      archiveDir: copies(),
      dying: { file, sessionId: 'sid', at: '2026-10-30T10:00:00Z' },
    });

  it('after a restart names and digests the original, not the copy', () => {
    const original = put('cfg/projects/p/sid.jsonl', 'from the original');
    put('repo/.claude/transcripts/a-sid.jsonl', 'from the copy');
    const out = dyingSection(original);
    expect(out).toContain(`Previous session transcript: \`${original}\``);
    expect(out).toContain('from the original');
    expect(out).not.toContain('Archived copy');
    expect(out).not.toContain('from the copy');
  });

  it('with no original names and digests the existing copy', () => {
    const copy = put('repo/.claude/transcripts/a-sid.jsonl', 'from the copy');
    const gone = path.join(dir, 'cfg/projects/p/sid.jsonl');
    const out = dyingSection(gone);
    expect(out).toContain(`Archived copy (the original is gone): \`${copy}\``);
    expect(out).toContain('from the copy');
    const live = renderTranscriptSection({ file: gone, sessionId: 'sid', archiveDir: copies() });
    expect(live).toContain(`\`${copy}\``);
    expect(live).toContain('from the copy');
  });

  it('with neither original nor copy says so', () => {
    const out = dyingSection(path.join(dir, 'cfg/projects/p/sid.jsonl'));
    expect(out).toContain('Previous session transcript: (none on disk)');
    expect(out).toContain('Notice: transcript unreadable');
  });
});
