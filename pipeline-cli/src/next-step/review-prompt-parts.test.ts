import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PART_BYTES,
  NEXT_PART_PREFIX,
  PART_MAX_LINES,
  partByteLimit,
  partHeader,
  splitPromptBodies,
  writePromptParts,
} from './review-prompt-parts.js';

const MARKER = '<!-- ai-sdlc:nonce:abc -->';
const TAIL = `\n\nDiff-binding token (for attestation, do not omit from your response): ${MARKER}\n`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prompt-parts-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (name: string, content: string): string => {
  const f = join(dir, name);
  writeFileSync(f, content, 'utf8');
  return f;
};

/** About 110 KB over 1,700 lines, like the prompt that failed PR #3425. */
function bigPrompt(): string {
  const lines: string[] = [];
  for (let i = 0; i < 1700; i++) lines.push(`+const line${i} = '${'x'.repeat(55)}';`);
  return lines.join('\n');
}

/** Undo the header and the next-part line of one part file. */
function unwrap(text: string, last: boolean): string {
  const afterHeader = text.slice(text.indexOf('\n\n') + 2);
  if (last) return afterHeader;
  return afterHeader.slice(0, afterHeader.lastIndexOf(`\n${NEXT_PART_PREFIX}`));
}

describe('writePromptParts', () => {
  it('writes a prompt at the limit as one identical file with no parts', () => {
    const text = `small prompt${TAIL}`;
    const r = writePromptParts(text, 'review-r1-a.md', {}, write);
    expect(r.promptParts).toBeUndefined();
    expect(r.promptFile).toBe(join(dir, 'review-r1-a.md'));
    expect(readFileSync(r.promptFile, 'utf8')).toBe(text);
  });

  it('splits a large prompt into chained parts with the marker only on the last line of the last', () => {
    const text = `${bigPrompt()}${TAIL}`;
    expect(Buffer.byteLength(text)).toBeGreaterThan(106_000);
    expect(text.split('\n').length).toBeGreaterThan(1660);
    const r = writePromptParts(text, 'review-r2-a.md', {}, write);
    const parts = r.promptParts!;
    expect(parts.length).toBeGreaterThan(2);
    expect(r.promptFile).toBe(parts[0]);
    const n = parts.length;
    parts.forEach((p, i) => {
      const body = readFileSync(p, 'utf8');
      expect(p).toBe(join(dir, `review-r2-a.part-${i + 1}-of-${n}.md`));
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(DEFAULT_PART_BYTES);
      expect(body.split('\n').length).toBeLessThanOrEqual(PART_MAX_LINES);
      expect(body.startsWith(partHeader(i + 1, n))).toBe(true);
      if (i < n - 1) {
        expect(body.endsWith(`${NEXT_PART_PREFIX}${parts[i + 1]}\n`)).toBe(true);
        expect(body).not.toContain(MARKER);
      } else {
        expect(body.endsWith(`${MARKER}\n`)).toBe(true);
        expect(body).not.toContain(NEXT_PART_PREFIX);
      }
    });
  });

  it('joins back to the original prompt byte for byte', () => {
    const text = `${bigPrompt()}${TAIL}`;
    const { promptParts } = writePromptParts(text, 'review-r1-a.md', {}, write);
    const joined = promptParts!
      .map((p, i) => unwrap(readFileSync(p, 'utf8'), i === promptParts!.length - 1))
      .join('');
    expect(joined).toBe(text);
  });

  it('changes the number of parts with AI_SDLC_REVIEW_PROMPT_PART_BYTES', () => {
    const text = `${bigPrompt()}${TAIL}`;
    const dflt = writePromptParts(text, 'a.md', {}, write).promptParts!.length;
    const small = writePromptParts(
      text,
      'b.md',
      { AI_SDLC_REVIEW_PROMPT_PART_BYTES: '10000' },
      write,
    ).promptParts!.length;
    const huge = writePromptParts(
      text,
      'c.md',
      { AI_SDLC_REVIEW_PROMPT_PART_BYTES: '5000000' },
      write,
    );
    expect(small).toBeGreaterThan(dflt);
    // The line limit still splits a prompt the byte limit would keep whole.
    expect(huge.promptParts!.length).toBeGreaterThan(1);
  });

  it('keeps one line longer than the limit whole in a part of its own', () => {
    const long = 'y'.repeat(60_000);
    const text = `before\n${long}\nafter${TAIL}`;
    const { promptParts } = writePromptParts(text, 'review-r1-a.md', {}, write);
    const parts = promptParts!;
    expect(parts).toHaveLength(3);
    const mid = readFileSync(parts[1], 'utf8');
    expect(mid).toContain(`${long}\n`);
    expect(readFileSync(parts[0], 'utf8')).not.toContain('yyyy');
    expect(readFileSync(parts[2], 'utf8')).not.toContain('yyyy');
    const joined = parts.map((p, i) => unwrap(readFileSync(p, 'utf8'), i === 2)).join('');
    expect(joined).toBe(text);
  });

  it('writes a single over-long line as one file', () => {
    const text = 'z'.repeat(50_000);
    const r = writePromptParts(text, 'review-r1-a.md', {}, write);
    expect(r.promptParts).toBeUndefined();
    expect(readFileSync(r.promptFile, 'utf8')).toBe(text);
  });
});

describe('partByteLimit', () => {
  it('uses the default unless the override is a positive integer', () => {
    expect(partByteLimit({})).toBe(DEFAULT_PART_BYTES);
    expect(partByteLimit({ AI_SDLC_REVIEW_PROMPT_PART_BYTES: 'abc' })).toBe(DEFAULT_PART_BYTES);
    expect(partByteLimit({ AI_SDLC_REVIEW_PROMPT_PART_BYTES: '-5' })).toBe(DEFAULT_PART_BYTES);
    expect(partByteLimit({ AI_SDLC_REVIEW_PROMPT_PART_BYTES: '1234' })).toBe(1234);
  });
});

describe('splitPromptBodies', () => {
  it('returns no bodies for empty text and keeps text without a trailing newline', () => {
    expect(splitPromptBodies('', 1000)).toEqual([]);
    expect(splitPromptBodies('a\nb', 1000).join('')).toBe('a\nb');
  });
});
