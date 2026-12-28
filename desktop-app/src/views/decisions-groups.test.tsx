// The Decisions list in two groups: every open decision at once, the closed ones on demand
// (AISDLC-1703).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { moveRow, syncTabStops } from '../keys/panes.js';
import { shownGraph, type DecisionGraph } from './decision-map-layout.js';
import { DecisionsView } from './DecisionsView.js';
import { COALESCE_MS, PAGE_SIZE } from './use-view.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const P = 'alpha';
const CLOSED = ['answered', 'superseded', 'archived', 'withdrawn'];

type Row = ReturnType<typeof decision>;
const decision = (id: string, lifecycle: string) => ({
  metadata: { id },
  spec: { summary: `summary of ${id}`, options: [] },
  status: { lifecycle },
});
const many = (prefix: string, lifecycle: string, n: number) =>
  Array.from({ length: n }, (_, i) => decision(`${prefix}-${i}`, lifecycle));

/** A service that pages `rows`; `ignoresState` stands for one older than contract 1.11.0. */
function service(data: { rows: Row[] }, ignoresState = false) {
  return createStubApi({
    'decisions.list': (p) => {
      const matching = data.rows.filter(
        (d) =>
          ignoresState ||
          p.state === undefined ||
          CLOSED.includes(d.status.lifecycle) === (p.state === 'closed'),
      );
      const start = Number(p.cursor ?? 0);
      const end = start + Math.min(Number(p.limit), 100);
      return {
        items: matching.slice(start, end),
        total: matching.length,
        nextCursor: end < matching.length ? String(end) : null,
        skipped: 0,
      };
    },
    'decisions.researchStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.evidence': (p) => ({ status: 'no-ledger', decisionId: p.decisionId }),
    'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.show': (p) => ({
      found: true,
      decision: data.rows.find((d) => d.metadata.id === p.decisionId),
      options: [],
    }),
  });
}

async function mount(api: ReturnType<typeof service>['api'], focusId?: string) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () =>
    root!.render(<DecisionsView api={api} project={P} focusId={focusId ?? null} />),
  );
  return el;
}

const group = (el: Element, name: 'Open' | 'Closed') =>
  el.querySelector(`section[aria-label="${name} decisions"]`)!;
const rows = (el: Element, name: 'Open' | 'Closed') => [...group(el, name).querySelectorAll('li')];
const heading = (el: Element, name: 'Open' | 'Closed') =>
  group(el, name).querySelector('h3')!.textContent;
const button = (el: Element, label: string | RegExp) =>
  [...el.querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''),
  );
const click = async (el: Element, label: string | RegExp) => {
  await act(async () => button(el, label)!.click());
};
const changed = (s: ReturnType<typeof service>) =>
  act(async () => {
    s.emit(P, 'decisions');
    await new Promise((r) => setTimeout(r, COALESCE_MS + 50));
  });
const researched = (s: ReturnType<typeof service>) =>
  s.calls.filter((c) => c.name === 'decisions.researchStatus').map((c) => c.params.decisionId);

/** The reported case: withdrawn decisions ranked before the open ones. */
const reported = () => [...many('W', 'withdrawn', 46), ...many('O', 'open', 55)];

describe('the two groups of the Decisions list', () => {
  for (const ignores of [false, true]) {
    const name = ignores ? 'a service that ignores state' : 'a service that filters';

    it(`lists all 55 open decisions beside 46 withdrawn ones, with ${name}`, async () => {
      const s = service({ rows: reported() }, ignores);
      const el = await mount(s.api);
      expect(heading(el, 'Open')).toBe('Open 55');
      expect(rows(el, 'Open')).toHaveLength(55);
      expect(rows(el, 'Open').every((r) => r.getAttribute('data-lifecycle') === 'open')).toBe(true);
      expect(heading(el, 'Closed')).toContain('Closed 46');
      expect(rows(el, 'Closed')).toHaveLength(0);
      expect(button(el, 'Load more')).toBeUndefined();

      await click(el, /Closed/);
      expect(rows(el, 'Closed')).toHaveLength(PAGE_SIZE);
      await click(el, 'Load more');
      expect(rows(el, 'Closed')).toHaveLength(46);
      expect(document.activeElement?.textContent).toContain(`W-${PAGE_SIZE}`);
      expect(button(el, 'Load more')).toBeUndefined();
      expect(rows(el, 'Open')).toHaveLength(55);
      expect(researched(s).filter((id) => String(id).startsWith('W-'))).toEqual([]);
    });

    it(`states 0 open decisions, with ${name}`, async () => {
      const s = service({ rows: many('W', 'withdrawn', 3) }, ignores);
      const el = await mount(s.api);
      expect(heading(el, 'Open')).toBe('Open 0');
      expect(group(el, 'Open').textContent).toContain('None.');
      expect(heading(el, 'Closed')).toContain('Closed 3');
      expect(researched(s)).toEqual([]);
    });
  }

  it('lists more open decisions than one page of the service holds', async () => {
    const s = service({ rows: many('O', 'open', 130) });
    const el = await mount(s.api);
    expect(heading(el, 'Open')).toBe('Open 130');
    expect(rows(el, 'Open')).toHaveLength(130);
    expect(button(el, 'Load more')).toBeUndefined();
    expect(heading(el, 'Closed')).toBe('Closed 0');
    expect(button(el, /Closed/)).toBeUndefined();
  });

  it('counts no closed decision when a service that ignores state has none', async () => {
    const el = await mount(service({ rows: many('O', 'open', 2) }, true).api);
    expect(heading(el, 'Closed')).toBe('Closed 0');
    expect(heading(el, 'Open')).toBe('Open 2');
  });

  it('keeps the selection, the expanded state and the loaded pages over a change', async () => {
    const data = { rows: reported() };
    const s = service(data);
    const el = await mount(s.api);
    await click(el, /Closed/);
    await click(el, 'Load more');
    await click(el, /summary of O-1$/);
    data.rows = data.rows.map((d) => (d.metadata.id === 'O-1' ? decision('O-1', 'answered') : d));
    await changed(s);
    expect(heading(el, 'Open')).toBe('Open 54');
    expect(heading(el, 'Closed')).toContain('Closed 47');
    expect(rows(el, 'Closed')).toHaveLength(47);
    const moved = group(el, 'Closed').querySelector('[aria-current="true"]');
    expect(moved?.textContent).toContain('O-1');
    expect(button(el, /Closed/)!.getAttribute('aria-expanded')).toBe('true');

    await click(el, /Closed/);
    expect(rows(el, 'Closed')).toHaveLength(0);
    await click(el, /Closed/);
    expect(rows(el, 'Closed')).toHaveLength(47);
  });

  it('shows the detail of a closed decision opened by link', async () => {
    const el = await mount(service({ rows: reported() }).api, 'W-40');
    expect(el.querySelector('[data-pane="detail"] h2')?.textContent).toBe('summary of W-40');
  });

  it('states a failed first page of the closed group', async () => {
    const s = createStubApi({
      'decisions.list': (p) => {
        if (p.state === 'closed' && p.limit !== 1) throw new Error('boom');
        return p.state === 'open'
          ? { items: [], total: 0, nextCursor: null, skipped: 0 }
          : { items: [decision('W-1', 'withdrawn')], total: 1, nextCursor: null, skipped: 0 };
      },
    });
    const el = await mount(s.api);
    await click(el, /Closed/);
    expect(group(el, 'Closed').textContent).toContain('Could not load closed decisions: boom');
  });
});

// AISDLC-1829: decisions an automatic alarm opened stand in a group of their own.
const ALARMS = ['KPI-1', 'LATE-1', 'ROTATE-1', 'HOOK-1'];
const DESIGN = ['DEC-1', 'DEC-2'];

/** A graph as the service sends it; without `marked`, as one older than contract 1.18.0 does. */
const graphOf = (marked: boolean): DecisionGraph => ({
  nodes: [...ALARMS, ...DESIGN].map((id) => ({
    id,
    summary: `summary of ${id}`,
    open: true,
    needsPerson: false,
    hasBlock: id === 'DEC-1',
    settles: 0,
    affects: 0,
    options: [],
    ...(marked && ALARMS.includes(id) ? { alarm: true } : {}),
  })),
  links: [],
  order: [...ALARMS, ...DESIGN],
  withoutBlock: 5,
  missingLinks: 0,
});

async function mountAlarms(graph: DecisionGraph | null, ids = [...ALARMS, ...DESIGN]) {
  const rowsOf = ids.map((id) => decision(id, 'open'));
  const s = createStubApi({
    ...(graph ? { 'decisions.graph': () => graph } : {}),
    'decisions.list': (p) => {
      const items = p.state === 'open' ? rowsOf : [];
      return { items, total: items.length, nextCursor: null, skipped: 0 };
    },
    'decisions.researchStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.evidence': (p) => ({ status: 'no-ledger', decisionId: p.decisionId }),
    'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.show': (p) => ({
      found: true,
      decision: rowsOf.find((d) => d.metadata.id === p.decisionId),
      options: [],
    }),
  });
  const el = document.createElement('div');
  el.setAttribute('data-pane', 'list');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<DecisionsView api={s.api} project={P} />));
  return { el, s };
}

const alarmGroup = (el: Element) => el.querySelector('section[aria-label="Alarms"]');
const alarmRows = (el: Element) => [...(alarmGroup(el)?.querySelectorAll('li') ?? [])];
const idsIn = (items: Element[]) =>
  items.map((r) => r.querySelector('button')!.getAttribute('aria-label')!.split(' ')[0]);

describe('the Alarms group of the Decisions list', () => {
  it('holds the open alarms, which "Open" does not, each with its own count', async () => {
    const { el, s } = await mountAlarms(graphOf(true));
    expect(heading(el, 'Open')).toBe('Open 2');
    expect(idsIn(rows(el, 'Open'))).toEqual(DESIGN);
    expect(alarmGroup(el)!.querySelector('h3')!.textContent).toContain('Alarms 4');
    expect(alarmGroup(el)!.textContent).toContain(
      'Opened automatically and handled by the dispatch session.',
    );
    expect(button(el, /Alarms/)!.getAttribute('aria-expanded')).toBe('false');
    expect(alarmRows(el)).toHaveLength(0);
    expect(researched(s)).toEqual(DESIGN);
    // Below "Open" and above "Closed".
    expect(
      [...el.querySelectorAll('section[aria-label="Decision list"] > section')].map((x) =>
        x.getAttribute('aria-label'),
      ),
    ).toEqual(['Open decisions', 'Alarms', 'Closed decisions']);
    await click(el, /Alarms/);
    expect(idsIn(alarmRows(el))).toEqual(ALARMS);
  });

  it('gives an alarm row no research badge and no line about links', async () => {
    const { el, s } = await mountAlarms(graphOf(true));
    await click(el, /Alarms/);
    for (const r of alarmRows(el)) {
      expect(r.textContent).toContain('open');
      expect(r.textContent).not.toMatch(/research|links/i);
      expect(r.querySelector('button')!.getAttribute('aria-describedby')).toBeNull();
    }
    expect(rows(el, 'Open')[1]!.textContent).toContain('no research');
    expect(rows(el, 'Open')[1]!.textContent).toContain('No links recorded yet');
    expect(researched(s)).toEqual(DESIGN);
  });

  it('opens an alarm with the keyboard and shows its detail', async () => {
    const { el } = await mountAlarms(graphOf(true));
    const focused = () => document.activeElement as HTMLButtonElement;
    syncTabStops();
    rows(el, 'Open')[1]!.querySelector('button')!.focus();
    moveRow('next');
    expect(focused()).toBe(button(el, /Alarms/));
    // Enter on a focused native button clicks it.
    expect(focused().tagName).toBe('BUTTON');
    await act(async () => focused().click());
    moveRow('next');
    expect(focused().textContent).toContain('KPI-1');
    await act(async () => focused().click());
    expect(el.querySelector('[data-pane="detail"] h2')?.textContent).toBe('summary of KPI-1');
    expect(focused().getAttribute('aria-current')).toBe('true');
  });

  it('is absent when there is no alarm', async () => {
    const { el } = await mountAlarms(graphOf(true), DESIGN);
    expect(alarmGroup(el)).toBeNull();
    expect(heading(el, 'Open')).toBe('Open 2');
  });

  it.each([
    ['the graph cannot be read', null],
    ['the service sends no alarm mark', graphOf(false)],
  ])('keeps every open record in "Open" when %s', async (_, graph) => {
    const { el } = await mountAlarms(graph);
    expect(alarmGroup(el)).toBeNull();
    expect(heading(el, 'Open')).toBe('Open 6');
    expect(rows(el, 'Open')).toHaveLength(6);
  });

  it('draws no alarm on the map', () => {
    expect(shownGraph(graphOf(true), true).nodes.map((n) => n.id)).toEqual(DESIGN);
  });
});
