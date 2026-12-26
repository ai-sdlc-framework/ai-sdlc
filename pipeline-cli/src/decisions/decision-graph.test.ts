import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildDecisionGraph, type GraphLedger } from './decision-graph.js';
import type { Decision } from './decision-record.js';
import type { StructureView } from './structure-view.js';

const dec = (id: string, over: { lifecycle?: string; scope?: string; tier?: string } = {}) =>
  ({
    metadata: { id, scope: over.scope ?? 'workspace' },
    spec: { summary: `summary of ${id}`, options: [] },
    status: {
      lifecycle: over.lifecycle ?? 'open',
      ...(over.tier ? { escalationTier: over.tier } : {}),
    },
  }) as unknown as Decision;

type Link = StructureView['links'][number];
const link = (to: string, type: Link['type'], basis: Link['basis'] = 'quoted'): Link => ({
  to,
  type,
  basis,
});
const moot = (...targets: string[]) => ({
  id: 'a',
  effects: targets.map((target) => ({ kind: 'moot' as const, target, basis: 'quoted' as const })),
});
const block = (
  links: Link[] = [],
  options: StructureView['options'] = [],
): { structure: StructureView } => ({ structure: { links, options } });

function graph(decisions: Decision[], ledgers: Record<string, GraphLedger>) {
  return buildDecisionGraph(decisions, (id) => ledgers[id] ?? {});
}

const ids = ['DEC-0001', 'DEC-0002', 'DEC-0003', 'DEC-0004'];
const four = () => ids.map((id) => dec(id));
const blank = () => Object.fromEntries(ids.map((id) => [id, block()]));

describe('buildDecisionGraph order', () => {
  it('puts first the decision whose single option makes the most others fall away', () => {
    const g = graph(four(), {
      ...blank(),
      // Two options with one target each do not add up.
      'DEC-0002': block([], [moot('DEC-0001'), { ...moot('DEC-0003'), id: 'b' }]),
      'DEC-0004': block([], [moot('DEC-0001', 'DEC-0003')]),
    });
    expect(g.order).toEqual(['DEC-0004', 'DEC-0002', 'DEC-0001', 'DEC-0003']);
    expect(g.nodes.find((n) => n.id === 'DEC-0004')!.settles).toBe(2);
  });

  it('then the one that reaches the most others over settles and shapes links', () => {
    const g = graph(four(), {
      ...blank(),
      'DEC-0001': block([link('DEC-0002', 'relates')]),
      'DEC-0003': block([link('DEC-0004', 'shapes')]),
      'DEC-0004': block([link('DEC-0002', 'settles'), link('DEC-0003', 'shapes')]),
    });
    // 3 and 4 form a loop: each reaches the other two.
    expect(g.order).toEqual(['DEC-0003', 'DEC-0004', 'DEC-0001', 'DEC-0002']);
    expect(g.nodes.find((n) => n.id === 'DEC-0003')!.affects).toBe(2);
    expect(g.nodes.find((n) => n.id === 'DEC-0001')!.affects).toBe(0);
  });

  it('then one that needs the operator, then by id', () => {
    const g = graph(
      [
        dec('DEC-10000'),
        dec('DEC-0002'),
        dec('DEC-0003', { scope: 'money' }),
        dec('DEC-0004', { tier: 'operator' }),
        dec('DEC-0005'),
      ],
      {
        'DEC-10000': block(),
        'DEC-0002': block(),
        'DEC-0003': block(),
        'DEC-0004': block(),
        'DEC-0005': { ...block(), draft: 'Domain review. Class: c (legal).' },
      },
    );
    expect(g.order).toEqual(['DEC-0003', 'DEC-0004', 'DEC-0005', 'DEC-0002', 'DEC-10000']);
  });

  it('puts a decision with no block after those with one, in the order given', () => {
    const g = graph(four(), { 'DEC-0004': block(), 'DEC-0002': block() });
    expect(g.order).toEqual(['DEC-0002', 'DEC-0004', 'DEC-0001', 'DEC-0003']);
    expect(g.withoutBlock).toBe(2);
  });

  it('keeps the given order and draws no line when no decision has a block', () => {
    const given = [dec('DEC-0003'), dec('DEC-0001'), dec('DEC-0002', { lifecycle: 'answered' })];
    const g = graph(given, {});
    expect(g.order).toEqual(['DEC-0003', 'DEC-0001']);
    expect(g.nodes.map((n) => n.id)).toEqual(['DEC-0003', 'DEC-0001']);
    expect(g.links).toEqual([]);
    expect(g.withoutBlock).toBe(2);
  });
});

describe('buildDecisionGraph nodes and links', () => {
  it('adds a closed decision only when an open one rests on it, and turns that link around', () => {
    const g = graph(
      [
        dec('DEC-0001'),
        dec('DEC-0008', { lifecycle: 'answered' }),
        dec('DEC-0009', { lifecycle: 'withdrawn' }),
      ],
      {
        'DEC-0001': block([link('DEC-0009', 'rests-on'), link('DEC-0008', 'relates')]),
      },
    );
    expect(g.nodes.map((n) => [n.id, n.open])).toEqual([
      ['DEC-0001', true],
      ['DEC-0009', false],
    ]);
    expect(g.links).toEqual([
      { from: 'DEC-0009', to: 'DEC-0001', type: 'rests-on', basis: 'quoted' },
    ]);
    expect(g.order).toEqual(['DEC-0001']);
  });

  it('leaves out and counts a link to a missing decision, and keeps one of two same links', () => {
    const g = graph(four(), {
      'DEC-0001': block(
        [
          link('DEC-7777', 'settles'),
          link('DEC-0001', 'shapes'),
          link('DEC-0002', 'shapes', 'quoted'),
          link('DEC-0002', 'shapes', 'inferred'),
        ],
        [moot('DEC-7777', 'DEC-0001')],
      ),
    });
    expect(g.missingLinks).toBe(1);
    expect(g.links).toEqual([
      { from: 'DEC-0001', to: 'DEC-0002', type: 'shapes', basis: 'quoted' },
    ]);
    expect(g.nodes[0]!.settles).toBe(0);
    expect(g.nodes[0]!.options).toEqual([moot('DEC-7777', 'DEC-0001')]);
  });
});

describe('the decision map mockup', () => {
  interface Fixture {
    order: string[];
    decisions: {
      id: string;
      open: boolean;
      class?: string;
      links?: Link[];
      options?: StructureView['options'];
    }[];
  }
  const fixture = JSON.parse(
    readFileSync(new URL('./__fixtures__/decision-map-relations.json', import.meta.url), 'utf8'),
  ) as Fixture;

  it('computes the order of the mockup from its relations', () => {
    const decisions = fixture.decisions.map((d) =>
      dec(d.id, d.open ? {} : { lifecycle: 'answered' }),
    );
    const ledgers: Record<string, GraphLedger> = {};
    for (const d of fixture.decisions)
      if (d.open)
        ledgers[d.id] = {
          ...block(d.links, d.options),
          draft: `Class: ${d.class}.`,
        };
    const g = graph(decisions, ledgers);
    expect(g.order).toEqual(fixture.order);
    expect(g.missingLinks).toBe(0);
  });
});
