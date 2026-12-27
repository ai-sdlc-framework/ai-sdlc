import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { parseEntryFile, validateEntryFields } from './entry.js';
import {
  ingestSectionEntries,
  sectionsToEntries,
  slugify,
  splitSections,
} from './ingest-sections.js';
import { openKnowledgeStore } from './knowledge-store.js';
import { DEFAULT_ONTOLOGY } from './ontology.js';

const MD = `# Title

intro

## Why the lockstep exists

Three copies change together.

Second paragraph.

## Empty

## Other Section

Body two.
`;

describe('sectionsToEntries (AISDLC-782)', () => {
  it('turns each non-empty section into a valid entry with trunk, source and decay', () => {
    const entries = sectionsToEntries(MD, DEFAULT_ONTOLOGY, {
      source: 'docs/x.md',
      observed: '2026-10-23',
    });
    expect(entries.map((e) => e.path)).toEqual([
      'process/section-docs-x-md-why-the-lockstep-exists.md',
      'process/section-docs-x-md-other-section.md',
    ]);
    const parsed = parseEntryFile(entries[0].text);
    if (!('fields' in parsed)) throw new Error('unparseable');
    expect(validateEntryFields(parsed.fields, DEFAULT_ONTOLOGY)).toEqual([]);
    expect(parsed.fields.trunk).toBe('process');
    expect(parsed.fields.source).toBe('docs/x.md#why-the-lockstep-exists');
    expect(parsed.fields.decay).toBe('durable');
    expect(parsed.fields.value).toBe('Three copies change together.');
    expect(parsed.body).toContain('Second paragraph.');
  });

  it('filters by heading and honours trunk and decay options', () => {
    const entries = sectionsToEntries(MD, DEFAULT_ONTOLOGY, {
      source: 'docs/x.md',
      observed: '2026-10-23',
      headings: ['Other Section'],
      trunk: 'systems',
      decay: 'volatile',
    });
    expect(entries).toHaveLength(1);
    expect(entries[0].path).toBe('systems/section-docs-x-md-other-section.md');
    expect(entries[0].text).toContain('decay: volatile');
  });

  it('throws when the ontology rejects the trunk', () => {
    expect(() =>
      sectionsToEntries(MD, DEFAULT_ONTOLOGY, { source: 's.md', observed: 'd', trunk: 'nope' }),
    ).toThrow(/unknown trunk/);
  });

  it('numbers repeated headings in reading order, whatever the heading filter', () => {
    const md = '## Context\n\nOne.\n\n## Context\n\nTwo.\n\n## Context 2\n\nThree.\n';
    const opts = { source: 'd.md', observed: '2026-10-23' };
    const entries = sectionsToEntries(md, DEFAULT_ONTOLOGY, opts);
    expect(entries.map((e) => [e.fields.source, e.fields.value])).toEqual([
      ['d.md#context', 'One.'],
      ['d.md#context-2', 'Two.'],
      ['d.md#context-2-2', 'Three.'],
    ]);
    expect(new Set(entries.map((e) => e.path)).size).toBe(3);
    const only = sectionsToEntries(md, DEFAULT_ONTOLOGY, { ...opts, headings: ['Context 2'] });
    expect(only.map((e) => e.fields.source)).toEqual(['d.md#context-2-2']);
  });

  it('keeps the file name of a long heading within the file system limit', () => {
    const md = (tail: string) => `## ${'long '.repeat(60)}${tail}\n\nBody.\n`;
    const opts = { source: 'd.md', observed: '2026-10-23' };
    const [a] = sectionsToEntries(md('a'), DEFAULT_ONTOLOGY, opts);
    const [b] = sectionsToEntries(md('b'), DEFAULT_ONTOLOGY, opts);
    expect(a.path.length).toBeLessThanOrEqual('process/'.length + 203);
    expect(a.path).not.toBe(b.path);
  });

  it('slugifies and splits', () => {
    expect(slugify('A (b) c!')).toBe('a-b-c');
    expect(splitSections(MD).map((s) => s.heading)).toEqual([
      'Why the lockstep exists',
      'Empty',
      'Other Section',
    ]);
  });
});

describe('ingestSectionEntries with two files of one id (AISDLC-1797)', () => {
  const ID = 'section-a-b-md-context';
  let dir: string;
  let report: string[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ingest-sections-'));
    report = [];
  });
  afterEach(() => removeFixtureDir(dir));

  const open = () =>
    openKnowledgeStore({ backend: 'files', trackedRoot: join(dir, 'knowledge') }, dir);
  const stored = () => open().list('tracked');

  function write(file: string, body: string): void {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `## Context\n\n${body}\n`);
  }

  function ingest(...files: string[]) {
    const entries = files.flatMap((file) =>
      sectionsToEntries(`## Context\n\n${texts.get(file)}\n`, DEFAULT_ONTOLOGY, {
        source: file,
        observed: '2026-12-27',
      }),
    );
    return ingestSectionEntries(open(), entries, {
      projectDir: dir,
      principal: 'agent:test',
      report: (line) => report.push(line),
    });
  }

  const texts = new Map<string, string>();
  const file = (name: string, body: string): void => {
    texts.set(name, body);
    write(name, body);
  };

  it('leaves the entry of the first file and reports the id and both files', async () => {
    file('a-b.md', 'First.');
    file('a/b.md', 'Second.');
    expect((await ingest('a-b.md')).created).toBe(1);
    const r = await ingest('a/b.md');
    expect([r.rejected, r.updated, r.created]).toEqual([1, 0, 0]);
    expect(stored().map((s) => [s.fields.id, s.fields.value])).toEqual([[ID, 'First.']]);
    expect(report).toEqual([expect.stringContaining(ID)]);
    expect(report[0]).toContain('a/b.md and a-b.md');
  });

  it('refuses the second file of one run, even with the same text', async () => {
    file('a-b.md', 'Same.');
    file('a/b.md', 'Same.');
    const r = await ingest('a-b.md', 'a/b.md');
    expect([r.created, r.rejected, r.unchanged]).toEqual([1, 1, 0]);
    expect(stored().map((s) => s.fields.source)).toEqual(['a-b.md#context']);
  });

  it('updates the entry when the same file is ingested again', async () => {
    file('a-b.md', 'First.');
    await ingest('a-b.md');
    expect((await ingest('a-b.md')).unchanged).toBe(1);
    file('a-b.md', 'Changed.');
    expect((await ingest('a-b.md')).updated).toBe(1);
    expect(stored()[0].fields.value).toBe('Changed.');
    expect(report).toEqual([]);
  });

  it.each(['First.', 'Moved and changed.'])(
    'updates the entry from the new file when its source file is gone (%s)',
    async (body) => {
      file('a-b.md', 'First.');
      await ingest('a-b.md');
      rmSync(join(dir, 'a-b.md'));
      file('a/b.md', body);
      expect((await ingest('a/b.md')).updated).toBe(1);
      expect(stored()[0].fields.source).toBe('a/b.md#context');
      expect(stored()[0].fields.value).toBe(body);
      expect(report).toEqual([]);
    },
  );
});
