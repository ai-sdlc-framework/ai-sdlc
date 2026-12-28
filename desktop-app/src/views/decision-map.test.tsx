/** AISDLC-1746: the decision map and the list in the best order to answer. */
import { calls } from '@ai-sdlc/control-contract';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { sampleDecisionGraph } from '../gallery/sample-decision-graph.js';
import { moveRow, syncTabStops } from '../keys/panes.js';
import {
  layoutMap,
  linkPath,
  shownGraph,
  whyLine,
  type DecisionGraph,
} from './decision-map-layout.js';
import { NO_LINKS_YET } from './DecisionMap.js';
import { INFERRED } from './DecisionStructure.js';
import { DecisionsView } from './DecisionsView.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

let root: Root | null = null;
beforeEach(() => localStorage.clear());
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const node = (id: string, over: Partial<DecisionGraph['nodes'][number]> = {}) => ({
  id,
  summary: `summary of ${id}`,
  open: true,
  needsPerson: false,
  hasBlock: true,
  settles: 0,
  affects: 0,
  options: [],
  ...over,
});

const GRAPH: DecisionGraph = {
  nodes: [
    node('DEC-0001', { needsPerson: true }),
    node('DEC-0002', { settles: 1, affects: 2 }),
    node('DEC-0003'),
    node('DEC-0004', { hasBlock: false }),
    node('DEC-0009', { open: false, hasBlock: false }),
  ],
  links: [
    { from: 'DEC-0002', to: 'DEC-0001', type: 'settles', basis: 'quoted' },
    { from: 'DEC-0002', to: 'DEC-0003', type: 'shapes', basis: 'inferred' },
    { from: 'DEC-0009', to: 'DEC-0001', type: 'rests-on', basis: 'quoted' },
  ],
  order: ['DEC-0002', 'DEC-0001', 'DEC-0003', 'DEC-0004'],
  withoutBlock: 1,
  missingLinks: 2,
};

const item = (id: string, lifecycle = 'open') => ({
  metadata: { id },
  spec: { summary: `summary of ${id}`, options: [] },
  status: { lifecycle },
});
/** The list's own order, which differs from the computed one. */
const LISTED = ['DEC-0004', 'DEC-0003', 'DEC-0001', 'DEC-0002', 'DEC-0005'];

function stub(graph: (() => DecisionGraph) | null = () => GRAPH) {
  return createStubApi({
    ...(graph ? { 'decisions.graph': graph } : {}),
    'decisions.list': (p) => {
      const items =
        p.state === 'open' ? LISTED.map((id) => item(id)) : [item('DEC-0009', 'answered')];
      return { items, total: items.length, nextCursor: null, skipped: 0 };
    },
    'decisions.show': (p) => ({
      found: true,
      decision: item(String(p.decisionId)),
      options: [{ id: 'opt-a', description: 'build no gate' }],
    }),
    'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.researchStatus': (p) => ({ state: 'ledger', decisionId: p.decisionId, ok: true }),
    'decisions.evidence': (p) => ({
      status: 'ledger',
      decisionId: p.decisionId,
      ok: true,
      claims: [],
      failures: [],
      draft: null,
      structure: {
        links: [],
        options: [
          {
            id: 'opt-a',
            effects: [
              { kind: 'moot', target: 'DEC-0001', basis: 'quoted' },
              { kind: 'changes', target: 'DEC-0003', basis: 'quoted' },
            ],
          },
        ],
      },
    }),
  });
}

async function mount(api = stub()) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<DecisionsView api={api.api} project="p" />));
  await vi.waitFor(() => expect(el.querySelector('[aria-label="Open decisions"]')).not.toBeNull());
  return el;
}

const click = (b: HTMLElement) => act(async () => b.click());
const box = (el: Element, id: string) => el.querySelector<HTMLElement>(`[data-box="${id}"]`)!;
const boxes = (el: Element) => [...el.querySelectorAll<HTMLElement>('[data-box]')];
const links = (el: Element) => [...el.querySelectorAll('[data-link]')];
const mapButton = (el: Element) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === 'Map')!;
const openRows = (el: Element) =>
  [...el.querySelectorAll('[aria-label="Open decisions"] button[data-nav]')].map((b) =>
    b.getAttribute('aria-label')!.slice(0, 8),
  );

describe('the list in the best order to answer', () => {
  it('follows the computed order, says so, and says why each stands there', async () => {
    const el = await mount();
    // One the graph does not name stays at the end.
    await vi.waitFor(() => expect(openRows(el)).toEqual([...GRAPH.order, 'DEC-0005']));
    expect(el.textContent).toContain(
      'In the best order to answer: what settles the most others comes first.',
    );
    const why = (id: string) => {
      const row = el.querySelector(`button[data-nav][aria-label^="${id} "]`)!;
      const ref = row.getAttribute('aria-describedby');
      return ref ? document.getElementById(ref)!.textContent : null;
    };
    expect(why('DEC-0002')).toBe('One option settles 1 other, affects 2');
    expect(why('DEC-0001')).toBe('Needs you');
    expect(why('DEC-0003')).toBe('Stands on its own');
    expect(why('DEC-0004')).toBe('No links recorded yet, so it comes after the others');
    expect(why('DEC-0005')).toBeNull();
    expect(whyLine(node('DEC-0001', { settles: 2 }))).toBe('One option settles 2 others');
  });
});

describe('the map', () => {
  it('draws every node and link, with the legend and a text name for each box', async () => {
    const el = await mount();
    await vi.waitFor(() => expect(boxes(el)).toHaveLength(5));
    expect(links(el).map((l) => l.getAttribute('data-link'))).toEqual(
      expect.arrayContaining(GRAPH.links.map((l) => `${l.from} ${l.to}`)),
    );
    expect(links(el)).toHaveLength(3);
    for (const l of links(el)) expect(l.getAttribute('marker-end')).toMatch(/^url\(#/);
    const inferred = el.querySelector('[data-link="DEC-0002 DEC-0003"]')!;
    expect(inferred.getAttribute('data-basis')).toBe('inferred');
    const map = el.querySelector('[aria-label="Decision map"]')!;
    expect(map.textContent).toContain(INFERRED);
    expect(map.textContent).toContain('does not exist: 2');
    expect(map.textContent).not.toContain(NO_LINKS_YET);
    expect(box(el, 'DEC-0001').getAttribute('aria-label')).toBe(
      'DEC-0001 summary of DEC-0001, needs you',
    );
    expect(box(el, 'DEC-0001').textContent).toContain('needs you');
    expect(box(el, 'DEC-0009').getAttribute('aria-label')).toContain('decided');
    expect(box(el, 'DEC-0009').textContent).toContain('decided');
  });

  it('opens a chosen box, highlights its links and dims the others', async () => {
    const el = await mount();
    await vi.waitFor(() => expect(boxes(el)).toHaveLength(5));
    expect(el.querySelector('[data-dim]')).toBeNull();
    await click(box(el, 'DEC-0003'));
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Summary of DEC-0003"]')).not.toBeNull(),
    );
    expect(box(el, 'DEC-0003').getAttribute('aria-current')).toBe('true');
    expect(box(el, 'DEC-0002').getAttribute('aria-label')).toContain('linked to DEC-0003');
    expect(box(el, 'DEC-0002').hasAttribute('data-dim')).toBe(false);
    expect(box(el, 'DEC-0001').getAttribute('data-dim')).toBe('true');
    const on = (link: string) => el.querySelector(`[data-link="${link}"]`)!.hasAttribute('data-on');
    expect(on('DEC-0002 DEC-0003')).toBe(true);
    expect(on('DEC-0002 DEC-0001')).toBe(false);
    expect(el.querySelector('[data-link="DEC-0002 DEC-0001"]')!.getAttribute('data-off')).toBe(
      'true',
    );
  });

  it('marks the boxes a tried option makes fall away or change, in words', async () => {
    const el = await mount();
    await vi.waitFor(() => expect(boxes(el)).toHaveLength(5));
    await click(box(el, 'DEC-0002'));
    const tryIt = () =>
      [...el.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === 'Try opt-a' || b.textContent === 'Try opt-a',
      );
    await vi.waitFor(() => expect(tryIt()).toBeDefined());
    await click(tryIt()!);
    expect(box(el, 'DEC-0001').getAttribute('data-moot')).toBe('true');
    expect(box(el, 'DEC-0001').textContent).toContain('would fall away');
    expect(box(el, 'DEC-0001').getAttribute('aria-label')).toContain('would fall away');
    expect(box(el, 'DEC-0003').getAttribute('data-changes')).toBe('true');
    expect(box(el, 'DEC-0003').textContent).toContain('would change');
    expect(box(el, 'DEC-0002').textContent).toContain('trying opt-a');
  });

  it('is one tab stop whose boxes are all reached with the movement keys', async () => {
    const el = await mount();
    await vi.waitFor(() => expect(boxes(el)).toHaveLength(5));
    syncTabStops(el);
    expect(boxes(el).filter((b) => b.tabIndex === 0)).toHaveLength(1);
    const all = boxes(el);
    all[0]!.focus();
    for (const next of all.slice(1)) {
      moveRow('next');
      expect(document.activeElement).toBe(next);
      expect(next.tagName).toBe('BUTTON');
    }
  });

  it('says so, and draws no map, when no links are recorded', async () => {
    const bare = {
      ...GRAPH,
      nodes: GRAPH.nodes.filter((n) => n.open).map((n) => ({ ...n, hasBlock: false })),
      links: [],
      missingLinks: 0,
      withoutBlock: 4,
    };
    const el = await mount(stub(() => bare));
    await vi.waitFor(() => expect(el.textContent).toContain(NO_LINKS_YET));
    expect(boxes(el)).toEqual([]);
    expect(el.textContent).not.toContain('In the best order to answer');
  });

  it('can be switched off, and stays off when the screen is opened again', async () => {
    const el = await mount();
    await vi.waitFor(() => expect(boxes(el)).toHaveLength(5));
    expect(mapButton(el).getAttribute('aria-pressed')).toBe('true');
    await click(mapButton(el));
    expect(boxes(el)).toEqual([]);
    expect(mapButton(el).getAttribute('aria-pressed')).toBe('false');
    act(() => root!.unmount());
    document.body.innerHTML = '';
    const again = await mount();
    expect(mapButton(again).getAttribute('aria-pressed')).toBe('false');
    expect(boxes(again)).toEqual([]);
    await click(mapButton(again));
    await vi.waitFor(() => expect(boxes(again)).toHaveLength(5));
  });

  it('keeps the list and its order with a service that has no graph read', async () => {
    const el = await mount(stub(null));
    await vi.waitFor(() => expect(el.textContent).toContain('Could not load the map'));
    expect(openRows(el)).toEqual(LISTED);
    expect(el.textContent).not.toContain('In the best order to answer');
  });
});

/** GRAPH with two linked settled decisions that nothing open rests on. */
const WITH_PAST: DecisionGraph = {
  ...GRAPH,
  settled: {
    nodes: [node('DEC-0007', { open: false }), node('DEC-0008', { open: false })],
    links: [{ from: 'DEC-0007', to: 'DEC-0008', type: 'shapes', basis: 'quoted' }],
  },
};
const button = (el: Element, name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === name);
const ids = (el: Element) =>
  boxes(el)
    .map((b) => b.getAttribute('data-box'))
    .sort();
const OPEN_ONLY = ['DEC-0001', 'DEC-0002', 'DEC-0003', 'DEC-0004', 'DEC-0009'];
const EVERYTHING = [...OPEN_ONLY, 'DEC-0007', 'DEC-0008'].sort();

async function reopen() {
  act(() => root!.unmount());
  document.body.innerHTML = '';
  return mount(stub(() => WITH_PAST));
}

describe('settled decisions, alarms and no links (AISDLC-1803)', () => {
  it('draws everything by default, open only when chosen, and remembers the choice', async () => {
    const el = await mount(stub(() => WITH_PAST));
    await vi.waitFor(() => expect(ids(el)).toEqual(EVERYTHING));
    expect(button(el, 'Everything')!.getAttribute('aria-pressed')).toBe('true');
    expect(links(el)).toHaveLength(4);
    const listed = openRows(el);
    await click(button(el, 'Open only')!);
    expect(ids(el)).toEqual(OPEN_ONLY);
    expect(links(el)).toHaveLength(3);
    expect(openRows(el)).toEqual(listed);
    const again = await reopen();
    await vi.waitFor(() => expect(ids(again)).toEqual(OPEN_ONLY));
    expect(button(again, 'Open only')!.getAttribute('aria-pressed')).toBe('true');
    await click(button(again, 'Everything')!);
    const third = await reopen();
    await vi.waitFor(() => expect(ids(third)).toEqual(EVERYTHING));
  });

  it('keeps the best order the same in both states', async () => {
    const el = await mount(stub(() => WITH_PAST));
    await vi.waitFor(() => expect(openRows(el)).toEqual([...GRAPH.order, 'DEC-0005']));
    await click(button(el, 'Open only')!);
    expect(openRows(el)).toEqual([...GRAPH.order, 'DEC-0005']);
    expect(shownGraph(WITH_PAST, true).order).toEqual(shownGraph(WITH_PAST, false).order);
  });

  it.each(['kpi-alarm:late-pr', 'webhook-health', 'session-rotation:planner'])(
    'lists a %s decision and leaves it off the map',
    async () => {
      // The service marks each of these scopes as an alarm.
      const alarmed: DecisionGraph = {
        ...WITH_PAST,
        nodes: GRAPH.nodes.map((n) => (n.id === 'DEC-0001' ? { ...n, alarm: true } : n)),
      };
      const el = await mount(stub(() => alarmed));
      await vi.waitFor(() => expect(boxes(el)).toHaveLength(6));
      expect(box(el, 'DEC-0001')).toBeNull();
      expect(links(el)).toHaveLength(2);
      expect(openRows(el)).not.toContain('DEC-0001');
      const alarms = () => el.querySelector('section[aria-label="Alarms"]')!;
      await click(alarms().querySelector('button')!);
      expect(alarms().textContent).toContain('summary of DEC-0001');
    },
  );

  it('shows no box and the sentence when the chosen state has no link, with the whole list', async () => {
    const bare: DecisionGraph = {
      ...WITH_PAST,
      nodes: GRAPH.nodes.filter((n) => n.open).map((n) => ({ ...n, hasBlock: false })),
      links: [],
      missingLinks: 1,
    };
    const el = await mount(stub(() => bare));
    await vi.waitFor(() => expect(boxes(el)).toHaveLength(6));
    const split = () => el.querySelector('[aria-label="Decision list"]')!.parentElement!;
    expect(split().hasAttribute('data-wide')).toBe(false);
    await click(button(el, 'Open only')!);
    expect(boxes(el)).toEqual([]);
    expect(el.querySelector('[aria-label="Decision map"]')).toBeNull();
    expect(el.querySelector('svg')).toBeNull();
    expect(el.textContent).toContain(NO_LINKS_YET);
    expect(el.textContent).toContain('does not exist: 1');
    expect(openRows(el)).toEqual([...GRAPH.order, 'DEC-0005']);
    expect(split().getAttribute('data-wide')).toBe('true');
    // Opening a decision gives the detail its pane again.
    await click(el.querySelector<HTMLElement>('[aria-label^="DEC-0001 "]')!);
    expect(split().hasAttribute('data-wide')).toBe(false);
    expect(el.textContent).toContain(NO_LINKS_YET);
  });

  it('gives the switch and every box to the keyboard, and says settled in a word', async () => {
    const el = await mount(stub(() => WITH_PAST));
    await vi.waitFor(() => expect(boxes(el)).toHaveLength(7));
    syncTabStops(el);
    for (const name of ['Open only', 'Everything']) {
      const b = button(el, name)!;
      expect(b.tagName).toBe('BUTTON');
      expect(b.tabIndex).toBe(0);
    }
    const all = boxes(el);
    all[0]!.focus();
    for (const next of all.slice(1)) {
      moveRow('next');
      expect(document.activeElement).toBe(next);
    }
    expect(box(el, 'DEC-0007').textContent).toContain('decided');
    expect(box(el, 'DEC-0007').getAttribute('aria-label')).toContain('decided');
    expect(box(el, 'DEC-0007').getAttribute('data-open')).toBe('false');
  });

  it('keeps the map of open decisions and offers no switch with an older service', async () => {
    const el = await mount();
    await vi.waitFor(() => expect(ids(el)).toEqual(OPEN_ONLY));
    expect(button(el, 'Everything')).toBeUndefined();
  });

  it('leaves an older app its map: the new response reads as before without the new fields', () => {
    const schema = calls['decisions.graph'].response;
    const sent = { ...WITH_PAST, nodes: [{ ...GRAPH.nodes[0]!, alarm: true }] };
    expect(schema.parse(sent)).toEqual(sent);
    // An older app's schema is this one without the new fields, and strips them.
    const older = schema.omit({ settled: true }).parse(sent);
    expect(older).not.toHaveProperty('settled');
    expect(older.links).toEqual(GRAPH.links);
    expect(schema.safeParse(GRAPH).success).toBe(true);
  });
});

describe('the layout', () => {
  const overlaps = (graph: DecisionGraph) => {
    const all = [...layoutMap(graph).boxes.values()];
    return all.some((a, i) =>
      all.some(
        (b, j) => i < j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h,
      ),
    );
  };

  it('puts closed decisions first, then one column for each step of links', () => {
    const { boxes, width, height } = layoutMap(GRAPH);
    const x = (id: string) => boxes.get(id)!.x;
    expect(x('DEC-0009')).toBeLessThan(x('DEC-0002'));
    expect(x('DEC-0002')).toBeLessThan(x('DEC-0001'));
    expect(x('DEC-0001')).toBe(x('DEC-0003'));
    expect(x('DEC-0004')).toBe(x('DEC-0002'));
    expect(width).toBeGreaterThan(x('DEC-0001'));
    expect(height).toBeGreaterThan(0);
  });

  it('lays out 200 boxes, linked in chains and loops, without one box over another', () => {
    const id = (i: number) => `DEC-${String(i).padStart(4, '0')}`;
    const many = Array.from({ length: 200 }, (_, i) => node(id(i), { open: i < 60 }));
    const graph: DecisionGraph = {
      ...GRAPH,
      nodes: many,
      links: many.slice(1).flatMap((n, i) => [
        { from: id(i % 7), to: n.id, type: 'shapes' as const, basis: 'quoted' as const },
        { from: n.id, to: id((i * 13) % 200), type: 'relates' as const, basis: 'quoted' as const },
      ]),
      order: many.filter((n) => n.open).map((n) => n.id),
    };
    expect(layoutMap(graph).boxes.size).toBe(200);
    expect(overlaps(graph)).toBe(false);
  });

  it('puts a settled decision left of the settled one its link leads to', () => {
    const { boxes } = layoutMap(shownGraph(WITH_PAST, true));
    expect(boxes.get('DEC-0007')!.x).toBeLessThan(boxes.get('DEC-0008')!.x);
    expect(boxes.get('DEC-0008')!.x).toBeLessThan(boxes.get('DEC-0002')!.x);
  });

  it('keeps the quoted statement of a link sent twice', () => {
    const inferred = GRAPH.links[1]!;
    const shown = shownGraph(
      { ...GRAPH, settled: { nodes: [], links: [{ ...inferred, basis: 'quoted' }] } },
      true,
    );
    expect(shown.links).toHaveLength(3);
    expect(shown.links[1]!.basis).toBe('quoted');
  });

  it('lays out the sample without one box over another', () => {
    const graph = sampleDecisionGraph as unknown as DecisionGraph;
    expect(graph.nodes.filter((n) => n.open)).toHaveLength(14);
    expect(graph.nodes.filter((n) => !n.open)).toHaveLength(10);
    expect(layoutMap(graph).boxes.size).toBe(24);
    expect(overlaps(graph)).toBe(false);
    expect(overlaps(shownGraph(graph, true))).toBe(false);
  });

  it('ends for a loop of links and draws lines in either direction', () => {
    const loop: DecisionGraph = {
      ...GRAPH,
      links: [
        { from: 'DEC-0001', to: 'DEC-0002', type: 'shapes', basis: 'quoted' },
        { from: 'DEC-0002', to: 'DEC-0001', type: 'shapes', basis: 'quoted' },
      ],
    };
    expect(overlaps(loop)).toBe(false);
    const a = { x: 0, y: 0, w: 10, h: 10 };
    const b = { x: 100, y: 20, w: 10, h: 10 };
    expect(linkPath(a, b)).toBe('M10,5 C55,5 55,25 100,25');
    expect(linkPath(b, a)).toBe('M100,25 C55,25 55,5 10,5');
    expect(linkPath(a, { ...a, y: 20 })).toBe('M0,5 C-24,5 -24,25 0,25');
  });
});
