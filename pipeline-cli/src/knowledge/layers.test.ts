/** AISDLC-1884: decisions are read from the catalog, with no copied entry. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { buildContextCli } from '../cli/context.js';
import {
  appendDecisionEvent,
  makeDecisionOpenedEvent,
  makeOperatorAnsweredEvent,
  makeSupersededEvent,
} from '../decisions/event-log.js';
import { HOMES, layerOf } from './homes.js';
import { layerRecord } from './layers.js';
import {
  knowledgeGet,
  knowledgeGraph,
  knowledgeQuery,
  knowledgeRelated,
  knowledgeTree,
  readKnowledgeGraph,
} from './read-seam.js';
import { compactSession, queryIndex, rebuildIndex } from './retrieval/service.js';

let root: string;
let tick = 0;
/** One second per event: events of the same millisecond have no order in the log. */
const at = (): Date => new Date(Date.UTC(2026, 9, 1, 0, 0, tick++));

function decide(id: string, summary: string): void {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: id,
      source: 'ad-hoc',
      scope: 'workspace',
      summary,
      body: `Long context for ${id}.`,
      options: [{ id: 'a', description: `Adopt ${summary}` }],
      recommendedOptionId: 'a',
      recommendationReason: 'it is the only option',
      by: 'author',
      now: at(),
    }),
    { workDir: root },
  );
}

function answer(id: string): void {
  appendDecisionEvent(
    makeOperatorAnsweredEvent({ decisionId: id, chosenOptionId: 'a', by: 'operator', now: at() }),
    { workDir: root },
  );
}

function supersede(id: string, by: string): void {
  appendDecisionEvent(
    makeSupersededEvent({
      decisionId: id,
      supersededBy: by,
      reason: 'replaced',
      by: 'operator',
      now: at(),
    }),
    {
      workDir: root,
    },
  );
}

function rule(): void {
  const dir = join(root, '.ai-sdlc/knowledge/process');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'rule-a.md'),
    [
      '---',
      'id: rule-a',
      'trunk: process',
      'type: constraint',
      'value: gateway rule',
      'confidence: 0.8',
      'authority: inferred',
      'scope: internal',
      'source: CLAUDE.md',
      "observed: '2026-10-01'",
      'decay: durable',
      'relations:',
      '  - type: depends_on',
      '    target: DEC-0423',
      'contentHash: x',
      '---',
      '',
    ].join('\n'),
  );
}

async function cli(args: string[]): Promise<string> {
  let out = '';
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((s) => ((out += s), true));
  try {
    await buildContextCli([...args, '--project-dir', root]).parseAsync();
  } finally {
    spy.mockRestore();
  }
  return out;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'layers-'));
  rule();
  decide('DEC-0423', 'affected-only gateway tests');
  answer('DEC-0423');
});
afterEach(() => {
  removeFixtureDir(root);
  process.exitCode = 0;
});

describe('decision layer', () => {
  it('has one row per kind of fact and names a layer by id', () => {
    expect(HOMES).toHaveLength(10);
    expect(layerOf('DEC-0423')).toBe('decisions');
    expect(layerOf('rule-a')).toBe('knowledge');
    expect(layerRecord(root, 'rule-a')).toBeNull();
    expect(layerRecord(root, 'DEC-9999')).toBeNull();
  });

  it('get returns the catalog record with its layer and no copied entry', async () => {
    const got = JSON.parse(await cli(['get', 'DEC-0423', '--json']));
    expect(got).toMatchObject({
      id: 'DEC-0423',
      layer: 'decisions',
      citation: '.ai-sdlc/_decisions#DEC-0423',
      fields: { type: 'decision', proof: 'DEC-0423' },
    });
    expect(got.body).toContain('Chosen: Adopt affected-only gateway tests');
    expect(got.body).toContain('Long context for DEC-0423.');
    expect(await cli(['get', 'DEC-0423'])).toContain('layer: decisions');
    expect(JSON.parse(await cli(['get', 'rule-a', '--json'])).layer).toBe('knowledge');
    expect(knowledgeGet(root, 'DEC-0423')).toMatchObject({
      layer: 'decisions',
      proof: { id: 'DEC-0423', kind: 'decision' },
      relations: [{ id: 'rule-a', direction: 'in', relation: 'depends_on' }],
    });
  });

  it('shows a superseded decision as superseded in get without a rebuild', async () => {
    await rebuildIndex(root);
    decide('DEC-0500', 'full gateway tests');
    answer('DEC-0500');
    supersede('DEC-0423', 'DEC-0500');
    const got = JSON.parse(await cli(['get', 'DEC-0423', '--json']));
    expect(got.fields.status).toBe('superseded');
    expect(got.supersededBy).toBe('DEC-0500');
    expect(knowledgeGet(root, 'DEC-0423')).toMatchObject({
      superseded: true,
      supersededBy: 'DEC-0500',
    });
    // related and graph read the new edge from the catalog, not from the index built before it.
    expect(knowledgeRelated(root, 'DEC-0500').items.map((h) => h.id)).toEqual(['DEC-0423']);
    expect(knowledgeGraph(root, { id: 'DEC-0423' }).edges).toContainEqual({
      src: 'DEC-0500',
      type: 'supersedes',
      dst: 'DEC-0423',
    });
  });

  it('query keeps its JSON shape plus layer, and an excerpt for a catalog hit', async () => {
    await rebuildIndex(root);
    const { results } = JSON.parse(await cli(['query', 'gateway']));
    const base = ['citations', 'contentHash', 'id', 'layer', 'score', 'tokens'];
    const byId = new Map<string, Record<string, unknown>>(
      results.map((h: { id: string }) => [h.id, h]),
    );
    expect(Object.keys(byId.get('rule-a')!).sort()).toEqual(base);
    expect(Object.keys(byId.get('DEC-0423')!).sort()).toEqual([...base, 'excerpt'].sort());
    expect(byId.get('DEC-0423')).toMatchObject({
      layer: 'decisions',
      citations: ['.ai-sdlc/_decisions#DEC-0423'],
    });
    expect((await knowledgeQuery(root, { text: 'gateway' })).items).toHaveLength(2);
  });

  it('keeps decision nodes in the graph and tree the desktop app reads', async () => {
    decide('DEC-0600', 'open question');
    await rebuildIndex(root);
    const graph = await readKnowledgeGraph(root, { trunk: 'decisions' });
    expect(graph.nodes).toEqual(['DEC-0423']);
    expect(graph.summaries[0]).toMatchObject({ type: 'decision', trunk: 'decisions' });
    const around = await readKnowledgeGraph(root, { id: 'rule-a' });
    expect(around.nodes).toContain('DEC-0423');
    expect(knowledgeTree(root, { type: 'decision' }).items.map((i) => i.id)).toEqual(['DEC-0423']);
    // An open decision is not listed but still answers a lookup.
    expect(knowledgeGet(root, 'DEC-0600')?.title).toBe('open question [open]');
  });

  it('keeps a loaded decision in the session ledger across a compaction', async () => {
    await rebuildIndex(root);
    await queryIndex(root, { text: 'gateway', sessionId: 's1' });
    expect(compactSession(root, 's1', 'we follow DEC-0423')).toEqual({ kept: 1, dropped: 1 });
  });
});
