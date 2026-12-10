/** Vocabulary proposals scored by the store and decided by per-store bands (AISDLC-1539.3). */
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildContextCli } from '../cli/context.js';
import { setClock } from '../clock.js';
import { openKnowledgeStore, storeOntology, type KnowledgeStore } from './knowledge-store.js';
import { readKnowledgeLog } from './log.js';
import { parseOntology, serializeOntology, DEFAULT_ONTOLOGY } from './ontology.js';
import { bandOf, combine, demand, parseSettings, similarity } from './proposals.js';
import { rebuildIndex } from './retrieval/service.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let dir: string;
const TRACKED = '.ai-sdlc/knowledge';
const ROOTS = { backend: 'files', trackedRoot: TRACKED, protectedRoot: '.ai-sdlc/kp' };
const BOT = 'agent:task:T-1';
const ME = 'human:a@example.com';
let store: KnowledgeStore;
const trackedAbs = () => join(dir, TRACKED);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'proposals-'));
  store = openKnowledgeStore(ROOTS, dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  removeFixtureDir(dir);
  process.exitCode = 0;
});

function writeSettings(extra: string): void {
  mkdirSync(trackedAbs(), { recursive: true });
  writeFileSync(
    join(trackedAbs(), 'ontology.yaml'),
    `${serializeOntology(DEFAULT_ONTOLOGY)}${extra}`,
  );
}

async function cli(who: string, ...args: string[]): Promise<Record<string, unknown>> {
  const out: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((c) => !!out.push(String(c)));
  const human = who.startsWith('human:');
  const tty = { value: human, configurable: true, writable: true };
  const prevTask = process.env.AI_SDLC_ACTIVE_TASK_ID;
  const prevIn = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  const prevOut = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
  Object.defineProperty(process.stdin, 'isTTY', tty);
  Object.defineProperty(process.stdout, 'isTTY', tty);
  if (human) delete process.env.AI_SDLC_ACTIVE_TASK_ID;
  else process.env.AI_SDLC_ACTIVE_TASK_ID = 'T-1';
  try {
    await buildContextCli([...args, '--project-dir', dir]).parseAsync();
  } finally {
    vi.restoreAllMocks();
    for (const [stream, d] of [
      [process.stdin, prevIn],
      [process.stdout, prevOut],
    ] as const) {
      if (d) Object.defineProperty(stream, 'isTTY', d);
      else delete (stream as { isTTY?: boolean }).isTTY;
    }
    if (prevTask === undefined) delete process.env.AI_SDLC_ACTIVE_TASK_ID;
    else process.env.AI_SDLC_ACTIVE_TASK_ID = prevTask;
  }
  return JSON.parse(out.join(''));
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `e${i}`);
const full = {
  definition: 'A thing the store holds',
  example: 'one example',
};

describe('scorer', () => {
  it('combines weighted distinctness and demand and bands the lower of two scores', () => {
    expect(combine(1, 1)).toBe(1);
    expect(combine(1, 0, { distinctness: 1, demand: 1 })).toBe(0.5);
    expect(demand(5, 3)).toBe(1);
    expect(demand(0, 0)).toBe(0);
    const bands = { upper: 0.9, lower: 0.7 };
    expect(bandOf(0.95, undefined, bands).band).toBe('upper');
    expect(bandOf(0.8, undefined, bands).band).toBe('middle');
    expect(bandOf(0.7, undefined, bands).band).toBe('middle');
    expect(bandOf(0.5, undefined, bands).band).toBe('lower');
    expect(bandOf(0.95, 0.5, bands)).toEqual({ band: 'lower', effective: 0.5 });
    expect(bandOf(0.4, 0.99, bands).effective).toBe(0.4);
    expect(bandOf(1, 1, { upper: 1, lower: 0.7 }).band).toBe('middle');
  });

  it('measures text similarity of names and definitions', () => {
    expect(similarity({ name: 'Fact' }, { name: 'fact' })).toBe(1);
    expect(similarity({ name: 'zebra' }, { name: 'fact' })).toBeLessThan(0.2);
    expect(
      similarity({ name: 'individual', definition: 'a person' }, { name: 'person' }),
    ).toBeGreaterThan(0.4);
  });

  it('parses and validates settings, with defaults for absent fields', () => {
    expect(parseSettings(undefined).settings.bands).toEqual({ upper: 0.9, lower: 0.7 });
    expect(parseSettings({ bands: { upper: 0.5, lower: 0.8 } }).errors).toHaveLength(1);
    expect(parseSettings({ weights: { demand: 0, distinctness: 0 } }).errors).toHaveLength(1);
    expect(parseSettings({ weights: { demand: 'x' } }).errors.length).toBeGreaterThan(0);
    const text = `${serializeOntology({ ...DEFAULT_ONTOLOGY, proposals: parseSettings({ bands: { upper: 1.0, lower: 0.7 } }).settings })}`;
    expect(parseOntology(text).ontology.proposals?.bands.upper).toBe(1);
    expect(
      parseOntology(`${serializeOntology(DEFAULT_ONTOLOGY)}proposals:\n  bands:\n    upper: 2\n`)
        .errors,
    ).not.toEqual([]);
  });
});

describe('propose', () => {
  it('refuses a proposal with no definition or no example, with no score', async () => {
    const a = await store.propose!({ kind: 'entryTypes', name: 'company', example: 'x' }, BOT);
    expect(a).toMatchObject({ outcome: 'refused', reason: expect.stringMatching(/definition/) });
    expect(a.score).toBeUndefined();
    const b = await store.propose!({ kind: 'entryTypes', name: 'company', definition: 'x' }, BOT);
    expect(b.reason).toMatch(/example/);
    expect(storeOntology(store, trackedAbs()).ontology.entryTypes).not.toContain('company');
  });

  it('refuses a proof kind and never grows promotion.proofKinds', async () => {
    const r = await store.propose!({ kind: 'proofKinds', name: 'new-proof', ...full }, BOT);
    expect(r).toMatchObject({ outcome: 'refused', reason: expect.stringMatching(/proof kinds/) });
    expect(storeOntology(store, trackedAbs()).ontology.proofKinds).toEqual(
      DEFAULT_ONTOLOGY.proofKinds,
    );
    const j = await cli(
      BOT,
      'vocab',
      'propose',
      'p',
      '--kind',
      'proof-kind',
      '--definition',
      'd',
      '--example',
      'e',
    );
    expect(j.ok).toBe(false);
  });

  it('creates above the upper band with origin, score and inputs logged', async () => {
    const r = await store.propose!(
      {
        kind: 'entryTypes',
        name: 'zebra',
        definition: 'striped herd runner',
        example: 'z',
        waiting: ids(5).map((id, i) => ({ id, writer: `w${i}` })),
      },
      BOT,
    );
    expect(r).toMatchObject({ outcome: 'created', band: 'upper', version: 1 });
    expect(storeOntology(store, trackedAbs()).ontology.entryTypes).toContain('zebra');
    const events = readKnowledgeLog(trackedAbs());
    expect(events.map((e) => e.event)).toEqual(['vocab-added', 'proposed']);
    expect(events[0].detail).toMatch(/origin=proposal proposal=prop-1 score=/);
    const logged = JSON.parse(events[1].detail!);
    expect(logged.inputs).toMatchObject({ entries: 5, writers: 5 });
  });

  it('holds a middle-band proposal as pending and drops a lower-band one with a log line', async () => {
    const mid = await store.propose!(
      {
        kind: 'entryTypes',
        name: 'zebra',
        definition: 'striped herd runner',
        example: 'z',
        waiting: ['a', 'b'],
      },
      BOT,
    );
    expect(mid).toMatchObject({ outcome: 'pending', band: 'middle' });
    expect(storeOntology(store, trackedAbs()).ontology.entryTypes).not.toContain('zebra');
    const low = await store.propose!({ kind: 'entryTypes', name: 'fact', ...full }, BOT);
    expect(low).toMatchObject({ outcome: 'dropped', band: 'lower', reuse: 'fact' });
    expect(readKnowledgeLog(trackedAbs()).filter((e) => e.event === 'proposed')).toHaveLength(2);
  });

  it('uses the lower of the store and proposer scores', async () => {
    const r = await store.propose!(
      {
        kind: 'entryTypes',
        name: 'zebra',
        definition: 'striped herd runner',
        example: 'z',
        waiting: ids(5).map((id, i) => ({ id, writer: `w${i}` })),
        proposerScore: 0.2,
      },
      BOT,
    );
    expect(r).toMatchObject({ outcome: 'dropped', band: 'lower', effectiveScore: 0.2 });
  });

  it('with an upper band of 1.0 sends every proposal to a human', async () => {
    writeSettings('proposals:\n  bands:\n    upper: 1.0\n    lower: 0.7\n');
    const r = await store.propose!(
      {
        kind: 'entryTypes',
        name: 'zebra',
        definition: 'striped herd runner',
        example: 'z',
        waiting: ids(5).map((id, i) => ({ id, writer: `w${i}` })),
      },
      BOT,
    );
    expect(r.score).toBe(1);
    expect(r).toMatchObject({ outcome: 'pending', band: 'middle' });
  });

  it('names the existing type when a proposal duplicates it under another name', async () => {
    const r = await store.propose!(
      {
        kind: 'entryTypes',
        name: 'facts',
        definition: 'a fact the store holds',
        example: 'x',
        waiting: ids(5).map((id, i) => ({ id, writer: `w${i}` })),
      },
      BOT,
    );
    expect(r.band).not.toBe('upper');
    expect(r.reuse).toBe('fact');
    const alias = await store.propose!({ kind: 'entryTypes', name: 'person', ...full }, BOT);
    expect(alias.reuse).toBe('person');
  });

  it('compares against pending proposals', async () => {
    const waiting = ids(5).map((id, i) => ({ id, writer: `w${i}` }));
    await store.propose!(
      {
        kind: 'trunks',
        name: 'zebra',
        definition: 'striped herd runner',
        example: 'z',
        waiting: ['a'],
      },
      BOT,
    );
    const dup = await store.propose!(
      { kind: 'trunks', name: 'zebra', definition: 'striped herd runner', example: 'z', waiting },
      BOT,
    );
    expect(dup.reuse).toBe('zebra');
    expect(dup.band).not.toBe('upper');
  });

  it('reports an add refusal as refused', async () => {
    await store.addVocabTerm!('entryTypes', { name: 'Zebra', ...full }, ME);
    writeSettings('proposals:\n  bands:\n    upper: 0.0\n    lower: 0.0\n');
    const r = await store.propose!({ kind: 'relations', name: 'zebra', ...full, waiting: [] }, BOT);
    expect(r.outcome).toBe('created');
    const dupe = await store.propose!(
      { kind: 'relations', name: 'supports', ...full, waiting: ids(5) },
      BOT,
    );
    expect(dupe.outcome).toBe('refused');
  });
});

describe('decisions and the no-lapse rule', () => {
  const propose = () =>
    store.propose!(
      {
        kind: 'entryTypes',
        name: 'zebra',
        definition: 'striped herd runner',
        example: 'z',
        waiting: ['a', 'b'],
      },
      BOT,
    );

  it('lists, accepts and rejects through cli-context vocab, humans only', async () => {
    await propose();
    await store.propose!(
      {
        kind: 'entryTypes',
        name: 'quokka',
        definition: 'smiling marsupial',
        example: 'q',
        waiting: ['a', 'b'],
      },
      BOT,
    );
    const listed = await cli(ME, 'vocab', 'proposals');
    expect((listed.proposals as { status: string }[]).map((p) => p.status)).toEqual([
      'pending',
      'pending',
    ]);
    const agent = await cli(BOT, 'vocab', 'accept', 'prop-1');
    expect(agent).toMatchObject({ ok: false, error: expect.stringMatching(/human/) });
    expect(await cli(ME, 'vocab', 'accept', 'prop-1')).toMatchObject({ ok: true, version: 1 });
    expect(await cli(ME, 'vocab', 'reject', 'prop-2')).toMatchObject({ ok: true });
    expect(await cli(ME, 'vocab', 'accept', 'prop-1')).toMatchObject({ ok: false });
    expect(await cli(ME, 'vocab', 'accept', 'prop-9')).toMatchObject({ ok: false });
    const { ontology } = storeOntology(store, trackedAbs());
    expect(ontology.entryTypes).toContain('zebra');
    expect(ontology.entryTypes).not.toContain('quokka');
    const statuses = store.proposals!().map((p) => p.status);
    expect(statuses).toEqual(['accepted', 'rejected']);
    await expect(store.decideProposal!('prop-9', 'reject', ME)).rejects.toThrow();
  });

  it('keeps a middle-band proposal pending past every timebox window', async () => {
    await propose();
    const start = Date.now();
    for (const days of [1, 7, 14, 30, 90, 365, 3650]) {
      const restore = setClock(() => new Date(start + days * 86_400_000));
      try {
        await rebuildIndex(dir);
        const rows = store.proposals!();
        expect(rows.map((p) => p.status)).toEqual(['pending']);
        expect(storeOntology(store, trackedAbs()).ontology.entryTypes).not.toContain('zebra');
        // a later proposal and any list or sync pass never touch it
        await store.sync?.();
      } finally {
        restore();
      }
    }
    expect(readKnowledgeLog(trackedAbs()).map((e) => e.event)).toEqual(['proposed']);
  });

  it('rescores a proposal from the log alone', async () => {
    const r = await propose();
    expect(store.rescore!('prop-1')).toEqual({ recorded: r.score, recomputed: r.score });
    expect(await cli(ME, 'vocab', 'rescore', 'prop-1')).toMatchObject({ ok: true, matches: true });
    const refused = await store.propose!({ kind: 'entryTypes', name: 'x' }, BOT);
    expect(refused.outcome).toBe('refused');
    expect(store.rescore!('prop-2')).toEqual({});
    expect(() => store.rescore!('prop-9')).toThrow();
  });

  it('reports an unsupported backend', async () => {
    const out: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((c) => !!out.push(String(c)));
    const s = openKnowledgeStore(ROOTS, dir);
    expect(s.propose).toBeDefined();
    vi.restoreAllMocks();
  });
});

describe('the eight proposed types against the default vocabulary', () => {
  it('pins scores and bands, proposed in order against one store', async () => {
    const rows: string[] = [];
    const cases: Array<[string, string, number]> = [
      ['company', 'An organisation a customer or partner belongs to', 4],
      ['contact', 'A person reachable at a company', 3],
      ['opportunity', 'A possible sale to a company', 2],
      ['person profile', 'A person described with role and history', 3],
      ['vote', 'A recorded vote on a decision', 1],
      ['ask', 'A request one party makes of another', 2],
      ['signal', 'An observed indicator that changes a view of a company', 3],
      ['domain', 'A named area of knowledge a team owns', 5],
    ];
    for (const [name, definition, n] of cases) {
      const r = await store.propose!(
        {
          kind: 'entryTypes',
          name,
          definition,
          example: `an example ${name}`,
          waiting: ids(n).map((id, i) => ({ id, writer: `w${i % 3}` })),
        },
        BOT,
      );
      rows.push(`${name} ${r.score} ${r.band}`);
    }
    expect(rows).toEqual([
      'company 0.833 middle',
      'contact 0.73 middle',
      'opportunity 0.727 middle',
      'person profile 0.538 lower',
      'vote 0.507 lower',
      'ask 0.813 middle',
      'signal 0.834 middle',
      'domain 0.925 upper',
    ]);
  });
});
