import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DEFAULT_MAX_CHARS } from './transcript-recall.js';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  detectStaleHandoff,
  readHandoffWritten,
  readStaleRecord,
  recallPrevious,
  recordHandoffWritten,
  renderStaleSection,
  staleHandoffForRead,
} from './stale-handoff.js';

let tmp: string;
let board: string;
const T0 = new Date('2026-11-28T18:00:00.000Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

const line = (kind: 'user' | 'clear', when: Date, text = 'x') =>
  JSON.stringify(
    kind === 'clear'
      ? {
          type: 'attachment',
          attachment: { hookName: 'SessionStart:clear' },
          timestamp: when.toISOString(),
        }
      : { type: 'user', message: { role: 'user', content: text }, timestamp: when.toISOString() },
  ) + '\n';

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'stale-handoff-'));
  board = path.join(tmp, 'dispatch');
  mkdirSync(board, { recursive: true });
});
afterEach(() => removeFixtureDir(tmp));

describe('detectStaleHandoff', () => {
  const file = () => path.join(tmp, 'A.jsonl');
  const src = () => ({ file: file(), sessionId: 'A', archiveDir: tmp });

  it('knows nothing without a live transcript', () => {
    expect(detectStaleHandoff(board, 'p', { archiveDir: tmp }, T0)).toBeUndefined();
  });

  it('a transcript with no clear marker is not stale', () => {
    writeFileSync(file(), line('user', at(1)));
    expect(detectStaleHandoff(board, 'p', src(), T0)).toBeUndefined();
  });

  it('a clear before the handoff write, or one with no turns before it, is not stale', () => {
    writeFileSync(file(), line('user', at(1)) + line('clear', at(2)));
    recordHandoffWritten(board, 'p', src(), at(3));
    expect(detectStaleHandoff(board, 'p', src(), at(4))).toBeUndefined();
    const b = path.join(tmp, 'B.jsonl');
    writeFileSync(b, line('clear', at(1)));
    expect(
      detectStaleHandoff(board, 'q', { file: b, sessionId: 'B', archiveDir: tmp }, at(2)),
    ).toBeUndefined();
  });

  it('a clear with turns and no handoff ever written is stale from the first turn', () => {
    writeFileSync(file(), line('user', at(1), 'work') + line('clear', at(2)));
    expect(detectStaleHandoff(board, 'p', src(), at(3))).toMatchObject({
      kind: 'clear',
      handoffAt: null,
      activity: 1,
      previousSessionId: 'A',
    });
  });

  it('a previous session with no turns after the write falls through to the clear check', () => {
    const old = path.join(tmp, 'old.jsonl');
    writeFileSync(old, line('user', at(-5)));
    recordHandoffWritten(board, 'p', { file: old }, at(0));
    writeFileSync(file(), line('user', at(1)));
    expect(detectStaleHandoff(board, 'p', src(), at(2))).toBeUndefined();
  });

  it('an invalid session name never throws', () => {
    writeFileSync(file(), line('user', at(1)) + line('clear', at(2)));
    expect(detectStaleHandoff(board, '../x', src(), at(3))).toBeUndefined();
    expect(staleHandoffForRead(board, '../x', src(), at(3))).toBeUndefined();
  });
});

describe('records', () => {
  it('ignores malformed records', () => {
    mkdirSync(path.join(board, 'handoff'), { recursive: true });
    writeFileSync(path.join(board, 'handoff', 'stale-p.json'), '{"x":1}');
    writeFileSync(path.join(board, 'handoff', 'written-p.json'), 'not json');
    expect(readStaleRecord(board, 'p')).toBeUndefined();
    expect(readHandoffWritten(board, 'p')).toBeUndefined();
  });

  it('a write with no live transcript records the write but no seen session', () => {
    recordHandoffWritten(board, 'p', {}, T0);
    expect(readHandoffWritten(board, 'p')).toEqual({ at: T0.toISOString() });
    expect(staleHandoffForRead(board, 'p', { archiveDir: tmp }, at(1))).toBeUndefined();
  });
});

describe('renderStaleSection and recallPrevious', () => {
  it('renders an unknown clear time and session id without failing', () => {
    const text = renderStaleSection(
      {
        previousTranscript: '/t.jsonl',
        kind: 'restart',
        handoffAt: null,
        activity: 2,
        detectedAt: T0.toISOString(),
      },
      'planner',
      'planner',
    );
    expect(text).toContain('The previous session ended');
    expect(text).toContain('--role planner --name planner --previous');
  });

  it('reports an unreadable or empty previous transcript as notices', () => {
    const base = { kind: 'restart' as const, handoffAt: null, activity: 1, detectedAt: '' };
    expect(
      recallPrevious({ ...base, previousTranscript: path.join(tmp, 'missing.jsonl') }).notices,
    ).toEqual(['transcript unreadable: missing.jsonl']);
    const empty = path.join(tmp, 'empty.jsonl');
    writeFileSync(empty, '');
    expect(recallPrevious({ ...base, previousTranscript: empty }).notices).toContain(
      'no digestible turns in the previous transcript',
    );
  });

  it('a clear record whose marker is gone digests the whole tail', () => {
    const f = path.join(tmp, 'c.jsonl');
    writeFileSync(f, line('user', at(1), 'before'));
    appendFileSync(f, line('user', at(3), 'after'));
    const r = recallPrevious({
      previousTranscript: f,
      kind: 'clear',
      clearAt: '2026-11-28T18:02:00',
      handoffAt: null,
      activity: 1,
      detectedAt: '',
    });
    expect(r.digest).toContain('before');
    expect(r.digest).toContain('after');
  });

  it('digests only turns after the last handoff write and names its timestamp', () => {
    const f = path.join(tmp, 'w.jsonl');
    writeFileSync(f, line('user', at(1), 'old work'));
    appendFileSync(
      f,
      JSON.stringify({
        type: 'assistant',
        timestamp: at(2).toISOString(),
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'x',
              name: 'Bash',
              input: { command: 'cli-hierarchy handoff write --role planner' },
            },
          ],
        },
      }) + '\n',
    );
    appendFileSync(f, line('user', at(3), 'new work'));
    const rec = {
      previousTranscript: f,
      kind: 'restart' as const,
      handoffAt: null,
      activity: 1,
      detectedAt: '',
    };
    const r = recallPrevious(rec);
    expect(r.digest).toContain('new work');
    expect(r.digest).not.toContain('old work');
    expect(r.notices).toContain('digest starts after the handoff write at 2026-11-28T18:02:00');
    const big = recallPrevious(rec, 10, 4);
    expect(big.digest.length).toBeLessThanOrEqual(4);
  });

  it('default cap is at most 4000 characters', () => {
    expect(DEFAULT_MAX_CHARS).toBeLessThanOrEqual(4000);
  });
});
