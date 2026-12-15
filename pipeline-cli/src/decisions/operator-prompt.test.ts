/**
 * AISDLC-1612 — a delegated operator answer cites a typed prompt in the caller's transcript.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkOperatorPrompt, resolveCallerTranscript } from './operator-prompt.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const OPENED = '2026-12-14T08:00:00.000Z';
const QUOTE = 'defer the Apple Developer ID';

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'operator-prompt-'));
  file = join(dir, 'session.jsonl');
});
afterEach(() => removeFixtureDir(dir));

function line(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    uuid: 'u-1',
    type: 'user',
    origin: { kind: 'human' },
    promptSource: 'typed',
    timestamp: '2026-12-14T09:00:00.000Z',
    message: { role: 'user', content: `Please ${QUOTE} for now.` },
    ...over,
  };
}

function check(
  rec: Record<string, unknown> | null,
  quote = QUOTE,
  openedAt: string | undefined = OPENED,
) {
  writeFileSync(
    file,
    ['not json u-1', JSON.stringify({ uuid: 'other' }), rec ? JSON.stringify(rec) : ''].join('\n'),
  );
  return checkOperatorPrompt({
    uuid: 'u-1',
    quote,
    openedAt,
    transcript: { file, sessionId: 'sess-1' },
  });
}

describe('checkOperatorPrompt', () => {
  it('accepts a typed human prompt containing the quote and returns the evidence', () => {
    expect(check(line(), '  defer the   Apple\nDeveloper ID ')).toEqual({
      ok: true,
      evidence: {
        uuid: 'u-1',
        sessionId: 'sess-1',
        timestamp: '2026-12-14T09:00:00.000Z',
        quote: QUOTE,
      },
    });
  });

  it('reads block-array content', () => {
    const r = check(
      line({ message: { content: [{ type: 'text', text: `ok ${QUOTE}` }, { type: 'image' }] } }),
    );
    expect(r.ok).toBe(true);
  });

  it.each([
    ['uuid not found', null, /no line with uuid u-1/],
    ['not a user line', line({ type: 'assistant' }), /not a user prompt/],
    [
      'task notification',
      line({ origin: { kind: 'task-notification' }, promptSource: 'system' }),
      /origin\.kind "task-notification"/,
    ],
    ['isMeta', line({ isMeta: true }), /isMeta/],
    ['not typed', line({ promptSource: 'system' }), /promptSource "system"/],
    ['no content', line({ message: {} }), /not present/],
    [
      'quote only in reminder',
      line({ message: { content: `hi <system-reminder>${QUOTE}</system-reminder>` } }),
      /only inside a <system-reminder>/,
    ],
    [
      'quote only in notification',
      line({ message: { content: `<task-notification>\n${QUOTE}\n</task-notification>` } }),
      /only inside/,
    ],
    [
      'quote only in pasted content',
      line({ message: { content: `<pasted_content>${QUOTE}</pasted_content>` } }),
      /only inside/,
    ],
    [
      'quote absent',
      line({ message: { content: 'something else entirely' } }),
      /not present in the prompt/,
    ],
    [
      'older than opened',
      line({ timestamp: '2026-12-14T07:00:00.000Z' }),
      /not newer than the decision's opened/,
    ],
    ['no timestamp', line({ timestamp: undefined }), /no readable timestamp/],
  ])('refuses: %s', (_name, rec, message) => {
    const r = check(rec);
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.reason).toMatch(message);
  });

  it('refuses a quote under 3 words before reading anything', () => {
    const r = checkOperatorPrompt({
      uuid: 'u-1',
      quote: 'two words',
      openedAt: OPENED,
      transcript: undefined,
    });
    expect(r.ok ? '' : r.reason).toMatch(/2 word\(s\); at least 3/);
    const empty = checkOperatorPrompt({
      uuid: 'u-1',
      quote: '  ',
      openedAt: OPENED,
      transcript: undefined,
    });
    expect(empty.ok ? '' : empty.reason).toMatch(/0 word/);
  });

  it('refuses without a transcript, and when the file is missing', () => {
    const none = checkOperatorPrompt({
      uuid: 'u-1',
      quote: QUOTE,
      openedAt: OPENED,
      transcript: undefined,
    });
    expect(none.ok ? '' : none.reason).toMatch(/no readable transcript/);
    const gone = checkOperatorPrompt({
      uuid: 'u-1',
      quote: QUOTE,
      openedAt: OPENED,
      transcript: { file: join(dir, 'missing.jsonl'), sessionId: 's' },
    });
    expect(gone.ok ? '' : gone.reason).toMatch(/does not exist/);
  });

  it('skips the age check when the decision has no opened time', () => {
    expect(check(line(), QUOTE, undefined).ok).toBe(true);
  });
});

describe('resolveCallerTranscript', () => {
  it('maps a roster session name to its transcript through the registry', () => {
    mkdirSync(join(dir, 'sessions'));
    writeFileSync(
      join(dir, 'sessions', '1.json'),
      JSON.stringify({ pid: 1, name: 'planner', sessionId: 'abc', cwd: '/x/y' }),
    );
    expect(resolveCallerTranscript('planner', '/fallback', dir)).toEqual({
      file: join(dir, 'projects', '-x-y', 'abc.jsonl'),
      sessionId: 'abc',
    });
    expect(resolveCallerTranscript('nobody', '/fallback', dir)).toBeUndefined();
  });
});
