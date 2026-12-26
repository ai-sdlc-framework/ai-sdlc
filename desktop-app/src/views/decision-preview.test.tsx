/** AISDLC-1745: option previews, trying, drill-down, and nothing removed from the detail. */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { DecisionsView } from './DecisionsView.js';
import { affectedBy, INFERRED, NO_STRUCTURE } from './DecisionStructure.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

let root: Root | null = null;
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T12:00:00Z') }));
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const STRUCTURE = {
  situation: 'You start five agents by hand.',
  links: [
    { to: 'DEC-0002', type: 'settles', basis: 'quoted', quote: 'no gate, nothing to bypass' },
    {
      to: 'DEC-0003',
      type: 'shapes',
      basis: 'inferred',
      quote: 'at most one',
      note: 'The draft does not name it.',
    },
    { to: 'DEC-0009', type: 'rests-on', basis: 'quoted', quote: 'as before' },
    { to: 'DEC-0003', type: 'relates', basis: 'quoted', quote: 'same area' },
  ],
  options: [
    {
      id: 'opt-a',
      builds: { text: 'Nothing is built.', quote: 'It costs no code.' },
      undo: { level: 'easy', text: 'It can be reopened.', quote: 'can be reopened' },
      effects: [
        {
          kind: 'moot',
          target: 'DEC-0002',
          text: 'Nothing to get past.',
          basis: 'quoted',
          quote: 'nothing to bypass',
        },
        {
          kind: 'changes',
          target: 'DEC-0003',
          text: 'Counting matters less.',
          basis: 'inferred',
          quote: 'at most one',
        },
      ],
    },
    { id: 'opt-b', undo: { level: 'person', text: 'It spends money.' } },
  ],
};

const DRAFT = [
  'The `intro` of the draft.',
  '',
  '1. **Requirement.** It stands.',
  '2. **Options.** Two of them.',
].join('\n');

const CLAIMS = [
  {
    id: 'f1',
    kind: 'fact',
    claim: 'The limit was hit',
    source: { file: 'log.md', line: 3, quote: 'rate limit' },
    result: 'passed',
  },
  {
    id: 'a1',
    kind: 'assumption',
    claim: 'Limits are rare',
    source: null,
    result: 'failed',
    failure: 'restsOn is not passing',
    falsifiedBy: 'many limits in a week',
  },
];

type Kind = { lifecycle: 'open' | 'answered'; structure: boolean };
const KINDS: Record<string, Kind> = {
  'DEC-0001': { lifecycle: 'open', structure: true },
  'DEC-0002': { lifecycle: 'open', structure: false },
  'DEC-0003': { lifecycle: 'open', structure: false },
  'DEC-0009': { lifecycle: 'answered', structure: false },
};

const item = (id: string) => ({
  metadata: { id, created: '2026-12-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z' },
  spec: { summary: `summary of ${id}`, options: [] },
  status: { lifecycle: KINDS[id]!.lifecycle },
});

const record = (id: string) => ({
  metadata: { ...item(id).metadata, source: 'operator-request' },
  spec: { summary: `summary of ${id}`, body: `the body of ${id}`, options: [] },
  status: {
    lifecycle: KINDS[id]!.lifecycle,
    escalationTier: 'operator',
    ...(KINDS[id]!.lifecycle === 'answered'
      ? {
          answeredOptionId: 'opt-b',
          answeredBy: 'operator:kit',
          answeredAt: '2026-12-20T09:00:00Z',
        }
      : {}),
    evaluation: {
      stageC: {
        recommendation: { optionId: 'opt-a', rationale: 'Because it is cheap.' },
        counterArguments: ['It may not hold.'],
      },
    },
  },
});

function stub() {
  const list = (state: unknown) => {
    const items = Object.keys(KINDS)
      .map(item)
      .filter((d) => (d.status.lifecycle === 'open') === (state === 'open'));
    return { items, total: items.length, nextCursor: null, skipped: 0 };
  };
  return createStubApi({
    meta: () => ({ operator: 'operator:t' }),
    'decisions.list': (p) => list(p.state),
    // The map is on, with its boxes beside the pane the facts are read from (AISDLC-1746).
    'decisions.graph': () => ({
      nodes: ['DEC-0001', 'DEC-0002', 'DEC-0003'].map((id) => ({
        id,
        summary: `summary of ${id}`,
        open: true,
        needsPerson: false,
        hasBlock: KINDS[id]!.structure,
        settles: 0,
        affects: 0,
        options: [],
      })),
      links: [{ from: 'DEC-0001', to: 'DEC-0002', type: 'settles', basis: 'quoted' }],
      order: ['DEC-0001', 'DEC-0002', 'DEC-0003'],
      withoutBlock: 2,
      missingLinks: 0,
    }),
    'decisions.show': (p) => ({
      found: true,
      decision: record(String(p.decisionId)),
      options: [
        { id: 'opt-a', description: 'build no gate' },
        { id: 'opt-b', description: 'build the gate' },
      ],
      recommendedOptionId: 'opt-a',
    }),
    'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.researchStatus': (p) => ({ state: 'ledger', decisionId: p.decisionId, ok: true }),
    'decisions.evidence': (p) => ({
      status: 'ledger',
      decisionId: p.decisionId,
      ok: true,
      researchedBy: 'Explore',
      researchedAt: '2026-12-24T12:00:00Z',
      claims: CLAIMS,
      failures: [],
      draft: DRAFT,
      ...(KINDS[String(p.decisionId)]!.structure ? { structure: STRUCTURE } : {}),
    }),
  });
}

async function mount(ui: ReactElement) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}

const pane = (el: Element) => el.querySelector<HTMLElement>('[aria-label="Decision detail"]')!;
const byName = (el: Element, name: string | RegExp) =>
  [...el.querySelectorAll('button')].find((b) => {
    const n = b.getAttribute('aria-label') ?? b.textContent ?? '';
    return typeof name === 'string' ? n === name : name.test(n);
  })!;
const click = (b: HTMLElement) => act(async () => b.click());
const row = (el: Element, id: string) =>
  el.querySelector<HTMLElement>(`button[data-nav][aria-label^="${id} "]`)!;

async function view(id: string, api = stub()) {
  const el = await mount(<DecisionsView api={api.api} project="p" focusId={id} />);
  await vi.waitFor(() => expect(pane(el).textContent).toContain(`the body of ${id}`));
  await vi.waitFor(() => expect(pane(el).textContent).toContain('claims checked'));
  return { el, api };
}

describe('option preview', () => {
  it('shows what gets built, the undo cost and each effect, and "not recorded" for the rest', async () => {
    const { el } = await view('DEC-0001');
    expect(pane(el).textContent).not.toContain('Gets built');
    await click(byName(el, 'Show what opt-a does'));
    const a = el.querySelector('[aria-label="What opt-a does"]')!;
    const fact = (scope: Element, k: string) =>
      scope.querySelector(`[data-fact="${k}"]`)!.textContent;
    expect(fact(a, 'builds')).toContain('Nothing is built.');
    expect(fact(a, 'builds')).toContain('It costs no code.');
    expect(fact(a, 'undo')).toContain('Easy. It can be reopened.');
    expect(fact(a, 'moot')).toContain('DEC-0002 summary of DEC-0002 Nothing to get past.');
    expect(fact(a, 'moot')).not.toContain(INFERRED);
    expect(fact(a, 'changes')).toContain(INFERRED);
    expect(fact(a, 'opens')).toContain('not recorded');

    await click(byName(el, 'Show what opt-b does'));
    const b = el.querySelector('[aria-label="What opt-b does"]')!;
    expect(fact(b, 'builds')).toContain('not recorded');
    expect(fact(b, 'undo')).toContain('Only you can choose this.');
    expect(fact(b, 'moot')).toContain('not recorded');

    const toggle = byName(el, 'Hide what opt-a does');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await click(toggle);
    expect(el.querySelector('[aria-label="What opt-a does"]')).toBeNull();
  });

  it('shows the situation above the draft and the links in their groups', async () => {
    const { el } = await view('DEC-0001');
    const text = pane(el).textContent!;
    expect(text.indexOf('You start five agents')).toBeGreaterThan(-1);
    expect(text.indexOf('You start five agents')).toBeLessThan(text.indexOf('What this is about'));
    for (const [label, id] of [
      ['Settles', 'DEC-0002'],
      ['Shapes', 'DEC-0003'],
      ['Relates', 'DEC-0003'],
      ['Rests on', 'DEC-0009'],
    ])
      expect(el.querySelector(`[aria-label="${label} links of DEC-0001"]`)!.textContent).toContain(
        id,
      );
    const shapes = el.querySelector('[aria-label="Shapes links of DEC-0001"]')!.textContent;
    expect(shapes).toContain(INFERRED);
    expect(shapes).toContain('The draft does not name it.');
  });

  it('says in one line when the ledger has no block, and offers nothing to open or try', async () => {
    const { el } = await view('DEC-0002');
    expect(pane(el).textContent).toContain(NO_STRUCTURE);
    expect(byName(el, /what opt-a does/)).toBeUndefined();
    expect(byName(el, 'Try opt-a')).toBeUndefined();
    expect(byName(el, 'Accept opt-a')).toBeDefined();
  });
});

describe('trying an option', () => {
  it('marks the decisions it touches, writes nothing, and clears', async () => {
    const { el, api } = await view('DEC-0001');
    const before = api.calls.length;
    await click(byName(el, 'Try opt-a'));
    expect(byName(el, 'Try opt-a').getAttribute('aria-pressed')).toBe('true');
    expect(row(el, 'DEC-0002').getAttribute('aria-label')).toContain('would fall away');
    expect(row(el, 'DEC-0002').textContent).toContain('would fall away');
    expect(row(el, 'DEC-0003').textContent).toContain('would change');
    expect(row(el, 'DEC-0001').textContent).toContain('trying opt-a');
    expect(el.textContent).toContain('1 would fall away, 1 would change. Nothing is recorded.');
    expect(api.calls.slice(before)).toEqual([]);

    await click(byName(el, 'Try opt-a'));
    expect(row(el, 'DEC-0002').textContent).not.toContain('would fall away');
    await click(byName(el, 'Try opt-a'));
    await click(byName(el, 'Clear my tries'));
    expect(row(el, 'DEC-0002').textContent).not.toContain('would fall away');
    expect(byName(el, 'Try opt-a').getAttribute('aria-pressed')).toBe('false');
    expect(api.calls.slice(before)).toEqual([]);
  });

  it('counts a decision that falls away only once and ignores the tried decision itself', () => {
    const e = (kind: 'moot' | 'changes', target: string) => ({
      kind,
      target,
      basis: 'quoted' as const,
    });
    const { moot, changes } = affectedBy({
      A: { optionId: 'x', effects: [e('changes', 'B'), e('changes', 'A')] },
      C: { optionId: 'y', effects: [e('moot', 'B')] },
    });
    expect([...moot]).toEqual(['B']);
    expect([...changes]).toEqual([]);
  });
});

describe('drill-down', () => {
  it('opens a linked decision in the pane and returns along the trail', async () => {
    const { el } = await view('DEC-0001');
    const settles = () => el.querySelector('[aria-label="Settles links of DEC-0001"] button')!;
    expect(byName(el, /^Back to/)).toBeUndefined();
    await click(settles() as HTMLElement);
    await vi.waitFor(() => expect(pane(el).textContent).toContain('the body of DEC-0002'));
    expect(document.activeElement).toBe(pane(el));
    await click(byName(el, 'Back to DEC-0001'));
    await vi.waitFor(() => expect(pane(el).textContent).toContain('the body of DEC-0001'));
    expect(byName(el, /^Back to/)).toBeUndefined();
  });

  it('shows the answer of a closed decision, who answered and when', async () => {
    const { el } = await view('DEC-0001');
    await click(
      el.querySelector('[aria-label="Rests on links of DEC-0001"] button') as HTMLElement,
    );
    await vi.waitFor(() =>
      expect(pane(el).textContent).toContain(
        'Answered opt-b by operator:kit at 2026-12-20T09:00:00Z.',
      ),
    );
    const options = el.querySelector('[aria-label="What DEC-0009 offered"]')!.textContent;
    expect(options).toContain('opt-bChosenbuild the gate');
    expect(byName(el, /^(Accept|Choose)/)).toBeUndefined();
  });

  it('starts a new trail when a row of the list is chosen', async () => {
    const { el } = await view('DEC-0001');
    await click(el.querySelector('[aria-label="Settles links of DEC-0001"] button') as HTMLElement);
    await click(row(el, 'DEC-0003'));
    await vi.waitFor(() => expect(pane(el).textContent).toContain('the body of DEC-0003'));
    expect(byName(el, /^Back to/)).toBeUndefined();
  });
});

/**
 * In the manner of the mockup's `parity.js`: every fact the screen showed before this change is
 * still in the text of the detail pane.
 */
describe('parity: nothing is removed from the detail', () => {
  const norm = (s: string) => s.replace(/[`*\s]+/g, '');
  const common = (id: string) => [
    id,
    `summary of ${id}`,
    `the body of ${id}`,
    'Routed to operator',
    'Opened 2026-12-01T00:00:00Z',
    'From operator request',
    'What this is about',
    'The intro of the draft.',
    'Requirement',
    'It stands.',
    'Options',
    'Two of them.',
    'Ledger passed: 2 of 2 claims checked against their sources.',
    'Researched by Explore',
    'Recommendation',
    'Why',
    'Because it is cheap.',
    'Against it',
    'It may not hold.',
    'Weakest assumption',
    'Limits are rare',
    'Would be wrong if: many limits in a week',
    'Claims (2)',
    'f1',
    'The limit was hit',
    'log.md:3',
    'rate limit',
    'a1',
    'restsOn is not passing',
    'passed',
    'failed',
  ];
  const answerForm = [
    'opt-a',
    'build no gate',
    'opt-b',
    'build the gate',
    '★ Recommended',
    'Accept',
    'Choose',
    'Add a note (optional)',
    'something else',
    'Send',
  ];
  const cases: [string, string, string[]][] = [
    ['an open decision', 'DEC-0001', [...common('DEC-0001'), 'open', ...answerForm]],
    ['one without the block', 'DEC-0002', [...common('DEC-0002'), 'open', ...answerForm]],
    [
      'a closed one',
      'DEC-0009',
      [
        ...common('DEC-0009'),
        'answered',
        'Closed 5d ago. The record and its reason stay in the catalog.',
        'Answered opt-b',
        '2026-12-20T09:00:00Z',
      ],
    ],
  ];

  it.each(cases)('keeps every fact of %s', async (_name, id, facts) => {
    const { el } = await view(id);
    const text = norm(pane(el).textContent ?? '');
    expect(facts.filter((f) => !text.includes(norm(f)))).toEqual([]);
  });
});
