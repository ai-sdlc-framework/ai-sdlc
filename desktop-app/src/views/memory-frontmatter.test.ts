import { describe, expect, it } from 'vitest';
import { splitMemory } from './memory-frontmatter.js';

describe('splitMemory', () => {
  it('reads CRLF, a byte order mark and quoted values', () => {
    expect(splitMemory("\uFEFF---\r\nname: 'A: b'\r\n---\r\nbody")).toEqual({
      meta: [{ key: 'name', value: 'A: b' }],
      body: 'body',
    });
  });

  it('keeps a file with no closed block whole', () => {
    for (const src of ['plain', '---\nname: a\nno end', 'a\n---\nb: c\n---\n'])
      expect(splitMemory(src)).toEqual({ meta: [], body: src });
  });

  it('accepts an empty block', () => {
    expect(splitMemory('---\n---\nbody')).toEqual({ meta: [], body: 'body' });
  });
});
