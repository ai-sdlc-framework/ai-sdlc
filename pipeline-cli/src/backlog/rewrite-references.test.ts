import { describe, expect, it } from 'vitest';
import { repointReferences } from './rewrite-references.js';

const OLD = "backlog/tasks/aisdlc-1 - it's a b.md";
const NEW = "backlog/completed/aisdlc-1 - it's a b.md";
const doc = (refs: string, eol = '\n'): string =>
  ['---', 'id: AISDLC-2', refs, 'title: x', '---', '', `body ${OLD}`].join(eol);

describe('repointReferences (AISDLC-1727)', () => {
  it.each([
    ['double quoted', (p: string) => `references:\n  - "${p}"`],
    ['single quoted', (p: string) => `references:\n  - '${p.replace("'", "''")}'`],
    ['trailing comment', (p: string) => `references:\n  - "${p}" # why`],
    ['unindented list', (p: string) => `references:\n- ${p}`],
    ['inline list', (p: string) => `references: [a.ts, "${p}", b.ts]`],
    ['multi-line inline list', (p: string) => `references:  [\n  a.ts,\n  "${p}",\n]`],
  ])('repoints a %s entry', (_name, refs) => {
    expect(repointReferences(doc(refs(OLD)), OLD)).toBe(doc(refs(NEW)));
  });

  it('keeps CRLF line endings', () => {
    const refs = (p: string): string => `references:\r\n  - ${p}`;
    expect(repointReferences(doc(refs(OLD), '\r\n'), OLD)).toBe(doc(refs(NEW), '\r\n'));
  });

  it.each([
    ['no frontmatter', `references:\n  - ${OLD}\n`],
    ['no references key', doc(`dependencies:\n  - ${OLD}`)],
    ['a path under another key after the list', doc(`references:\n  - a.ts\nother:\n  - ${OLD}`)],
    ['a longer path', doc(`references:\n  - ${OLD}.bak`)],
    ['a different inline entry', doc(`references: [x/${OLD}]`)],
  ])('leaves %s untouched', (_name, input) => {
    expect(repointReferences(input, OLD)).toBe(input);
  });
});
