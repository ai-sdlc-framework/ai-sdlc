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

describe('buildDecisionGraph settled decisions and alarms (AISDLC-1803)', () => {
  const answered = (id: string) => dec(id, { lifecycle: 'answered' });

  it('returns two settled decisions with their link, and not one without a link', () => {
    const g = graph([answered('DEC-0001'), answered('DEC-0002'), answered('DEC-0003')], {
      'DEC-0001': block([link('DEC-0002', 'shapes'), link('DEC-7777', 'relates')]),
      'DEC-0003': block(),
    });
    expect(g.nodes).toEqual([]);
    expect(g.links).toEqual([]);
    expect(g.settled.nodes.map((n) => [n.id, n.open, n.hasBlock])).toEqual([
      ['DEC-0001', false, false],
      ['DEC-0002', false, false],
    ]);
    expect(g.settled.links).toEqual([
      { from: 'DEC-0001', to: 'DEC-0002', type: 'shapes', basis: 'quoted' },
    ]);
    expect(g.missingLinks).toBe(0);
  });

  it('leaves the map of open decisions and its order as they were, and adds the rest', () => {
    const decisions = [
      dec('DEC-0001'),
      dec('DEC-0002'),
      answered('DEC-0008'),
      answered('DEC-0009'),
    ];
    const g = graph(decisions, {
      'DEC-0001': block([
        link('DEC-0009', 'rests-on'),
        link('DEC-0008', 'relates'),
        link('DEC-0002', 'shapes', 'inferred'),
      ]),
      'DEC-0008': block([link('DEC-0001', 'settles')]),
      // The same link, quoted by a settled block.
      'DEC-0009': block([{ ...link('DEC-0001', 'rests-on'), to: 'DEC-0001' }]),
    });
    expect(g.nodes.map((n) => n.id)).toEqual(['DEC-0001', 'DEC-0002', 'DEC-0009']);
    expect(g.links.map((l) => `${l.from} ${l.to} ${l.type}`)).toEqual([
      'DEC-0009 DEC-0001 rests-on',
      'DEC-0001 DEC-0002 shapes',
    ]);
    expect(g.settled.nodes.map((n) => n.id)).toEqual(['DEC-0008']);
    expect(g.settled.links.map((l) => `${l.from} ${l.to} ${l.type}`)).toEqual([
      'DEC-0001 DEC-0008 relates',
      'DEC-0008 DEC-0001 settles',
      'DEC-0001 DEC-0009 rests-on',
    ]);
    expect(g.order).toEqual(['DEC-0001', 'DEC-0002']);
  });

  it('sends a link again when a settled block quotes what an open one inferred', () => {
    const g = graph([dec('DEC-0001'), answered('DEC-0009')], {
      'DEC-0001': block([link('DEC-0009', 'rests-on', 'inferred')]),
      'DEC-0009': block([link('DEC-0001', 'relates')]),
    });
    expect(g.links[0]!.basis).toBe('inferred');
    const q = graph([dec('DEC-0001'), dec('DEC-0002'), answered('DEC-0009')], {
      'DEC-0001': block([link('DEC-0002', 'shapes', 'inferred')]),
      'DEC-0009': block([link('DEC-0001', 'relates')]),
    });
    expect(q.links).toHaveLength(1);
    expect(q.settled.links).toEqual([
      { from: 'DEC-0009', to: 'DEC-0001', type: 'relates', basis: 'quoted' },
    ]);
  });

  it('marks an open KPI episode as an alarm, also at the operator tier', () => {
    const g = graph(
      [
        dec('DEC-0001', { scope: 'kpi:time-to-land' }),
        dec('DEC-0002', { scope: 'kpi:time-to-land', tier: 'operator' }),
      ],
      {},
    );
    expect(g.nodes.map((n) => n.alarm)).toEqual([true, true]);
  });

  it.each(['kpi-alarm:late-pr', 'webhook-health', 'webhook-health:2026', 'session-rotation:x'])(
    'marks a decision of scope %s as an alarm and keeps it in the order',
    (scope) => {
      const g = graph([dec('DEC-0001', { scope }), dec('DEC-0002')], {});
      expect(g.nodes.map((n) => n.alarm)).toEqual([true, undefined]);
      expect(g.order).toEqual(['DEC-0001', 'DEC-0002']);
    },
  );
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
