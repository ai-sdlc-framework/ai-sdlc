/** Run-time vocabulary: add and alias routes (AISDLC-1539.2, DEC-0473). */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildContextCli } from '../cli/context.js';
import { hashValue, validateEntryFields } from './entry.js';
import { openKnowledgeStore, storeOntology, type KnowledgeStore } from './knowledge-store.js';
import { readKnowledgeLog } from './log.js';
import {
  DEFAULT_ONTOLOGY,
  expandQuery,
  loadOntology,
  parseOntology,
  serializeOntology,
  withAlias,
} from './ontology.js';
import { queryIndex, rebuildIndex } from './retrieval/service.js';
import { validateKnowledge } from './store.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let dir: string;
const TRACKED = '.ai-sdlc/knowledge';
const ROOTS = { backend: 'files', trackedRoot: TRACKED, protectedRoot: '.ai-sdlc/kp' };
const ME = 'human:a@example.com';
const trackedAbs = () => join(dir, TRACKED);
let store: KnowledgeStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-'));
  store = openKnowledgeStore(ROOTS, dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  removeFixtureDir(dir);
  process.exitCode = 0;
});

async function cli(...args: string[]): Promise<string> {
  const out: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((c) => !!out.push(String(c)));
  try {
    await buildContextCli([...args, '--project-dir', dir]).parseAsync();
  } finally {
    vi.restoreAllMocks();
  }
  return out.join('');
}

const entry = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  trunk: 'systems',
  type: 'fact',
  value: `value of ${id}`,
  confidence: 0.5,
  authority: 'inferred',
  scope: 'internal',
  source: 's',
  observed: '2026-12-01',
  decay: 'durable',
  contentHash: hashValue(`value of ${id}`),
  ...extra,
});

describe('add routes through cli-context vocab', () => {
  it('adds a type, relation and trunk, logs a versioned event each, and a new type validates', async () => {
    expect(validateEntryFields(entry('a', { type: 'runbook' }), DEFAULT_ONTOLOGY)).not.toEqual([]);
    const args = ['--definition', 'A how-to', '--example', 'restart the queue'];
    expect(JSON.parse(await cli('vocab', 'add-type', 'runbook', ...args))).toEqual({
      ok: true,
      supported: true,
      version: 1,
    });
    expect(JSON.parse(await cli('vocab', 'add-relation', 'blocks', ...args)).version).toBe(2);
    expect(JSON.parse(await cli('vocab', 'add-trunk', 'ops', ...args)).version).toBe(3);

    const { ontology, errors } = storeOntology(store, trackedAbs());
    expect(errors).toEqual([]);
    expect(ontology.entryTypes).toEqual([...DEFAULT_ONTOLOGY.entryTypes, 'runbook']);
    expect(ontology.relations).toContain('blocks');
    expect(ontology.trunks).toContain('ops');
    expect(ontology.terms?.entryTypes?.runbook).toEqual({
      definition: 'A how-to',
      example: 'restart the queue',
      version: 1,
    });
    expect(validateEntryFields(entry('a', { type: 'runbook', trunk: 'ops' }), ontology)).toEqual(
      [],
    );
    const events = readKnowledgeLog(trackedAbs());
    expect(events.map((e) => [e.event, e.id, e.to])).toEqual([
      ['vocab-added', 'runbook', '1'],
      ['vocab-added', 'blocks', '2'],
      ['vocab-added', 'ops', '3'],
    ]);
    expect(validateKnowledge(dir).errors).toEqual([]);
    const listed = JSON.parse(await cli('vocab', 'list'));
    expect(listed.ok).toBe(true);
    expect(listed.ontology.version).toBe(3);
  });

  it('refuses an addition without definition or example and writes nothing', async () => {
    const a = JSON.parse(await cli('vocab', 'add-type', 'runbook', '--example', 'x'));
    expect(a.ok).toBe(false);
    expect(a.error).toMatch(/definition/);
    const b = JSON.parse(await cli('vocab', 'add-type', 'runbook', '--definition', 'x'));
    expect(b.error).toMatch(/example/);
    const c = JSON.parse(
      await cli('vocab', 'add-type', 'fact', '--definition', 'x', '--example', 'y'),
    );
    expect(c.error).toMatch(/already exists/);
    const d = JSON.parse(
      await cli('vocab', 'add-type', 'bad name', '--definition', 'x', '--example', 'y'),
    );
    expect(d.error).toMatch(/not a valid name/);
    expect(existsSync(join(trackedAbs(), 'ontology.yaml'))).toBe(false);
    expect(readKnowledgeLog(trackedAbs())).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('adds aliases to the store and to a term, refusing bad targets and duplicates', async () => {
    const ok = JSON.parse(await cli('vocab', 'alias', 'company memory'));
    expect(ok.version).toBe(1);
    expect(JSON.parse(await cli('vocab', 'alias', 'notes', '--on', 'trunks:memory')).ok).toBe(true);
    expect(JSON.parse(await cli('vocab', 'alias', 'company memory')).ok).toBe(false);
    expect(JSON.parse(await cli('vocab', 'alias', 'x', '--on', 'bogus')).error).toMatch(/--on/);
    expect(JSON.parse(await cli('vocab', 'alias', 'x', '--on', 'trunks:nope')).error).toMatch(
      /unknown/,
    );
    expect(JSON.parse(await cli('vocab', 'alias', 'fact', '--on', 'entryTypes:fact')).ok).toBe(
      false,
    );
    const { ontology } = loadOntology(trackedAbs());
    expect(ontology.aliases).toEqual(['company memory']);
    expect(ontology.terms?.trunks?.memory?.aliases).toEqual(['notes']);
    expect(readKnowledgeLog(trackedAbs()).map((e) => e.event)).toEqual([
      'alias-added',
      'alias-added',
    ]);
    // a second alias on the same term appends
    await cli('vocab', 'alias', 'jottings', '--on', 'trunks:memory');
    expect(loadOntology(trackedAbs()).ontology.terms?.trunks?.memory?.aliases).toEqual([
      'notes',
      'jottings',
    ]);
  });

  it('reports a backend without the routes as not supported', async () => {
    const plain = { kind: 'x' } as unknown as KnowledgeStore;
    expect(plain.addVocabTerm).toBeUndefined();
    mkdirSync(join(dir, '.ai-sdlc'), { recursive: true });
    writeFileSync(join(dir, '.ai-sdlc/context.yaml'), 'knowledge:\n  backend: nope\n');
    await expect(cli('vocab', 'list')).rejects.toThrow();
  });
});

describe('loading unchanged', () => {
  it('loads no file, a plain-list file and keeps the starting vocabulary', () => {
    expect(loadOntology(trackedAbs()).ontology).toEqual(DEFAULT_ONTOLOGY);
    expect(DEFAULT_ONTOLOGY.trunks).toHaveLength(7);
    expect(DEFAULT_ONTOLOGY.entryTypes).toHaveLength(6);
    expect(DEFAULT_ONTOLOGY.relations).toHaveLength(4);
    mkdirSync(trackedAbs(), { recursive: true });
    writeFileSync(join(trackedAbs(), 'ontology.yaml'), serializeOntology(DEFAULT_ONTOLOGY));
    expect(loadOntology(trackedAbs())).toEqual({ ontology: DEFAULT_ONTOLOGY, errors: [] });
    expect(readFileSync(join(trackedAbs(), 'ontology.yaml'), 'utf-8')).not.toContain('name:');
  });

  it('flags malformed terms, aliases and versions', () => {
    const base = serializeOntology(DEFAULT_ONTOLOGY);
    const bad = (t: string) => parseOntology(t).errors;
    expect(bad(base.replace('- systems', '- {name: 3}'))[0]).toMatch(/trunks/);
    expect(bad(base.replace('- test-id', '- {name: x}'))[0]).toMatch(/proofKinds/);
    expect(bad(`${base}aliases: 5\n`)[0]).toMatch(/aliases/);
    expect(bad(`${base}version: -1\n`)[0]).toMatch(/version/);
    expect(bad('trunks: 1')).not.toEqual([]);
    expect(bad(': : :\n  - [')[0]).toMatch(/invalid YAML/);
  });

  it('refuses to add when the existing ontology.yaml is invalid', async () => {
    mkdirSync(trackedAbs(), { recursive: true });
    writeFileSync(join(trackedAbs(), 'ontology.yaml'), 'trunks: 1\n');
    const r = JSON.parse(
      await cli('vocab', 'add-type', 'a', '--definition', 'd', '--example', 'e'),
    );
    expect(r.error).toMatch(/invalid/);
  });
});

describe('alias search', () => {
  it('expands and matches aliases of types, trunks and the store', async () => {
    const o = withAlias(
      withAlias(
        withAlias(DEFAULT_ONTOLOGY, { kind: 'store' }, 'company memory').ontology,
        { kind: 'trunks', name: 'systems' },
        'platform',
      ).ontology,
      { kind: 'entryTypes', name: 'constraint' },
      'guardrail',
    ).ontology;
    expect(expandQuery('hello', o)).toBe('hello');
    expect(expandQuery('Our Platform?', o)).toBe('Our Platform? systems');
    expect(expandQuery('a guardrail', o)).toBe('a guardrail constraint');
    expect(expandQuery('company memory', o)).toContain('systems');
    const r = withAlias(DEFAULT_ONTOLOGY, { kind: 'relations', name: 'supports' }, 'backs');
    expect(expandQuery('what backs it', r.ontology)).toContain('supports');
  });

  async function seed(): Promise<void> {
    for (const e of [
      entry('e-sys', { trunk: 'systems', type: 'fact', value: 'zebra gateway' }),
      entry('e-con', { trunk: 'products', type: 'constraint', value: 'quokka budget' }),
      entry('e-per', { trunk: 'people', type: 'person', value: 'narwhal owner' }),
    ]) {
      await store.create(
        { fields: e, body: '' },
        { scope: 'tracked', principal: ME, path: `${e.trunk}/${e.id}.md` },
      );
    }
  }

  it.each([
    ['trunks:systems', 'platform', 'platform', 'e-sys'],
    ['entryTypes:constraint', 'guardrail', 'a guardrail', 'e-con'],
    ['store', 'company memory', 'company memory', 'e-per'],
  ])('a query on an alias of %s finds its results', async (on, alias, query, id) => {
    await seed();
    await rebuildIndex(dir);
    await cli('vocab', 'alias', alias, '--on', on);
    const hits = (await queryIndex(dir, { text: query })).map((h) => h.id);
    if (on === 'store') expect(hits).toEqual(expect.arrayContaining(['e-sys', 'e-con', 'e-per']));
    else expect(hits[0]).toBe(id);
  });
});

describe('rename and merge (AISDLC-1539.4)', () => {
  const rel = (type: string, target: string) => ({ type, target });
  async function seed(): Promise<void> {
    const rows = [
      entry('e-a', { type: 'fact', relations: [rel('supports', 'e-b')] }),
      entry('e-b', { type: 'fact', trunk: 'process' }),
      entry('e-c', {
        type: 'decision',
        relations: [rel('supports', 'e-a'), rel('depends_on', 'e-a')],
      }),
    ];
    for (const e of rows) {
      await store.create(
        { fields: e, body: 'body' },
        { scope: 'tracked', principal: ME, path: `${e.trunk}/${e.id}.md` },
      );
    }
  }
  const count = (events: { event: string }[], kind: string) =>
    events.filter((e) => e.event === kind).length;

  it('renames an entry type, re-pointing entries and keeping the old name as an alias', async () => {
    await seed();
    const r = JSON.parse(await cli('vocab', 'rename', 'fact', 'finding', '--kind', 'type'));
    expect(r.ok).toBe(true);
    expect([...r.repointed].sort()).toEqual(['e-a', 'e-b']);
    expect(store.get('e-a')!.fields.type).toBe('finding');
    expect(validateKnowledge(dir).errors).toEqual([]);
    const { ontology } = loadOntology(trackedAbs());
    expect(ontology.entryTypes).toContain('finding');
    expect(ontology.entryTypes).not.toContain('fact');
    expect(ontology.terms!.entryTypes!.finding.aliases).toContain('fact');
    const log = readKnowledgeLog(trackedAbs());
    expect(count(log, 'repointed')).toBe(2);
    const ev = log.find((e) => e.event === 'vocab-renamed')!;
    expect(ev).toMatchObject({ from: 'fact', to: 'finding' });
    expect(ev.detail).toContain('entries=2');
  });

  it('renames a relation type', async () => {
    await seed();
    await cli('vocab', 'rename', 'supports', 'backs', '--kind', 'relation');
    expect(store.get('e-a')!.fields.relations).toEqual([rel('backs', 'e-b')]);
    expect(validateKnowledge(dir).errors).toEqual([]);
  });

  it('renames a trunk and moves the files', async () => {
    await seed();
    await cli('vocab', 'rename', 'process', 'workflow', '--kind', 'trunk');
    expect(existsSync(join(trackedAbs(), 'workflow', 'e-b.md'))).toBe(true);
    expect(existsSync(join(trackedAbs(), 'process', 'e-b.md'))).toBe(false);
    expect(store.get('e-b')!.fields.trunk).toBe('workflow');
    expect(validateKnowledge(dir).errors).toEqual([]);
  });

  it('merges A into B, logs per entry and once for the vocabulary, and dedupes relations', async () => {
    await seed();
    await cli('vocab', 'merge', 'depends_on', 'supports', '--kind', 'relation');
    expect(store.get('e-c')!.fields.relations).toEqual([rel('supports', 'e-a')]);
    await cli('vocab', 'merge', 'fact', 'decision');
    for (const e of store.list('all')) expect(e.fields.type).toBe('decision');
    expect(validateKnowledge(dir).errors).toEqual([]);
    const log = readKnowledgeLog(trackedAbs());
    expect(count(log, 'repointed')).toBe(3);
    expect(count(log, 'vocab-merged')).toBe(2);
    const o = loadOntology(trackedAbs()).ontology;
    expect(o.entryTypes).not.toContain('fact');
    expect(o.terms!.entryTypes!.decision.aliases).toContain('fact');
  });

  it('a query with the old name finds the re-pointed entries', async () => {
    await seed();
    await cli('vocab', 'rename', 'process', 'workflow', '--kind', 'trunk');
    await rebuildIndex(dir);
    const hits = (await queryIndex(dir, { text: 'process' })).map((h) => h.id);
    expect(hits).toContain('e-b');
  });

  it('refuses bad input and changes nothing', async () => {
    await seed();
    for (const args of [
      ['rename', 'nope', 'x'],
      ['rename', 'fact', 'decision'],
      ['merge', 'fact', 'fact'],
      ['merge', 'fact', 'nope'],
      ['rename', 'fact', 'x', '--kind', 'bogus'],
    ]) {
      expect(JSON.parse(await cli('vocab', ...args)).ok).toBe(false);
    }
    expect(store.get('e-a')!.fields.type).toBe('fact');
    expect(count(readKnowledgeLog(trackedAbs()), 'repointed')).toBe(0);
  });

  it('refuses a trunk rename that would overwrite a file, and a repoint of other fields', async () => {
    await seed();
    await store.create(
      { fields: entry('e-z', { trunk: 'systems' }), body: '' },
      { scope: 'tracked', principal: ME, path: 'systems/e-b.md' },
    );
    const r = JSON.parse(await cli('vocab', 'rename', 'process', 'systems', '--kind', 'trunk'));
    expect(r.ok).toBe(false);
    const w = await store.write('e-a', { kind: 'repoint', fields: { value: 'x' }, principal: ME });
    expect(w.status).toBe('rejected');
  });
});
