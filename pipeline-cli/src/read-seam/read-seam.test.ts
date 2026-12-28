import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { hashValue, type KnowledgeEntry } from '../knowledge/entry.js';
import {
  knowledgeGet,
  knowledgeGraph,
  knowledgeTree,
  knowledgeQuery,
  knowledgeRelated,
  MAX_GRAPH_DEPTH,
} from '../knowledge/read-seam.js';
import { rebuildIndex } from '../knowledge/retrieval/service.js';
import { listMemory, showMemory } from './memory.js';
import { MAX_PAGE_LIMIT, MAX_TEXT_BYTES, paginate, textRange } from './range.js';
import { listRfcs, rfcDetail, showRfc } from './rfcs.js';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'read-seam-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) removeFixtureDir(dirs.pop()!);
});

function mk(id: string, target?: string): KnowledgeEntry {
  const value = `entry ${id} about gateways`;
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
    relations: target ? [{ type: 'depends-on', target }] : [],
    contentHash: hashValue(value),
    body: '',
  };
}

function knowledgeProject(entries: KnowledgeEntry[]): string {
  const root = tmp();
  for (const e of entries) {
    const p = join(root, '.ai-sdlc/knowledge/systems', `${e.id}.md`);
    mkdirSync(join(root, '.ai-sdlc/knowledge/systems'), { recursive: true });
    const { body, ...fm } = e;
    writeFileSync(p, `---\n${JSON.stringify(fm)}\n---\n${body}\n`);
  }
  return root;
}

function snapshot(dir: string): string {
  return readdirSync(dir)
    .sort()
    .map((f) => {
      const p = join(dir, f);
      return `${f}:${statSync(p).mtimeMs}:${createHash('sha1').update(readFileSync(p)).digest('hex')}`;
    })
    .join('\n');
}

describe('range helpers', () => {
  it('pages with a limit enforced in code', () => {
    const all = Array.from({ length: 500 }, (_, i) => i);
    expect(paginate(all, { limit: 100000 }).items).toHaveLength(MAX_PAGE_LIMIT);
    const p = paginate(all, { offset: 495, limit: 10 });
    expect(p.items).toHaveLength(5);
    expect(p.nextOffset).toBeNull();
    expect(paginate(all, { limit: 0 }).limit).toBe(1);
    expect(paginate(all, { offset: -3, limit: 2 }).offset).toBe(0);
  });

  it('returns ranges bounded in bytes without splitting characters', () => {
    const text = 'é'.repeat(MAX_TEXT_BYTES); // 2 bytes each
    const r = textRange(text, { maxBytes: 10_000_000 });
    expect(r.bytes).toBeLessThanOrEqual(MAX_TEXT_BYTES);
    expect(r.totalBytes).toBe(MAX_TEXT_BYTES * 2);
    expect(r.nextOffset).toBe(r.bytes);
    expect(r.text).not.toContain('�');
    const odd = textRange(text, { offset: 1, maxBytes: 5 });
    expect(odd.offset).toBe(2);
    expect(odd.text).toBe('éé');
    expect(textRange('€', { maxBytes: 1 }).text).toBe('€');
    expect(textRange('abc', { offset: 99 })).toMatchObject({ text: '', nextOffset: null });
  });
});

describe('knowledge read seam', () => {
  it('stops the graph at the depth limit and the node limit', async () => {
    const ids = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'];
    const root = knowledgeProject(ids.map((id, i) => mk(id, ids[i + 1])));
    await rebuildIndex(root);
    const deep = knowledgeGraph(root, { id: 'n1', depth: 50 });
    expect(deep.depth).toBe(MAX_GRAPH_DEPTH);
    expect(deep.depthLimited).toBe(true);
    expect(deep.nodes).toEqual(['n1', 'n2', 'n3', 'n4']);
    const wide = knowledgeGraph(root, { depth: 1, maxNodes: 3 });
    expect(wide.nodes).toHaveLength(3);
    expect(wide.nodesLimited).toBe(true);
    expect(wide.edges.every((e) => wide.nodes.includes(e.src) && wide.nodes.includes(e.dst))).toBe(
      true,
    );
    const seeded = knowledgeGraph(root, { id: 'n7', depth: 3, maxNodes: 2 });
    expect(seeded.nodes).toContain('n7');
    expect(seeded.nodes).toHaveLength(2);
    const small = knowledgeGraph(root, { id: 'n1', depth: 1 });
    expect(small.depthLimited).toBe(false);
    expect(small.nodesLimited).toBe(false);
  });

  it('keeps the seed and the nearest entries when the node cap cuts the graph, with summaries', async () => {
    const ids = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'];
    const root = knowledgeProject(ids.map((id, i) => mk(id, ids[i + 1])));
    await rebuildIndex(root);
    const g = knowledgeGraph(root, { id: 'n4', depth: 3, maxNodes: 3 });
    expect(g.nodes).toEqual(['n3', 'n4', 'n5']);
    expect(g.nodesLimited).toBe(true);
    expect(g.hidden).toBe(4);
    expect(g.summaries.map((x) => [x.id, x.distance])).toEqual([
      ['n3', 1],
      ['n4', 0],
      ['n5', 1],
    ]);
    expect(g.summaries[1]).toMatchObject({
      title: 'entry n4 about gateways',
      trunk: 'systems',
      type: 'fact',
      authority: 'inferred',
      confidence: 0.7,
      superseded: false,
      supersededBy: null,
    });
    const shallow = knowledgeGraph(root, { id: 'n4', depth: 1 });
    expect(shallow.beyond).toBe(2);
    expect(knowledgeGraph(root, { id: 'n4', depth: 3 }).beyond).toBe(0);
  });

  it('lists the tree by trunk and type, pages and filters it, and reads one entry', () => {
    const ids = ['n1', 'n2', 'n3'];
    const entries = ids.map((id, i) => mk(id, ids[i + 1]));
    const root = knowledgeProject(entries);
    const t = knowledgeTree(root, { trunk: 'systems', type: 'fact', limit: 2 });
    expect(t.total).toBe(3);
    expect(t.items.map((x) => x.id)).toEqual(['n1', 'n2']);
    expect(t.nextOffset).toBe(2);
    expect(t.trunks.map((x) => x.trunk)).toEqual([
      'systems',
      'products',
      'customers',
      'decisions',
      'people',
      'process',
      'memory',
    ]);
    expect(t.trunks[0]).toEqual({
      trunk: 'systems',
      count: 3,
      types: [{ type: 'fact', count: 3 }],
    });
    expect(knowledgeTree(root).items).toEqual([]);
    const found = knowledgeTree(root, { text: 'N2' });
    expect(found.items.map((x) => x.id)).toEqual(['n2']);
    expect(found.all).toBe(1);

    expect(knowledgeGet(root, 'nope')).toBeNull();
    const e = knowledgeGet(root, 'n2')!;
    expect(e).toMatchObject({ id: 'n2', value: 'entry n2 about gateways', source: 'src/n2.ts' });
    expect(e.proof).toBeNull();
    expect(e.reverify).toBeNull();
    expect(e.relationsTotal).toBe(2);
    expect(e.relations.map((r) => [r.id, r.direction])).toEqual([
      ['n3', 'out'],
      ['n1', 'in'],
    ]);
  });

  it('classifies a proof and names the entry that replaced a superseded one', () => {
    const root = knowledgeProject([]);
    const write = (id: string, extra: Record<string, unknown>) => {
      const value = `v ${id}`;
      const fm = { ...mk(id), value, contentHash: hashValue(value), ...extra };
      const { body: _b, ...rest } = fm;
      mkdirSync(join(root, '.ai-sdlc/knowledge/systems'), { recursive: true });
      writeFileSync(
        join(root, '.ai-sdlc/knowledge/systems', `${id}.md`),
        `---\n${JSON.stringify(rest)}\n---\n\n`,
      );
    };
    write('old', { status: 'superseded', proof: 'AISDLC-12' });
    write('new', { supersedes: 'old', proof: 'DEC-0001', reverify: 'later' });
    write('r', { proof: 'RFC-0066' });
    write('o', { proof: 'docs/a.md' });
    const kind = (id: string) => knowledgeGet(root, id)!.proof!.kind;
    expect([kind('old'), kind('new'), kind('r'), kind('o')]).toEqual([
      'task',
      'decision',
      'rfc',
      'other',
    ]);
    expect(knowledgeGet(root, 'old')).toMatchObject({ superseded: true, supersededBy: 'new' });
    expect(knowledgeGet(root, 'new')!.reverify).toBe('later');
  });

  it('pages related and query results', async () => {
    const ids = ['n1', 'n2', 'n3', 'n4'];
    const root = knowledgeProject(ids.map((id, i) => mk(id, ids[i + 1])));
    await rebuildIndex(root);
    const rel = knowledgeRelated(root, 'n1', { depth: 99, limit: 2 });
    expect(rel.items).toHaveLength(2);
    expect(rel.nextOffset).toBe(2);
    expect(rel.total).toBe(3);
    const q = await knowledgeQuery(root, { text: 'gateways', limit: 2 });
    expect(q.items).toHaveLength(2);
    expect(q.nextOffset).toBe(2);
    const q2 = await knowledgeQuery(root, { text: 'gateways', limit: 2, offset: 2 });
    expect(q2.items).toHaveLength(2);
    expect(q2.nextOffset).toBeNull();
  });

  it('refuses a query when no index exists and creates nothing', async () => {
    const root = knowledgeProject([mk('a')]);
    await expect(knowledgeQuery(root, { text: 'gateways' })).rejects.toThrow(
      /retrieval index not found/,
    );
    expect(readdirSync(join(root, '.ai-sdlc'))).toEqual(['knowledge']);
  });

  it('never records a session ledger from a read', async () => {
    const root = knowledgeProject([mk('a')]);
    await rebuildIndex(root);
    const before = readdirSync(join(root, '.ai-sdlc')).sort();
    const q = await knowledgeQuery(root, { text: 'gateways', sessionId: 's1', moment: 'prompt' });
    expect(q.items.length).toBeGreaterThan(0);
    expect(readdirSync(join(root, '.ai-sdlc')).sort()).toEqual(before);
  });

  it('works with an unrelated working directory', async () => {
    const root = knowledgeProject([mk('a', 'b'), mk('b')]);
    await rebuildIndex(root);
    const prev = process.cwd();
    process.chdir(tmp());
    try {
      expect(knowledgeGraph(root, { id: 'a' }).nodes).toEqual(['a', 'b']);
      expect(knowledgeRelated(root, 'a').items).toHaveLength(1);
      expect((await knowledgeQuery(root, { text: 'gateways' })).items.length).toBeGreaterThan(0);
    } finally {
      process.chdir(prev);
    }
  });
});

function rfcProject(): string {
  const root = tmp();
  const dir = join(root, 'spec', 'rfcs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'RFC-0001-alpha.md'),
    '---\ntitle: Alpha\nlifecycle: Draft\n---\n# Alpha\n\n## Open Questions\n\n1. Q1 — what about x?\n2. Q2 — and y?\n',
  );
  writeFileSync(
    join(dir, 'RFC-0002-beta.md'),
    `---\ntitle: Beta\nlifecycle: Signed Off\n---\n# Beta\n\n${'é'.repeat(MAX_TEXT_BYTES)}\n`,
  );
  writeFileSync(join(dir, 'README.md'), '# not an rfc');
  writeFileSync(
    join(dir, 'RFC-0001-template.md'),
    '---\nid: RFC-NNNN\ntitle: Template\n---\n## Open Questions\n\n1. Placeholder\n',
  );
  return root;
}

describe('rfcs read seam', () => {
  it('lists id, title, lifecycle and open question count', () => {
    const page = listRfcs(rfcProject());
    expect(page.total).toBe(2);
    expect(page.items[0]).toEqual({
      id: 'RFC-0001',
      title: 'Alpha',
      lifecycle: 'Draft',
      openQuestions: 2,
      taskTotal: 0,
      landedCount: 0,
      stage: 'decide',
      next: { kind: 'answer-question', id: 'Q1', text: 'Answer Q1: what about x?' },
    });
    expect(page.items[1]).toMatchObject({ id: 'RFC-0002', openQuestions: 0 });
    expect(listRfcs(rfcProject(), { limit: 1 }).nextOffset).toBe(1);
  });

  it('lists plans with open questions first, then newest first, before paging', () => {
    const root = tmp();
    const dir = join(root, 'spec', 'rfcs');
    mkdirSync(dir, { recursive: true });
    for (const [n, oqs] of [
      ['0002', 0],
      ['0010', 2],
      ['0040', 0],
      ['0050', 1],
    ] as const) {
      const questions = Array.from({ length: oqs }, (_, i) => `${i + 1}. Q${i + 1} — why?`);
      writeFileSync(
        join(dir, `RFC-${n}-x.md`),
        `---\ntitle: T${n}\nlifecycle: Draft\n---\n# T\n\n## Open Questions\n\n${questions.join('\n')}\n`,
      );
    }
    const ids = (page: { offset?: number; limit?: number }) =>
      listRfcs(root, page).items.map((i) => i.id);
    expect(ids({})).toEqual(['RFC-0050', 'RFC-0010', 'RFC-0040', 'RFC-0002']);
    expect(ids({ offset: 1, limit: 2 })).toEqual(['RFC-0010', 'RFC-0040']);
  });

  it('shows an RFC in bounded ranges and a typed not-found', () => {
    const root = rfcProject();
    const first = showRfc(root, 'rfc-0002');
    if (!first.ok) throw new Error('expected ok');
    expect(first.bytes).toBeLessThanOrEqual(MAX_TEXT_BYTES);
    expect(first.nextOffset).not.toBeNull();
    const next = showRfc(root, 'RFC-0002', { offset: first.nextOffset! });
    expect(next.ok && next.offset).toBe(first.nextOffset);
    expect(showRfc(root, 'RFC-9999')).toEqual({ ok: false, error: 'not-found', id: 'RFC-9999' });
  });

  it('details an RFC: summary, questions and tasks linked by label or reference', () => {
    const root = tmp();
    const dir = join(root, 'spec', 'rfcs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'RFC-0007-gamma.md'),
      '---\ntitle: Gamma\nlifecycle: Draft\n---\n# Gamma\n\n## Summary\n\nFirst para\nstill first.\n\nSecond para.\n\n## Open Questions\n\n1. OQ-1 — open one?\n2. OQ-2 — done one?\n   **Resolution:** yes\n',
    );
    const tasks = join(root, 'backlog', 'tasks');
    const done = join(root, 'backlog', 'completed');
    mkdirSync(tasks, { recursive: true });
    mkdirSync(done, { recursive: true });
    const t = (id: string, status: string, extra: string) =>
      `---\nid: ${id}\ntitle: Task ${id}\nstatus: ${status}\n${extra}---\n`;
    writeFileSync(join(tasks, 'a.md'), t('T-1', 'To Do', 'labels:\n  - rfc-0007\n'));
    writeFileSync(
      join(done, 'b.md'),
      t('T-2', 'Done', 'references:\n  - spec/rfcs/RFC-0007-gamma.md\n'),
    );
    writeFileSync(join(tasks, 'c.md'), t('T-3', 'To Do', 'labels:\n  - rfc-0070\n'));
    const d = rfcDetail(root, 'rfc-0007');
    if (!d.ok) throw new Error('expected ok');
    expect(d.summary).toBe('First para still first.');
    expect(d.questions).toEqual([
      { id: 'OQ-1', title: 'open one?', open: true },
      { id: 'OQ-2', title: 'done one?', open: false },
    ]);
    expect(d.tasks.map((x) => [x.id, x.landed])).toEqual([
      ['T-1', false],
      ['T-2', true],
    ]);
    expect([d.taskTotal, d.landedCount]).toEqual([2, 1]);
    expect(rfcDetail(root, 'RFC-9999')).toEqual({ ok: false, error: 'not-found', id: 'RFC-9999' });
  });

  it('works with an unrelated working directory', () => {
    const root = rfcProject();
    const prev = process.cwd();
    process.chdir(tmp());
    try {
      expect(listRfcs(root).total).toBe(2);
      expect(showRfc(root, 'RFC-0001').ok).toBe(true);
    } finally {
      process.chdir(prev);
    }
  });

  it('lists nothing when there is no registry', () => {
    expect(listRfcs(tmp()).total).toBe(0);
  });
});

describe('memory read seam', () => {
  function memoryProject() {
    const root = tmp();
    const home = tmp();
    const dir = join(root, 'mem');
    mkdirSync(join(root, '.claude'), { recursive: true });
    writeFileSync(
      join(root, '.claude', 'settings.json'),
      JSON.stringify({ autoMemoryDirectory: dir }),
    );
    mkdirSync(dir);
    writeFileSync(join(dir, 'MEMORY.md'), '- [One](one.md) — hook\n');
    writeFileSync(
      join(dir, 'one.md'),
      '---\nname: One\ndescription: first\ntype: user\n---\nbody one\n',
    );
    writeFileSync(
      join(dir, 'big.md'),
      `---\nname: Big\ndescription: large\ntype: project\n---\n${'x'.repeat(MAX_TEXT_BYTES * 2)}\n`,
    );
    return { root, home, dir };
  }

  it('lists and shows notes without writing to the folder', () => {
    const { root, home, dir } = memoryProject();
    const before = snapshot(dir);
    const page = listMemory(root, {}, { home });
    expect(page.items.map((n) => n.file)).toEqual(['big.md', 'one.md']);
    expect(page.items[1]).toMatchObject({ name: 'One', type: 'user' });
    const one = showMemory(root, 'one.md', {}, { home });
    expect(one.ok && one.text).toContain('body one');
    const big = showMemory(root, 'big.md', {}, { home });
    if (!big.ok) throw new Error('expected ok');
    expect(big.bytes).toBeLessThanOrEqual(MAX_TEXT_BYTES);
    expect(big.nextOffset).not.toBeNull();
    expect(showMemory(root, '../etc/passwd', {}, { home })).toEqual({
      ok: false,
      error: 'not-found',
      file: '../etc/passwd',
    });
    expect(snapshot(dir)).toBe(before);
  });

  it('returns an empty list for a missing folder and works from another cwd', () => {
    const { root, home } = memoryProject();
    const prev = process.cwd();
    process.chdir(tmp());
    try {
      expect(listMemory(root, {}, { home }).total).toBe(2);
      expect(listMemory(tmp(), {}, { home }).total).toBe(0);
    } finally {
      process.chdir(prev);
    }
  });
});
