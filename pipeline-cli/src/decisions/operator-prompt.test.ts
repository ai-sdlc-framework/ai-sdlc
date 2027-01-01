/**
 * AISDLC-1612 — a delegated operator answer cites a typed prompt in the caller's transcript.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { briefMessage } from '../hierarchy/brief-notify.js';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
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

/** A message the operator sent while the session was working. */
function queued(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    uuid: 'u-1',
    type: 'attachment',
    timestamp: '2026-12-14T09:00:00.000Z',
    attachment: {
      type: 'queued_command',
      prompt: `Yes, ${QUOTE}`,
      commandMode: 'prompt',
      origin: { kind: 'human' },
      humanTurn: true,
      ...over,
    },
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
    ['system source', line({ promptSource: 'system' }), /promptSource "system"/],
    ['slash command line', line({ promptSource: undefined }), /promptSource "undefined"/],
    ['plugin text', line({ origin: { kind: 'plugin' } }), /origin\.kind "plugin"/],
    ['queued peer message', queued({ origin: { kind: 'peer' } }), /origin\.kind "peer"/],
    ['queued without humanTurn', queued({ humanTurn: undefined }), /promptSource "undefined"/],
    ['queued isMeta', queued({ isMeta: true }), /isMeta/],
    ['another attachment', line({ type: 'attachment' }), /not a user prompt/],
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
      'quote only in pasted content with an id, after a bare closing tag',
      queued({
        prompt: `see <pasted_content id="d043">a</pasted_content> ${QUOTE}</pasted_content id="d043">`,
      }),
      /only inside/,
    ],
    [
      'quote only in an unclosed block',
      line({ message: { content: `see <pasted_content id="d043">${QUOTE}` } }),
      /only inside/,
    ],
    ['queued with another commandMode', queued({ commandMode: 'bash' }), /promptSource/],
    [
      'quote absent',
      line({ message: { content: 'something else entirely' } }),
      /not present in the prompt/,
    ],
    [
      'more than a day older than opened',
      line({ timestamp: '2026-12-13T07:59:59.000Z' }),
      /more than 24 hours older/,
    ],
    ['no timestamp', line({ timestamp: undefined }), /no readable timestamp/],
  ])('refuses: %s', (_name, rec, message) => {
    const r = check(rec);
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.reason).toMatch(message);
  });

  it.each(['typed', 'suggestion_accepted', 'queued'])('accepts promptSource %s', (promptSource) => {
    expect(check(line({ promptSource })).ok).toBe(true);
  });

  it('accepts a message sent while the session was working', () => {
    expect(check(queued())).toMatchObject({
      ok: true,
      evidence: { timestamp: '2026-12-14T09:00:00.000Z', quote: QUOTE },
    });
  });

  it('accepts a short quote only when it is the whole message', () => {
    expect(check(line({ message: { content: 'Yes' } }), 'Yes').ok).toBe(true);
    const part = check(line({ message: { content: 'Yes, but not now' } }), 'Yes,');
    expect(part.ok ? '' : part.reason).toMatch(/1 word\(s\); quote at least 3, or the whole/);
    const empty = check(line(), '  ');
    expect(empty.ok ? '' : empty.reason).toMatch(/quote is empty/);
  });

  it('accepts and marks an approval given up to a day before the record was opened', () => {
    const r = check(line({ timestamp: '2026-12-14T07:00:00.000Z' }));
    expect(r).toMatchObject({ ok: true, evidence: { beforeOpened: true } });
  });

  describe('after a /clear', () => {
    const title = (customTitle: string) => JSON.stringify({ type: 'custom-title', customTitle });
    const cite = (name?: string) => {
      writeFileSync(file, '');
      return checkOperatorPrompt({
        uuid: 'u-1',
        quote: QUOTE,
        openedAt: OPENED,
        transcript: { file, sessionId: 'sess-1', name },
      });
    };

    it('finds the prompt in an earlier transcript of the same session name', () => {
      writeFileSync(
        join(dir, 'old.jsonl'),
        ['bad "custom-title"', title('planner'), JSON.stringify(line())].join('\n'),
      );
      expect(cite('planner')).toMatchObject({ ok: true, evidence: { sessionId: 'old' } });
      expect(cite().ok).toBe(false);
      mkdirSync(join(dir, 'a.jsonl'));
      expect(cite('planner').ok).toBe(true);
    });

    it('refuses a transcript of another session name, and one last written too long ago', () => {
      const old = join(dir, 'old.jsonl');
      writeFileSync(old, [title('executor-1'), JSON.stringify(line())].join('\n'));
      const other = cite('planner');
      expect(other.ok ? '' : other.reason).toMatch(/no line with uuid/);
      writeFileSync(old, [title('planner'), JSON.stringify(line())].join('\n'));
      const stale = new Date('2026-12-13T07:00:00.000Z');
      utimesSync(old, stale, stale);
      expect(cite('planner').ok).toBe(false);
    });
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

  it('refuses when the opened time of the decision is unknown', () => {
    writeFileSync(file, JSON.stringify(line()));
    const r = checkOperatorPrompt({
      uuid: 'u-1',
      quote: QUOTE,
      openedAt: undefined,
      transcript: { file, sessionId: 'sess-1' },
    });
    expect(r.ok ? '' : r.reason).toMatch(/opened time of the decision is unknown/);
  });

  it('refuses the brief notice the framework types into the dispatch pane', () => {
    const notice = briefMessage('/r/.ai-sdlc/dispatch/briefs/a.md', '/r');
    const r = check(line({ message: { content: notice } }), 'Read it and ingest it.');
    expect(r.ok ? '' : r.reason).toMatch(/framework notice/);
  });

  it('accepts a prompt exactly 24 hours older than the record', () => {
    expect(check(line({ timestamp: '2026-12-13T08:00:00.000Z' })).ok).toBe(true);
  });

  it('reads the words the operator typed around a pasted block', () => {
    const content = `${QUOTE} <pasted_content id="d043">other words here</pasted_content id="d043">`;
    expect(check(line({ message: { content } })).ok).toBe(true);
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
      name: 'planner',
    });
    expect(resolveCallerTranscript('nobody', '/fallback', dir)).toBeUndefined();
  });
});
