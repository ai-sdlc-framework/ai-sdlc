import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildContextCli } from '../../cli/context.js';
import { loadRetrievalConfig } from '../config.js';
import { hashValue, type KnowledgeEntry } from '../entry.js';
import { HashedEmbedder } from './embedder.js';
import {
  loadedKeys,
  outcomeCounts,
  readLedger,
  readLedgerRows,
  recordLoaded,
  rowOutcome,
} from './ledger.js';
import { createRetrievalIndex, RetrievalAdapterError } from './registry.js';
import { compactSession, queryIndex, rebuildIndex, resetSession } from './service.js';
import { fuseRanks, SqliteRetrievalIndex } from './sqlite-index.js';
import type { Embedder } from './types.js';
import { removeFixtureDir } from '../../__test-helpers/remove-fixture-dir.js';

let root: string;
afterEach(() => root && removeFixtureDir(root));

function mk(id: string, value: string, over: Partial<KnowledgeEntry> = {}): KnowledgeEntry {
  return {
    id,
    trunk: 'systems',
    type: 'fact',
    value,
    confidence: 0.7,
    authority: 'inferred',
    scope: 'internal',
    source: `src/${id}.ts`,
    observed: '2026-10-09',
    decay: 'durable',
    relations: [],
    contentHash: hashValue(value),
    body: '',
    ...over,
  };
}

function entryFile(e: KnowledgeEntry): string {
  const { body, ...fm } = e;
  return `---\n${JSON.stringify(fm)}\n---\n${body}\n`;
}

function project(entries: KnowledgeEntry[], config = ''): string {
  root = mkdtempSync(join(tmpdir(), 'retrieval-'));
  for (const e of entries) {
    const p = join(root, '.ai-sdlc/knowledge/systems', `${e.id}.md`);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, entryFile(e));
  }
  if (config) {
    mkdirSync(join(root, '.ai-sdlc'), { recursive: true });
    writeFileSync(join(root, '.ai-sdlc/context.yaml'), config);
  }
  return root;
}

/** Embedder that maps chosen words to fixed axes so vector similarity is controlled. */
class AxisEmbedder implements Embedder {
  readonly name = 'axis';
  readonly dimensions = 4;
  constructor(private readonly axes: Record<string, number[]>) {}
  async embed(text: string): Promise<number[]> {
    const v = [0, 0, 0, 0];
    for (const [w, a] of Object.entries(this.axes)) {
      if (text.toLowerCase().includes(w)) a.forEach((x, i) => (v[i] += x));
    }
    return v;
  }
}

const CORPUS = [
  mk('gateway', 'The gateway retries failed requests three times with backoff'),
  mk('billing', 'Billing runs nightly and posts invoices to the ledger'),
  mk('auth', 'Authentication tokens expire after one hour'),
];

describe('SqliteRetrievalIndex', () => {
  it('has FTS5, vector and edges tables', async () => {
    const idx = new SqliteRetrievalIndex(':memory:', new HashedEmbedder());
    expect(idx.tables()).toEqual(expect.arrayContaining(['entries_fts', 'vectors', 'edges']));
    idx.close();
  });

  it('createRetrievalIndex builds the sqlite adapter', () => {
    const idx = createRetrievalIndex('sqlite', { indexPath: ':memory:' });
    expect(idx.kind).toBe('sqlite');
    idx.close();
  });

  it('rebuild after deleting the file returns identical results', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    const first = await queryIndex(dir, { text: 'gateway retries' });
    rmSync(join(dir, '.ai-sdlc/context-index.db'));
    expect(await rebuildIndex(dir)).toBe(3);
    const second = await queryIndex(dir, { text: 'gateway retries' });
    expect(first.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
    expect(first[0].id).toBe('gateway');
  });

  it('fuses signals: a document found by only one signal still ranks', async () => {
    const embedder = new AxisEmbedder({ zebra: [1, 0, 0, 0], giraffe: [1, 0, 0, 0] });
    const idx = new SqliteRetrievalIndex(':memory:', embedder);
    await idx.rebuild([
      mk('kw-only', 'zebra crossing rules'),
      mk('vec-only', 'giraffe neck length'),
      mk('noise', 'quarterly budget review'),
    ]);
    // Keyword matches kw-only; vector (shared axis) matches both zebra and giraffe docs.
    const hits = await idx.query('zebra');
    expect(hits.map((h) => h.id)).toEqual(expect.arrayContaining(['kw-only', 'vec-only']));
    expect(hits.map((h) => h.id)).not.toContain('noise');
    expect(hits[0].id).toBe('kw-only');
    const vecOnly = hits.find((h) => h.id === 'vec-only')!;
    expect(vecOnly.score).toBeGreaterThan(0);
    idx.close();
  });

  it('fuseRanks sums reciprocal ranks', () => {
    const s = fuseRanks([['a', 'b'], ['b']], 60);
    expect(s.get('b')).toBeCloseTo(1 / 62 + 1 / 61);
    expect(s.get('a')).toBeCloseTo(1 / 61);
  });

  it('prefers the head of a supersedes chain', async () => {
    const idx = new SqliteRetrievalIndex(':memory:', new HashedEmbedder());
    await idx.rebuild([
      mk('v1', 'deploy uses blue green rollout'),
      mk('v2', 'deploy rollout updated', { supersedes: 'v1' }),
      mk('v3', 'deploy canary', { supersedes: 'v2' }),
    ]);
    const hits = await idx.query('deploy blue green rollout');
    expect(hits.map((h) => h.id)).toEqual(['v3']);
    idx.close();
  });

  it('honors budget and min-score and returns citations and contentHash', async () => {
    const idx = new SqliteRetrievalIndex(':memory:', new HashedEmbedder());
    await idx.rebuild(CORPUS);
    const all = await idx.query('gateway billing tokens requests invoices');
    expect(all[0]).toMatchObject({
      contentHash: expect.any(String),
      citations: [expect.stringContaining('src/')],
    });
    const budget = all[0].tokens;
    const trimmed = await idx.query('gateway billing tokens requests invoices', { budget });
    expect(trimmed).toHaveLength(1);
    const floored = await idx.query('gateway billing tokens requests invoices', {
      minScore: 0.999,
    });
    expect(floored.every((h) => h.score >= 0.999)).toBe(true);
    expect(floored.length).toBeLessThan(all.length);
    idx.close();
  });

  it('returns nothing for a query with no tokens and walks edges recursively', async () => {
    const idx = new SqliteRetrievalIndex(':memory:', new HashedEmbedder());
    await idx.rebuild([
      mk('a', 'alpha', { relations: [{ type: 'depends-on', target: 'b' }] }),
      mk('b', 'beta', { relations: [{ type: 'depends-on', target: 'c' }] }),
      mk('c', 'gamma'),
    ]);
    expect(await idx.query('!!!')).toEqual([]);
    expect(idx.related('a', 1)).toEqual(['b']);
    expect(idx.related('a', 2)).toEqual(['b', 'c']);
    idx.close();
  });
});

describe('session ledger', () => {
  it('omits loaded entries unless the contentHash changed', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    const first = await queryIndex(dir, { text: 'gateway retries', sessionId: 's1' });
    expect(first.map((h) => h.id)).toContain('gateway');
    const again = await queryIndex(dir, { text: 'gateway retries', sessionId: 's1' });
    expect(again.map((h) => h.id)).not.toContain('gateway');
    // Another session still sees it.
    const other = await queryIndex(dir, { text: 'gateway retries', sessionId: 's2' });
    expect(other.map((h) => h.id)).toContain('gateway');
    // Changed content re-injects.
    writeFileSync(
      join(dir, '.ai-sdlc/knowledge/systems/gateway.md'),
      entryFile(mk('gateway', 'The gateway retries failed requests five times')),
    );
    await rebuildIndex(dir);
    const changed = await queryIndex(dir, { text: 'gateway retries', sessionId: 's1' });
    expect(changed.map((h) => h.id)).toContain('gateway');
    expect(loadedKeys(dir, 's1').size).toBeGreaterThan(1);
  });

  it('records the supersession, tokens and moment per injection', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    await queryIndex(dir, { text: 'gateway retries', sessionId: 's1', moment: 'prompt' });
    writeFileSync(
      join(dir, '.ai-sdlc/knowledge/systems/gateway.md'),
      entryFile(mk('gateway', 'The gateway retries failed requests five times')),
    );
    await rebuildIndex(dir);
    await queryIndex(dir, { text: 'gateway retries', sessionId: 's1', moment: 'session-start' });
    const rows = readLedger(dir, 's1').filter((r) => r.id === 'gateway');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ moment: 'prompt' });
    expect(rows[0].tokens).toBeGreaterThan(0);
    expect(rows[0].supersedes).toBeUndefined();
    expect(rows[1]).toMatchObject({ moment: 'session-start', supersedes: rows[0].contentHash });
    expect(rows[1].tokens).toBeGreaterThan(0);
  });

  it('pre-marks CLAUDE.md and the memory index and never re-injects their entries', async () => {
    const dir = project([
      mk('claude-rule', 'Always rebase feature branches onto main', { source: 'CLAUDE.md' }),
      mk('mem-note', 'Rebase feature branches never merge main', {
        source: '.claude/memory/MEMORY.md',
      }),
      mk('other', 'Rebase conflicts need manual review'),
    ]);
    writeFileSync(join(dir, 'CLAUDE.md'), '# rules');
    mkdirSync(join(dir, '.claude/memory'), { recursive: true });
    writeFileSync(join(dir, '.claude/memory/MEMORY.md'), '- index');
    await rebuildIndex(dir);
    const hits = await queryIndex(dir, { text: 'rebase feature branches', sessionId: 'p1' });
    expect(hits.map((h) => h.id)).toEqual(['other']);
    expect(readLedger(dir, 'p1').filter((r) => r.kind === 'premark')).toHaveLength(2);
  });

  it('resets on clear leaving only the pre-marked entries', async () => {
    const dir = project(CORPUS);
    writeFileSync(join(dir, 'CLAUDE.md'), '# rules');
    await rebuildIndex(dir);
    await queryIndex(dir, { text: 'gateway retries', sessionId: 'r1' });
    expect(readLedger(dir, 'r1').some((r) => r.kind === 'load')).toBe(true);
    resetSession(dir, 'r1');
    expect(readLedger(dir, 'r1').map((r) => r.kind)).toEqual(['premark']);
    const again = await queryIndex(dir, { text: 'gateway retries', sessionId: 'r1' });
    expect(again.map((h) => h.id)).toContain('gateway');
  });

  it('keeps entries that survive the compaction summary and frees the rest', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    const first = await queryIndex(dir, { text: 'gateway retries', sessionId: 'k1' });
    expect(first.length).toBeGreaterThan(1);
    const survivor = first[0];
    const summary = `Summary: we noted that ${CORPUS.find((c) => c.id === survivor.id)!.value}.`;
    const r = compactSession(dir, 'k1', summary);
    expect(r.kept).toBe(1);
    expect(r.dropped).toBe(first.length - 1);
    const next = await queryIndex(dir, { text: 'gateway retries', sessionId: 'k1' });
    expect(next.map((h) => h.id)).not.toContain(survivor.id);
    expect(next.length).toBe(first.length - 1);
  });

  it('a zero-hit query writes one load row with outcome empty, the moment and the key', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    const hits = await queryIndex(dir, {
      text: 'zzqx nothing matches this',
      sessionId: 'e1',
      moment: 'userPrompt',
      minScore: 0.99,
    });
    expect(hits).toEqual([]);
    const rows = readLedgerRows(dir, 'e1').filter((r) => r.kind === 'load');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: 'empty',
      moment: 'userPrompt',
      query: 'zzqx nothing matches this',
      id: '',
      contentHash: '',
      tokens: 0,
    });
    expect(Date.parse(rows[0].at)).not.toBeNaN();
    // The no-hit row names no entry: entry readers and the dedup set never see it.
    expect(readLedger(dir, 'e1').some((r) => r.kind === 'load')).toBe(false);
    expect(loadedKeys(dir, 'e1').size).toBe(0);
  });

  it('hit rows carry outcome hits and the key; older rows without outcome read as hits', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    await queryIndex(dir, { text: 'gateway retries', sessionId: 'h1', moment: 'prompt' });
    const rows = readLedger(dir, 'h1').filter((r) => r.kind === 'load');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r).toMatchObject({ outcome: 'hits', query: 'gateway retries' });
    const legacy = { id: 'x', contentHash: 'h', tokens: 1, at: 'a', moment: 'm' };
    expect(rowOutcome(legacy)).toBe('hits');
  });

  it('counts query attempts per outcome, legacy rows as hits', () => {
    root = mkdtempSync(join(tmpdir(), 'ledger-outcome-'));
    const hit = (id: string) => ({
      id,
      contentHash: 'h',
      score: 1,
      citations: [],
      tokens: 1,
      layer: 'knowledge',
    });
    const t = (s: string) => new Date(`2026-12-01T00:00:0${s}Z`);
    recordLoaded(root, 'c1', [hit('a'), hit('b')], { now: t('1') });
    recordLoaded(root, 'c1', [], { now: t('2'), query: 'q' });
    const file = join(root, '.ai-sdlc/context/sessions/c1.jsonl');
    const extra = [
      { kind: 'load', id: 'old', contentHash: 'h', tokens: 1, at: 'legacy', moment: 'm' },
      {
        kind: 'load',
        id: '',
        contentHash: '',
        tokens: 0,
        at: 'x',
        moment: 'm',
        outcome: 'timeout',
      },
      { kind: 'load', id: '', contentHash: '', tokens: 0, at: 'y', moment: 'm', outcome: 'error' },
      { kind: 'load', id: '', contentHash: '', tokens: 0, at: 'z', moment: 'm', outcome: 'bogus' },
    ];
    writeFileSync(
      file,
      readFileSync(file, 'utf-8') + extra.map((r) => JSON.stringify(r)).join('\n') + '\n',
    );
    expect(outcomeCounts(root, ['c1'])).toEqual({ hits: 2, empty: 1, timeout: 1, error: 1 });
  });

  it('compaction keeps no-hit query rows as history', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    await queryIndex(dir, { text: 'gateway retries', sessionId: 'm1' });
    await queryIndex(dir, { text: 'zzqx nothing', sessionId: 'm1', minScore: 0.99 });
    const r = compactSession(dir, 'm1', 'nothing survives');
    expect(r.kept).toBe(0);
    expect(readLedgerRows(dir, 'm1').filter((x) => x.outcome === 'empty')).toHaveLength(1);
  });

  it('compaction keeps the rows for withheld injections (AISDLC-1926)', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    await queryIndex(dir, { text: 'gateway retries', sessionId: 'sk1' });
    const file = join(dir, '.ai-sdlc/context/sessions/sk1.jsonl');
    const skip = { kind: 'skip', reason: 'rate-capped', moment: 'userPrompt', turn: 4 };
    writeFileSync(file, `${readFileSync(file, 'utf-8')}${JSON.stringify(skip)}\n{torn\n`);
    compactSession(dir, 'sk1', 'nothing survives');
    expect(readFileSync(file, 'utf-8')).toContain(JSON.stringify(skip));
  });

  it('keeps a valid ledger under concurrent appends from two processes', async () => {
    const dist = fileURLToPath(
      new URL('../../../dist/knowledge/retrieval/ledger.js', import.meta.url),
    );
    if (!existsSync(dist)) return; // exercised after `pnpm build`
    root = mkdtempSync(join(tmpdir(), 'ledger-lock-'));
    const script = `import(${JSON.stringify(dist)}).then((m) => {
      for (let i = 0; i < 40; i++) {
        m.recordLoaded(process.argv[1], 'lk', [{ id: process.argv[2] + i, contentHash: 'h', score: 1, citations: [], tokens: 3 }]);
      }
    });`;
    const run = (tag: string) =>
      new Promise<number | null>((res) => {
        const c = spawn(process.execPath, ['-e', script, root, tag], { stdio: 'ignore' });
        c.on('exit', res);
      });
    const codes = await Promise.all([run('a'), run('b')]);
    expect(codes).toEqual([0, 0]);
    const raw = readFileSync(join(root, '.ai-sdlc/context/sessions/lk.jsonl'), 'utf-8').trim();
    const lines = raw.split('\n');
    expect(lines).toHaveLength(80);
    for (const l of lines) expect(() => JSON.parse(l)).not.toThrow();
  });

  it('rejects path-like session ids', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir);
    await expect(queryIndex(dir, { text: 'gateway', sessionId: '../x' })).rejects.toThrow(
      /invalid session id/,
    );
  });
});

describe('config and registry', () => {
  it('reads retrieval.adapter and retrieval.indexPath from context.yaml', async () => {
    const dir = project(
      CORPUS,
      'retrieval:\n  adapter: sqlite\n  indexPath: .ai-sdlc/custom/idx.db\n',
    );
    expect(loadRetrievalConfig(dir)).toEqual({
      adapter: 'sqlite',
      indexPath: '.ai-sdlc/custom/idx.db',
      embedder: 'local-hashed',
    });
    await rebuildIndex(dir);
    expect(existsSync(join(dir, '.ai-sdlc/custom/idx.db'))).toBe(true);
  });

  it('defaults when the file or keys are absent', () => {
    expect(loadRetrievalConfig(project([]))).toEqual({
      adapter: 'sqlite',
      indexPath: '.ai-sdlc/context-index.db',
      embedder: 'local-hashed',
    });
    expect(loadRetrievalConfig(project([], 'knowledge: {}\n')).adapter).toBe('sqlite');
  });

  it('the default index path and session ledgers are gitignored', () => {
    const repo = resolve(__dirname, '../../../..');
    for (const p of ['.ai-sdlc/context-index.db', '.ai-sdlc/context/sessions/abc.jsonl']) {
      const r = spawnSync('git', ['check-ignore', '-q', p], { cwd: repo });
      expect(r.status, p).toBe(0);
    }
  });

  it('enterprise and unknown adapters fail closed', async () => {
    expect(() => createRetrievalIndex('enterprise', { indexPath: ':memory:' })).toThrow(
      /declared but not implemented/,
    );
    expect(() => createRetrievalIndex('nope', { indexPath: ':memory:' })).toThrow(
      RetrievalAdapterError,
    );
    const dir = project(CORPUS, 'retrieval:\n  adapter: enterprise\n');
    await expect(rebuildIndex(dir)).rejects.toThrow(/declared but not implemented/);
  });
});

describe('cli-context index / query', () => {
  async function run(
    dir: string,
    args: string[],
  ): Promise<{ out: string; err: string; code: number }> {
    let out = '';
    let err = '';
    const so = process.stdout.write.bind(process.stdout);
    const se = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((c: string) => ((out += c), true)) as typeof process.stdout.write;
    process.stderr.write = ((c: string) => ((err += c), true)) as typeof process.stderr.write;
    process.exitCode = 0;
    try {
      await buildContextCli(['--project-dir', dir, ...args]).parseAsync();
    } finally {
      process.stdout.write = so;
      process.stderr.write = se;
    }
    const code = Number(process.exitCode ?? 0);
    process.exitCode = 0;
    return { out, err, code };
  }

  it('indexes and queries with budget, min-score and session', async () => {
    const dir = project(CORPUS);
    expect((await run(dir, ['index'])).out).toContain('indexed 3 entries');
    const q = await run(dir, [
      'query',
      'gateway retries',
      '--budget',
      '1000',
      '--min-score',
      '0.1',
      '--session',
      'c1',
    ]);
    const parsed = JSON.parse(q.out) as {
      results: { id: string; contentHash: string; citations: string[] }[];
    };
    expect(parsed.results[0]).toMatchObject({
      id: 'gateway',
      contentHash: hashValue(CORPUS[0].value),
    });
    expect(parsed.results[0].citations).toEqual(['src/gateway.ts']);
    const second = JSON.parse(
      (await run(dir, ['query', 'gateway retries', '--session', 'c1'])).out,
    );
    expect(second.results.map((r: { id: string }) => r.id)).not.toContain('gateway');
  });

  it('exits non-zero for the enterprise adapter on index and query', async () => {
    const dir = project(CORPUS, 'retrieval:\n  adapter: enterprise\n');
    for (const args of [['index'], ['query', 'x']]) {
      const r = await run(dir, args);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/declared but not implemented/);
    }
  });
});

describe('benchmark', () => {
  it('p95 query latency is under 200 ms at 10K entries', async () => {
    const words = Array.from({ length: 400 }, (_, i) => `term${i}`);
    const entries = Array.from({ length: 10_000 }, (_, i) =>
      mk(
        `e${String(i).padStart(5, '0')}`,
        `${words[i % 400]} ${words[(i * 7) % 400]} ${words[(i * 13) % 400]} entry number ${i}`,
      ),
    );
    const idx = new SqliteRetrievalIndex(':memory:', new HashedEmbedder());
    await idx.rebuild(entries);
    await idx.query('warm up term1'); // load the vector cache
    // Processor time, not wall-clock time: on a loaded machine the wall clock also counts
    // the time this process waits for a processor (AISDLC-1755). So this test no longer
    // sees a query that became slow by waiting on a file, a lock or a service.
    const times: number[] = [];
    for (let i = 0; i < 60; i++) {
      const start = process.cpuUsage();
      await idx.query(`term${i * 3} term${i * 5 + 1}`, { budget: 3000 });
      const { user, system } = process.cpuUsage(start);
      times.push((user + system) / 1000); // microseconds to milliseconds
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(200);
    idx.close();
  }, 120_000);
});

describe('relation queries, graph view and embedder selection (AISDLC-1539.8)', () => {
  const REL = [
    mk('a', 'Alpha decision', {
      relations: [
        { type: 'depends-on', target: 'b' },
        { type: 'relates-to', target: 'd' },
      ],
    }),
    mk('b', 'Beta service', { type: 'decision', relations: [{ type: 'depends-on', target: 'c' }] }),
    mk('c', 'Gamma store', { trunk: 'process' }),
    mk('d', 'Delta note'),
    mk('e', 'Epsilon replaces a', { supersedes: 'a' }),
  ];

  async function run(dir: string, args: string[]) {
    let out = '';
    let err = '';
    const so = process.stdout.write.bind(process.stdout);
    const se = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((c: string) => ((out += c), true)) as typeof process.stdout.write;
    process.stderr.write = ((c: string) => ((err += c), true)) as typeof process.stderr.write;
    process.exitCode = 0;
    try {
      await buildContextCli(['--project-dir', dir, ...args]).parseAsync();
    } finally {
      process.stdout.write = so;
      process.stderr.write = se;
    }
    const code = Number(process.exitCode ?? 0);
    process.exitCode = 0;
    return { out, err, code };
  }

  it('related lists type and depth and filters by type, direction and depth', async () => {
    const dir = project(REL);
    await run(dir, ['index']);
    const all = JSON.parse((await run(dir, ['related', 'a', '--json'])).out).related;
    expect(
      all.map((h: { id: string; type: string; depth: number }) => [h.id, h.type, h.depth]),
    ).toEqual([
      ['b', 'depends-on', 1],
      ['d', 'relates-to', 1],
      ['c', 'depends-on', 2],
    ]);
    const typed = JSON.parse(
      (await run(dir, ['related', 'a', '--type', 'depends-on', '--json'])).out,
    );
    expect(typed.related.map((h: { id: string }) => h.id)).toEqual(['b', 'c']);
    const depth1 = JSON.parse((await run(dir, ['related', 'a', '--depth', '1', '--json'])).out);
    expect(depth1.related.map((h: { id: string }) => h.id)).toEqual(['b', 'd']);
    const inbound = JSON.parse(
      (await run(dir, ['related', 'a', '--direction', 'in', '--json'])).out,
    ).related;
    expect(inbound).toEqual([
      { id: 'e', type: 'supersedes', depth: 1, from: 'a', direction: 'in' },
    ]);
    const both = JSON.parse(
      (await run(dir, ['related', 'b', '--direction', 'both', '--json'])).out,
    );
    expect(both.related.map((h: { id: string }) => h.id)).toEqual(['a', 'c', 'd', 'e']);
    const text = (await run(dir, ['related', 'a', '--depth', '1'])).out;
    expect(text).toContain('b\tdepends-on\tdepth 1\ta -depends-on-> b');
  });

  it('related refuses when the index has not been built', async () => {
    const dir = project(REL);
    const r = await run(dir, ['related', 'a']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('cli-context index');
  });

  it('graph prints mermaid, dot and json for an id, a trunk and a type', async () => {
    const dir = project(REL);
    await run(dir, ['index']);
    const mm = (await run(dir, ['graph', 'a', '--depth', '1'])).out;
    expect(mm.split('\n')[0]).toBe('graph LR');
    expect(mm).toContain('  n_a["a"]');
    expect(mm).toContain('  n_a -->|depends-on| n_b');
    expect(mm).not.toContain('n_c');
    const dot = (await run(dir, ['graph', 'a', '--format', 'dot'])).out;
    expect(dot).toContain('digraph knowledge {');
    expect(dot).toContain('"b" -> "c" [label="depends-on"];');
    const json = JSON.parse(
      (await run(dir, ['graph', '--type', 'decision', '--format', 'json'])).out,
    );
    expect(json).toEqual({ nodes: ['b'], edges: [] });
    const trunk = JSON.parse(
      (await run(dir, ['graph', '--trunk', 'systems', '--format', 'json'])).out,
    );
    expect(trunk.nodes).toEqual(['a', 'b', 'd', 'e']);
    expect(trunk.edges).toHaveLength(3);
    const rel = JSON.parse(
      (await run(dir, ['graph', 'a', '--relation', 'relates-to', '--format', 'json'])).out,
    );
    expect(rel).toEqual({
      nodes: ['a', 'd'],
      edges: [{ src: 'a', type: 'relates-to', dst: 'd' }],
    });
    expect((await run(dir, ['graph'])).code).toBe(1);
  });

  it('retrieval.embedder defaults to local-hashed and leaves query results unchanged', async () => {
    const plain = project(CORPUS);
    expect(loadRetrievalConfig(plain).embedder).toBe('local-hashed');
    await rebuildIndex(plain);
    const before = await queryIndex(plain, { text: 'gateway retries' });
    const named = project(CORPUS, 'retrieval:\n  embedder: local-hashed\n');
    await rebuildIndex(named);
    expect(await queryIndex(named, { text: 'gateway retries' })).toEqual(before);
    expect(
      new SqliteRetrievalIndex(
        join(named, '.ai-sdlc/context-index.db'),
        new HashedEmbedder(),
      ).builtWith(),
    ).toEqual({ name: 'local-hashed', dimensions: 256 });
  });

  it('refuses an unknown embedder name', async () => {
    const dir = project(CORPUS, 'retrieval:\n  embedder: nonesuch\n');
    await expect(rebuildIndex(dir)).rejects.toThrow(/unknown embedder 'nonesuch'/);
    expect((await run(dir, ['index'])).code).toBe(1);
  });

  it('refuses a query against an index built with a different embedder, naming the rebuild command', async () => {
    const dir = project(CORPUS);
    await rebuildIndex(dir, new AxisEmbedder({ gateway: [1, 0, 0, 0] }));
    await expect(queryIndex(dir, { text: 'gateway' })).rejects.toThrow(
      /built with embedder 'axis'.*'local-hashed'.*cli-context index/,
    );
    for (const args of [
      ['query', 'gateway'],
      ['related', 'a'],
    ]) {
      const r = await run(dir, args);
      expect(r.code).toBe(1);
      expect(r.err).toContain('cli-context index');
    }
    await rebuildIndex(dir);
    expect((await queryIndex(dir, { text: 'gateway' })).length).toBeGreaterThan(0);
  });

  it('related and graph refuse on a backend that does not serve the index, naming it', async () => {
    const dir = project(
      REL,
      'knowledge:\n  backend: remote\n  backendModule: ai-sdlc-fixture-remote\n',
    );
    const pkgDir = join(dir, 'node_modules/ai-sdlc-fixture-remote');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      '{"name":"ai-sdlc-fixture-remote","main":"index.js"}',
    );
    writeFileSync(
      join(pkgDir, 'index.js'),
      "exports.registerKnowledgeBackends = (r) => r.registerKnowledgeBackend('remote', () => ({ kind: 'remote', get: () => null, list: () => [] }));\n",
    );
    for (const args of [
      ['related', 'a'],
      ['graph', 'a'],
    ]) {
      const r = await run(dir, args);
      expect(r.code).toBe(1);
      expect(r.err).toContain(`cli-context ${args[0]} is not available on the 'remote' backend`);
      expect(r.out).toBe('');
    }
  });
});
