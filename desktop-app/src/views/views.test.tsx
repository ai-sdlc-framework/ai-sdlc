import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ControlCallError, ERROR_REASONS } from '@ai-sdlc/control-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { DecisionsView } from './DecisionsView.js';
import { GRAPH_MAX_NODES, KnowledgeView } from './KnowledgeView.js';
import { IssuesView } from './IssuesView.js';
import { MemoriesView } from './MemoriesView.js';
import { yieldsToScrollRegion } from '../keys/bindings.js';
import { moveRow, navItems } from '../keys/panes.js';
import { PLAN_LIMIT, RfcsView, stageWord, taskChip } from './RfcsView.js';
import { NavContext } from '../nav.js';
import { ProjectView } from './index.js';
import { COALESCE_MS, PAGE_SIZE } from './use-view.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

async function mount(ui: ReactElement) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}
/** Emits a change event and waits out the coalescing window. */
async function emitted(
  s: { emit: (project: string, source: 'board' | 'decisions' | 'orchestrator') => void },
  project: string,
  source: 'board' | 'decisions' | 'orchestrator',
) {
  await act(async () => {
    s.emit(project, source);
    await new Promise((r) => setTimeout(r, COALESCE_MS + 50));
  });
}
const flush = () => act(async () => undefined);
const text = (el: HTMLElement) => el.textContent ?? '';
async function click(el: HTMLElement, label: string | RegExp) {
  const b = [...el.querySelectorAll('button')].find((x) =>
    typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? ''),
  );
  if (!b) throw new Error(`no button ${String(label)}`);
  await act(async () => b.click());
}

const P = 'alpha';

// ── Decisions ────────────────────────────────────────────────────────────────

const decision = (id: string, lifecycle: string, summary = `summary of ${id}`) => ({
  metadata: { id },
  spec: { summary, options: [] },
  status: { lifecycle },
});

describe('DecisionsView', () => {
  const shown = {
    found: true,
    decision: {
      ...decision('DEC-2', 'open'),
      spec: { summary: 's', body: 'the body', options: [], escalation: { route: 'design' } },
      status: { lifecycle: 'open', escalationTier: 'operator' },
    },
    options: [
      { id: 'opt-a', description: 'first way' },
      { id: 'opt-b', description: 'second way' },
    ],
    recommendedOptionId: 'opt-b',
    ledgerPath: '/x/DEC-2.json',
  };
  const evidence = {
    status: 'ledger',
    decisionId: 'DEC-2',
    ok: false,
    researchedBy: 'Explore',
    claims: [
      {
        id: 'f1',
        kind: 'fact',
        claim: 'the sky is up',
        source: { file: 'sky.md', line: 1, quote: 'up' },
        result: 'passed',
      },
      {
        id: 'f2',
        kind: 'fact',
        claim: 'grass',
        source: 'a note',
        result: 'failed',
        failure: 'no quote',
      },
      { id: 'f3', kind: 'assumption', claim: 'bare', source: null, result: 'passed' },
    ],
    failures: [{ entry: 'f2', reason: 'no quote' }],
  };

  const apiWith = (ev: unknown, extra: Record<string, unknown> = {}) =>
    createStubApi({
      'decisions.list': () => ({
        items: [decision('DEC-1', 'answered'), decision('DEC-2', 'open')],
        total: 2,
        nextCursor: null,
        skipped: 0,
      }),
      'decisions.show': () => shown,
      'decisions.evidence': () => ev,
      'decisions.proposalStatus': (p: { decisionId: string }) => ({
        state: 'none',
        decisionId: p.decisionId,
      }),
      'decisions.researchStatus': () => {
        const e = ev as { status: string; ok?: boolean };
        return e.status === 'no-ledger'
          ? { state: 'none', decisionId: 'DEC-2' }
          : { state: 'ledger', decisionId: 'DEC-2', ok: e.ok === true };
      },
      ...extra,
    } as never);

  it('splits the list from the detail: open group first, row state, no Show or Hide control', async () => {
    const s = apiWith(evidence);
    const el = await mount(<DecisionsView api={s.api} project={P} />);
    await click(el, /Closed/);
    const ids = [...el.querySelectorAll('li[data-lifecycle]')].map((l) =>
      l.getAttribute('data-lifecycle'),
    );
    expect(ids).toEqual(['open', 'answered']);
    expect(text(el)).toContain('Open 1');
    expect(text(el)).toContain('Closed 1');
    expect(text(el)).toContain('Select a decision. j k move, Enter opens.');
    expect(
      [...el.querySelectorAll('button')].some((b) => /Show|Hide/.test(b.textContent ?? '')),
    ).toBe(false);
    const row = el.querySelector('li[data-lifecycle="open"]') as HTMLElement;
    await vi.waitFor(() => expect(text(row)).toContain('ledger failed'));
    expect(text(row)).toContain('DEC-2');
    expect(text(row)).toContain('summary of DEC-2');
    // The answered row has no research state.
    expect(text(el.querySelector('li[data-lifecycle="answered"]') as HTMLElement)).not.toContain(
      'researched',
    );
    await click(el, /DEC-2/);
    await vi.waitFor(() => expect(text(el)).not.toContain('Select a decision'));
    expect(el.querySelector('[data-pane="detail"] h2')?.textContent).toBe('s');
    expect(text(el)).toContain('first way');
    // The ledger failed, so no option is promoted (see the answer form tests).
    expect(text(el)).not.toContain('★ Recommended');
    expect(text(el.querySelector('[data-testid="tier-DEC-2"]') as HTMLElement)).toContain(
      'operator',
    );
    expect(el.querySelector('[data-testid="command"]')).toBeNull();
  });

  it('shows the banner of a failed ledger, its research block and an open claims table', async () => {
    const s = apiWith(
      {
        ...evidence,
        claims: [
          ...evidence.claims,
          {
            id: 'a1',
            kind: 'assumption',
            claim: 'load stays small',
            source: null,
            result: 'passed',
            falsifiedBy: 'a corpus over 100K',
            restsOn: ['f1'],
          },
        ],
      },
      {
        'decisions.show': () => ({
          ...shown,
          decision: {
            ...shown.decision,
            status: {
              lifecycle: 'open',
              evaluation: {
                stageC: {
                  recommendation: { optionId: 'opt-b', rationale: 'cheaper' },
                  counterArguments: ['costs more later', 'harder to undo'],
                },
              },
            },
          },
        }),
      },
    );
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() =>
      expect(text(el)).toContain(
        'The ledger failed: 1 of 4 claims did not hold, so the recommendation is not trusted.',
      ),
    );
    const block = text(el.querySelector('[aria-label="Research of DEC-2"]') as HTMLElement);
    expect(block).toContain('Recommendationopt-b');
    expect(block).toContain('Whycheaper');
    expect(block).toContain('Against itcosts more later harder to undo');
    expect(block).toContain(
      'Weakest assumptionbareload stays smallWould be wrong if: a corpus over 100K',
    );
    const claims = el.querySelector('details') as HTMLDetailsElement;
    expect(claims.open).toBe(true);
    expect(text(claims)).toContain('Claims (4)');
    expect(text(claims)).toContain('sky.md:1');
    expect(text(claims)).toContain('"up"');
    expect(text(claims)).toContain('no quote');
  });

  it('shows the banner of a passed ledger with a collapsed claims table, and omits absent rows', async () => {
    const s = apiWith(
      { ...evidence, ok: true, researchedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() },
      { 'decisions.show': () => ({ ...shown, recommendedOptionId: undefined }) },
    );
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() =>
      expect(text(el)).toContain(
        'Ledger passed: 3 of 3 claims checked against their sources. Researched by Explore, 2h ago.',
      ),
    );
    const block = text(el.querySelector('[aria-label="Research of DEC-2"]') as HTMLElement);
    expect(block).not.toContain('Recommendation');
    expect(block).not.toContain('Why');
    expect(block).not.toContain('Against it');
    expect(block).toContain('Weakest assumption');
    expect((el.querySelector('details') as HTMLDetailsElement).open).toBe(false);
  });

  it.each<[string, { spec?: object; status?: object }]>([
    ['the record from research', { status: { counterArgument: 'it locks us in' } }],
    ['the opening record', { spec: { counterArgument: 'it locks us in' } }],
  ])('shows the counter-argument of %s under Why, over the Stage C list', async (_n, at) => {
    const s = apiWith(evidence, {
      'decisions.show': () => ({
        ...shown,
        decision: {
          ...shown.decision,
          spec: { ...shown.decision.spec, ...at.spec },
          status: {
            lifecycle: 'open',
            recommendationReason: 'cheaper',
            ...at.status,
            evaluation: { stageC: { counterArguments: ['from stage c'] } },
          },
        },
      }),
    });
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() =>
      expect(text(el.querySelector('[aria-label="Research of DEC-2"]') as HTMLElement)).toContain(
        'WhycheaperAgainst itit locks us in',
      ),
    );
    expect(text(el)).not.toContain('from stage c');
  });

  it('states a missing ledger', async () => {
    const s = apiWith({ status: 'no-ledger', decisionId: 'DEC-2' });
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() => expect(text(el)).toContain('No research yet.'));
    expect(el.querySelector('details')).toBeNull();
    expect(text(el.querySelector('li[data-lifecycle="open"]') as HTMLElement)).toContain(
      'no research',
    );
  });

  it('shows the stored draft as "What this is about", its steps as labelled rows', async () => {
    const draft = [
      'DEC-2: keep the limit?',
      '',
      '1. Requirement. The operator set it.',
      '2. Problem. Two ways.',
      '**Options.**',
      '- a: keep',
      '- b: drop',
      '**Recommendation: a.** It is cheaper.',
      '5. Counter-argument: the strongest case against it.',
    ].join('\n');
    const s = apiWith({ ...evidence, ok: true, draft });
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() => expect(text(el)).toContain('What this is about'));
    expect(text(el)).toContain('DEC-2: keep the limit?');
    const rows = el.querySelector('[aria-label="What DEC-2 is about"]') as HTMLElement;
    expect([...rows.querySelectorAll('dt')].map((d) => d.textContent)).toEqual([
      'Requirement',
      'Problem',
      'Options',
      'Recommendation',
      'Counter-argument',
    ]);
    expect([...rows.querySelectorAll('li')].map((l) => l.textContent)).toEqual([
      'a: keep',
      'b: drop',
    ]);
    expect(text(rows)).toContain('a. It is cheaper.');
    expect(text(rows)).not.toContain('**');
    expect(text(el)).not.toContain('No research question stored');
  });

  it('renders a draft without steps as text, and asks for research when none is stored', async () => {
    const plain = apiWith({ ...evidence, ok: true, draft: 'Only a paragraph.' });
    const el = await mount(<DecisionsView api={plain.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() => expect(text(el)).toContain('Only a paragraph.'));
    expect(el.querySelector('[aria-label="What DEC-2 is about"]')).toBeNull();
    act(() => root?.unmount());
    const none = apiWith({ status: 'no-ledger', decisionId: 'DEC-2', draft: null });
    const el2 = await mount(<DecisionsView api={none.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() =>
      expect(text(el2)).toContain('No research question stored; request research to get one.'),
    );
    expect(text(el2)).toContain('the body');
    expect(text(el2)).not.toContain('What this is about');
  });

  it('states a malformed ledger, a researched row, and a not-found decision', async () => {
    const mal = apiWith({ status: 'malformed', decisionId: 'DEC-2', message: 'not valid JSON' });
    const el = await mount(<DecisionsView api={mal.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() =>
      expect(text(el)).toContain('The evidence ledger of DEC-2 is malformed: not valid JSON'),
    );
    act(() => root?.unmount());
    const ok = apiWith({ ...evidence, ok: true });
    const el2 = await mount(<DecisionsView api={ok.api} project={P} />);
    await vi.waitFor(() => expect(text(el2)).toContain('researched'));
    act(() => root?.unmount());
    const gone = apiWith(evidence, {
      'decisions.show': () => ({ found: false, decisionId: 'DEC-2' }),
    });
    const el3 = await mount(<DecisionsView api={gone.api} project={P} focusId="DEC-2" />);
    await vi.waitFor(() => expect(text(el3)).toContain('was not found'));
  });

  it('refreshes on a decisions event of its project only', async () => {
    let n = 1;
    const s = createStubApi({
      'decisions.list': () => ({
        items: Array.from({ length: n }, (_, i) => decision(`DEC-${i}`, 'open')),
        total: n,
        nextCursor: null,
        skipped: 0,
      }),
    });
    const el = await mount(<DecisionsView api={s.api} project={P} />);
    n = 2;
    await emitted(s, P, 'board');
    await emitted(s, 'other', 'decisions');
    expect(el.querySelectorAll('li[data-lifecycle]').length).toBe(1);
    await emitted(s, P, 'decisions');
    expect(el.querySelectorAll('li[data-lifecycle]').length).toBe(2);
  });

  it('states an empty list and a failed call', async () => {
    const empty = createStubApi({
      'decisions.list': () => ({ items: [], total: 0, nextCursor: null, skipped: 0 }),
    });
    const el = await mount(<DecisionsView api={empty.api} project={P} />);
    expect(text(el)).toContain('There are no decisions.');
    const failing = createStubApi({
      'decisions.list': () => {
        throw new Error('boom');
      },
    });
    const el2 = await mount(<DecisionsView api={failing.api} project={P} />);
    expect(el2.querySelector('[role="status"]')?.textContent).toContain('boom');
  });
});

// ── RFCs ─────────────────────────────────────────────────────────────────────

describe('RfcsView plan detail', () => {
  const list = () => ({
    items: [{ id: 'RFC-1', title: 'T1', lifecycle: 'draft', openQuestions: 1 }],
    total: 1,
    offset: 0,
    limit: PAGE_SIZE,
    nextOffset: null,
  });
  const detail = (tasks = true) => ({
    ok: true,
    id: 'RFC-1',
    title: 'T1',
    lifecycle: 'draft',
    summary: 'The summary.',
    questions: tasks ? [{ id: 'OQ-1', title: 'Why?', open: true }] : [],
    questionTotal: 1,
    tasks: tasks ? [{ id: 'AISDLC-9', title: 'Do it', status: 'Done', landed: true }] : [],
    taskTotal: 1,
    landedCount: 1,
  });
  const show = () => ({
    ok: true,
    id: 'RFC-1',
    title: 'T1',
    lifecycle: 'draft',
    text: 'body',
    offset: 0,
    bytes: 4,
    totalBytes: 4,
    nextOffset: null,
  });

  it('renders stage, landed count, summary, questions and tasks, and opens a task', async () => {
    const s = createStubApi({
      'rfcs.list': list,
      'rfcs.detail': () => detail(),
      'rfcs.show': show,
    });
    const seen: unknown[] = [];
    const el = await mount(
      <NavContext.Provider value={(to, from) => seen.push([to, from])}>
        <RfcsView api={s.api} project={P} />
      </NavContext.Provider>,
    );
    expect(text(el)).toContain('Select a plan to see its summary, open questions and tasks.');
    expect(text(el)).toContain('Plans 1');
    expect(text(el)).toContain('RFC-1T11 open question');
    await click(el, /RFC-1/);
    expect(el.querySelector('h2:not(:first-child), aside h2')?.textContent).toBe('T1');
    expect(text(el)).toContain('draft  1 of 1 tasks landed');
    expect(text(el)).toContain('The summary.');
    expect(text(el)).toContain('OQ-1 Why? open');
    expect(text(el)).toContain('AISDLC-9 Do it landed');
    expect(el.querySelector('[title="Open AISDLC-9 in Tasks"]')).not.toBeNull();
    expect(el.querySelector('details')!.hasAttribute('open')).toBe(false);
    expect(text(el)).not.toContain('Read RFC-1');
    await click(el, /AISDLC-9 Do it/);
    expect(seen).toEqual([
      [
        { entry: 'Tasks', focusId: 'AISDLC-9' },
        { focusId: 'RFC-1', label: 'RFC-1 T1' },
      ],
    ]);
  });

  it('lists only open questions, with the open badge', async () => {
    const d = detail();
    d.questions = [
      { id: 'OQ-1', title: 'Why?', open: true },
      { id: 'OQ-2', title: 'Settled?', open: false },
    ];
    const s = createStubApi({ 'rfcs.list': list, 'rfcs.detail': () => d, 'rfcs.show': show });
    const el = await mount(<RfcsView api={s.api} project={P} focusId="RFC-1" />);
    expect(text(el)).toContain('OQ-1 Why? open');
    expect(text(el)).not.toContain('OQ-2');
  });

  it('opens the full RFC text from a closed disclosure at the end', async () => {
    const s = createStubApi({
      'rfcs.list': list,
      'rfcs.detail': () => detail(),
      'rfcs.show': show,
    });
    const el = await mount(<RfcsView api={s.api} project={P} focusId="RFC-1" />);
    expect(s.calls.some((c) => c.name === 'rfcs.show')).toBe(false);
    const details = el.querySelector('details')!;
    expect(details.lastElementChild).toBe(details.querySelector('summary'));
    await act(async () => details.querySelector('summary')!.click());
    expect(details.hasAttribute('open')).toBe(true);
    expect(text(details)).toContain('body');
    await act(async () => details.querySelector('summary')!.click());
    expect(details.hasAttribute('open')).toBe(false);
  });

  it('shows the task chips from the board join and the empty task text', async () => {
    const d = detail();
    d.tasks = [
      { id: 'T-1', title: 'a', status: 'Done', landed: true },
      { id: 'T-2', title: 'b', status: 'In Progress', landed: false },
      { id: 'T-3', title: 'c', status: 'To Do', landed: false },
      { id: 'T-4', title: 'd', status: 'To Do', landed: false },
      { id: 'T-5', title: 'e', status: 'To Do', landed: false },
    ];
    d.taskTotal = 5;
    const board = (p: Record<string, unknown>) => ({
      items:
        p.state === 'queued'
          ? [
              { taskId: 'T-3', state: 'queued', held: true, heldReason: 'on hold' },
              { taskId: 'T-4', state: 'queued', waitsOn: ['T-1', 'T-2'] },
            ]
          : [{ taskId: 'T-2', state: 'inflight' }],
      cursor: null,
      total: 1,
    });
    const s = createStubApi({
      'rfcs.list': list,
      'rfcs.detail': () => d,
      'hierarchy.boardItems': board,
    });
    const el = await mount(<RfcsView api={s.api} project={P} focusId="RFC-1" />);
    const t = text(el);
    expect(t).toContain('T-1 a landed');
    expect(t).toContain('T-2 b running');
    expect(t).toContain('T-3 c held: on hold');
    expect(t).toContain('T-4 d waits on T-1, T-2');
    expect(t).toContain('T-5 e queued');
    const none = createStubApi({
      'rfcs.list': list,
      'rfcs.detail': () => detail(false),
    });
    expect(text(await mount(<RfcsView api={none.api} project={P} focusId="RFC-1" />))).toContain(
      'No tasks yet. They are filed once the open questions are resolved.',
    );
  });

  it('maps the lifecycle to a stage word and shows an unknown value as it is', () => {
    expect(stageWord('Signed Off')).toBe('Signed off');
    expect(stageWord('Ready for Review')).toBe('In review');
    expect(stageWord('Weird State')).toBe('Weird State');
    expect(
      taskChip({ id: 'x', landed: false }, { taskId: 'x', state: 'queued', held: true }),
    ).toEqual({
      status: 'held',
      text: 'held: not claimable',
    });
  });

  it('states no questions, a missing plan and a failed read', async () => {
    const s = createStubApi({
      'rfcs.list': list,
      'rfcs.detail': () => detail(false),
      'rfcs.show': show,
    });
    const el = await mount(<RfcsView api={s.api} project={P} focusId="RFC-1" />);
    expect(text(el)).toContain('None. Every question is resolved.');
    const gone = createStubApi({
      'rfcs.list': list,
      'rfcs.detail': () => ({ ok: false, error: 'not-found', id: 'RFC-1' }),
      'rfcs.show': show,
    });
    expect(text(await mount(<RfcsView api={gone.api} project={P} focusId="RFC-1" />))).toContain(
      'RFC-1 was not found',
    );
    const bad = createStubApi({ 'rfcs.list': list, 'rfcs.show': show });
    expect(text(await mount(<RfcsView api={bad.api} project={P} focusId="RFC-1" />))).toContain(
      'Could not load RFC-1',
    );
  });
});

describe('RfcsView', () => {
  const rfc = (n: number) => ({
    id: `RFC-${n}`,
    title: `T${n}`,
    lifecycle: 'draft',
    openQuestions: n,
  });
  const handlers = (extra = {}) => ({
    'rfcs.list': () => ({
      items: [rfc(1), rfc(2)],
      total: 2,
      offset: 0,
      limit: PLAN_LIMIT,
      nextOffset: null,
    }),
    'rfcs.detail': () => ({
      ok: true,
      id: 'RFC-1',
      title: 'T1',
      lifecycle: 'draft',
      summary: '',
      questions: [],
      questionTotal: 0,
      tasks: [],
      taskTotal: 0,
      landedCount: 0,
    }),
    'rfcs.show': (p: Record<string, unknown>) =>
      p.offset === undefined
        ? {
            ok: true,
            id: 'RFC-1',
            title: 'T1',
            lifecycle: 'draft',
            text: '# Title\nfirst',
            offset: 0,
            bytes: 13,
            totalBytes: 20,
            nextOffset: 13,
          }
        : {
            ok: true,
            id: 'RFC-1',
            title: 'T1',
            lifecycle: 'draft',
            text: '\nsecond',
            offset: 13,
            bytes: 7,
            totalBytes: 20,
            nextOffset: null,
          },
    ...extra,
  });

  const whole = (count: number, total: number) => ({
    'rfcs.list': () => ({
      items: Array.from({ length: count }, (_, i) => rfc(i + 1)),
      total,
      offset: 0,
      limit: PLAN_LIMIT,
      nextOffset: count < total ? count : null,
    }),
  });

  it('renders 30 plans in one list with no Load more control', async () => {
    const s = createStubApi(whole(30, 30));
    const el = await mount(<RfcsView api={s.api} project={P} />);
    expect(s.calls[0]!.params).toEqual({ limit: PLAN_LIMIT });
    expect(el.querySelectorAll('button[aria-pressed]')).toHaveLength(30);
    expect(text(el)).toContain('Plans 30');
    expect(text(el)).not.toContain('Load more');
    expect(text(el)).not.toContain('The list is cut');
  });

  it('states that the list is cut when the total is above the limit', async () => {
    const s = createStubApi(whole(PLAN_LIMIT, PLAN_LIMIT + 5));
    const el = await mount(<RfcsView api={s.api} project={P} />);
    expect(text(el)).toContain('The list is cut: showing 200 of 205 plans.');
    expect(text(el)).not.toContain('Load more');
  });

  it('shows the registry with open questions and reads one RFC in ranges', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<RfcsView api={s.api} project={P} />);
    expect(text(el)).toContain('RFC-1T11 open question');
    expect(text(el)).toContain('2 open questions');
    await click(el, /RFC-1/);
    await act(async () => el.querySelector('summary')!.click());
    expect(text(el)).toContain('first');
    await click(el, 'Load more');
    expect(text(el)).toContain('second');
  });

  it('refreshes on a board event', async () => {
    const s = createStubApi(handlers());
    await mount(<RfcsView api={s.api} project={P} />);
    const before = s.calls.length;
    await emitted(s, P, 'board');
    expect(s.calls.length).toBe(before + 1);
  });

  it('states empty, failed, and a text that is not found', async () => {
    const empty = createStubApi({
      'rfcs.list': () => ({ items: [], total: 0, offset: 0, limit: 25, nextOffset: null }),
    });
    expect(text(await mount(<RfcsView api={empty.api} project={P} />))).toBe('There are no RFCs.');
    const s = createStubApi(
      handlers({ 'rfcs.show': () => ({ ok: false, error: 'not-found', id: 'RFC-1' }) }),
    );
    const el = await mount(<RfcsView api={s.api} project={P} />);
    await click(el, /RFC-1/);
    await act(async () => el.querySelector('summary')!.click());
    expect(text(el)).toContain('RFC-1 was not found');
    const failing = createStubApi({ 'rfcs.list': () => Promise.reject(new Error('down')) });
    expect(text(await mount(<RfcsView api={failing.api} project={P} />))).toContain('down');
  });
});

// ── Memories ─────────────────────────────────────────────────────────────────

describe('MemoriesView', () => {
  const note = (f: string) => ({
    file: f,
    name: `name ${f}`,
    description: 'desc',
    type: 'feedback',
    bytes: 4,
  });
  const handlers = (extra = {}) => ({
    'memory.list': (p: Record<string, unknown>) =>
      p.offset === undefined
        ? { items: [note('a.md')], total: 2, offset: 0, limit: PAGE_SIZE, nextOffset: 1 }
        : { items: [note('b.md')], total: 2, offset: 1, limit: PAGE_SIZE, nextOffset: null },
    'memory.show': () => ({
      ok: true,
      file: 'a.md',
      name: 'n',
      type: 't',
      text: 'body of a',
      offset: 0,
      bytes: 9,
      totalBytes: 9,
      nextOffset: null,
    }),
    ...extra,
  });

  it('lists memory files, pages, and reads one', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<MemoriesView api={s.api} project={P} />);
    expect(text(el)).toContain('name a.md');
    await click(el, 'Load more');
    expect(text(el)).toContain('name b.md');
    await click(el, /name a\.md/);
    expect(text(el)).toContain('body of a');
  });

  it('refreshes on an orchestrator event', async () => {
    const s = createStubApi(handlers());
    await mount(<MemoriesView api={s.api} project={P} />);
    const before = s.calls.length;
    await emitted(s, P, 'orchestrator');
    expect(s.calls.length).toBe(before + 1);
  });

  it('states empty, failed, and not found', async () => {
    const empty = createStubApi({
      'memory.list': () => ({ items: [], total: 0, offset: 0, limit: 25, nextOffset: null }),
    });
    expect(text(await mount(<MemoriesView api={empty.api} project={P} />))).toBe(
      'There are no memory files.',
    );
    const s = createStubApi(
      handlers({ 'memory.show': () => ({ ok: false, error: 'not-found', file: 'a.md' }) }),
    );
    const el = await mount(<MemoriesView api={s.api} project={P} />);
    await click(el, /name a\.md/);
    expect(text(el)).toContain('a.md was not found');
    const failing = createStubApi({ 'memory.list': () => Promise.reject(new Error('down')) });
    expect(text(await mount(<MemoriesView api={failing.api} project={P} />))).toContain('down');
  });

  it('keeps the list when loading more fails', async () => {
    let fail = false;
    const s = createStubApi(
      handlers({
        'memory.list': (p: Record<string, unknown>) => {
          if (p.offset !== undefined && fail) throw new Error('later');
          return { items: [note('a.md')], total: 2, offset: 0, limit: 25, nextOffset: 1 };
        },
      }),
    );
    const el = await mount(<MemoriesView api={s.api} project={P} />);
    fail = true;
    await click(el, 'Load more');
    expect(text(el)).toContain('Could not load more memory files: later');
    expect(text(el)).toContain('name a.md');
  });
});

describe('MemoriesView reading pane', () => {
  const list = () => ({
    items: [
      { file: 'a.md', name: 'A', description: 'first', type: 'feedback', bytes: 4 },
      { file: 'b.md', name: 'B', description: 'second', type: 'user', bytes: 4 },
    ],
    total: 2,
    offset: 0,
    limit: PAGE_SIZE,
    nextOffset: null,
  });
  const whole = (text: string) => ({
    ok: true,
    file: 'a.md',
    name: 'A',
    type: 'feedback',
    text,
    offset: 0,
    bytes: text.length,
    totalBytes: text.length,
    nextOffset: null,
  });
  const open = async (show: (p: Record<string, unknown>) => unknown) => {
    const s = createStubApi({ 'memory.list': list, 'memory.show': show });
    const el = await mount(<MemoriesView api={s.api} project={P} />);
    await click(el, /first/);
    return { s, el, pane: () => el.querySelector<HTMLElement>('[data-pane="detail"]')! };
  };
  const file = [
    '---',
    'name: "Routing races"',
    'description: >',
    '  Edit worktree',
    '  files directly',
    'metadata:',
    '  type: feedback',
    '---',
    '',
    '## Why it happens',
    '',
    '- **Cause:** two `sessions`',
    '',
    'A paragraph.',
  ].join('\n');

  it('renders the body and shows the metadata as a header', async () => {
    const { pane } = await open(() => whole(file));
    const body = pane().querySelector('[data-testid="markdown"]')!;
    expect(body.querySelector('[role="heading"][aria-level="4"]')!.textContent).toBe(
      'Why it happens',
    );
    expect(body.querySelector('ul li strong')!.textContent).toBe('Cause:');
    expect(body.querySelector('ul li code')!.textContent).toBe('sessions');
    expect(text(pane())).not.toContain('---');
    expect(body.textContent).not.toContain('name:');
    const header = pane().querySelector('header')!;
    expect(header.querySelector('h2')!.textContent).toBe('Routing races');
    expect([...header.querySelectorAll('dt')].map((d) => d.textContent)).toEqual([
      'description',
      'type',
      'file',
    ]);
    expect([...header.querySelectorAll('dd')].map((d) => d.textContent)).toEqual([
      'Edit worktree files directly',
      'feedback',
      'a.md',
    ]);
  });

  it('shows a memory longer than one read whole', async () => {
    const parts = ['---\nname: Long\n---\nfirst part, ', 'middle part, ', 'last part'];
    const { s, pane } = await open((p) => {
      const i = Number(p.offset ?? 0);
      return { ...whole(parts[i]!), nextOffset: i + 1 < parts.length ? i + 1 : null };
    });
    expect(text(pane())).toContain('first part, middle part, last part');
    expect(s.calls.filter((c) => c.name === 'memory.show')).toHaveLength(3);
  });

  it('shows HTML and a script tag as plain text', async () => {
    const html = '<script>alert(1)</script>\n\n<img src=x onerror=alert(2)> **<b>x</b>**';
    const { pane } = await open(() => whole(`---\nname: <i>n</i>\n---\n${html}`));
    expect(pane().querySelector('script, img, b, i')).toBeNull();
    expect(text(pane())).toContain('<script>alert(1)</script>');
    expect(text(pane())).toContain('<img src=x onerror=alert(2)>');
    expect(pane().querySelector('h2')!.textContent).toBe('<i>n</i>');
  });

  it('is walked and opened from the keyboard', async () => {
    const s = createStubApi({ 'memory.list': list, 'memory.show': () => whole('body of it') });
    const el = await mount(
      <div data-pane="list">
        <MemoriesView api={s.api} project={P} />
      </div>,
    );
    const rows = [...el.querySelectorAll<HTMLButtonElement>('button[data-nav]')];
    expect(navItems(el.firstElementChild!)).toEqual(rows);
    rows[0]!.focus();
    moveRow('next');
    expect(document.activeElement).toBe(rows[1]);
    // A native button: Enter activates it, and focus stays in the list.
    await act(async () => rows[1]!.click());
    expect(rows[1]!.closest('li')!.getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(rows[1]);
    const pane = el.querySelector('[data-pane="detail"]')!;
    expect(pane.textContent).toContain('body of it');
    expect(yieldsToScrollRegion('ArrowDown', pane)).toBe(true);
  });

  it('takes focus on the text when opened from elsewhere, and states an empty file', async () => {
    const s = createStubApi({ 'memory.list': list, 'memory.show': () => whole('') });
    const el = await mount(<MemoriesView api={s.api} project={P} focusId="a.md" />);
    expect(document.activeElement).toBe(el.querySelector('[data-pane="detail"]'));
    expect(text(el)).toContain('This memory file has no text.');
  });
});

// ── Issues ───────────────────────────────────────────────────────────────────

describe('IssuesView', () => {
  const task = (id: string, status: string) => ({
    id,
    title: `title ${id}`,
    status,
    priority: 'high',
    labels: [],
    dependencies: [],
    fileLocation: 'open',
    filePath: `${id}.md`,
    lastModified: 'x',
  });
  const boardPage = (items: unknown[], total = items.length) => ({ items, cursor: null, total });
  const board: Record<string, unknown[]> = {
    queued: [
      { taskId: 'AISDLC-1', state: 'queued', title: 'ready one' },
      {
        taskId: 'AISDLC-2',
        state: 'queued',
        held: true,
        heldReason: 'waiting on AISDLC-9',
        waitsOn: ['AISDLC-9'],
      },
    ],
    inflight: [{ taskId: 'AISDLC-5', state: 'inflight', executor: 's1' }],
    done: [{ taskId: 'AISDLC-7', state: 'done', prUrl: 'https://x/pull/7' }],
    failed: [{ taskId: 'AISDLC-8', state: 'failed', outcome: 'failed', notes: 'tests red' }],
  };
  const handlers = (extra = {}) => ({
    'hierarchy.boardItems': (p: Record<string, unknown>) =>
      boardPage(board[p.state as string]!, p.state === 'done' ? 9 : undefined),
    'hierarchy.heldPrs': () => ({
      items: [{ pr: 77, state: 'open', holdUntil: 'tomorrow', source: 'landing-record' }],
      cursor: null,
      total: 1,
    }),
    'backlog.list': (p: Record<string, unknown>) =>
      p.cursor === undefined
        ? {
            items: [task('T-1', 'To Do'), task('T-2', 'In Progress')],
            cursor: '2',
            total: 3,
            error: null,
          }
        : { items: [task('T-3', 'To Do')], cursor: null, total: 3, error: null },
    ...extra,
  });

  it('shows the board items by state with held reasons and failure notes, and tasks with paging', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<IssuesView api={s.api} project={P} />);
    for (const c of ['Queued 1', 'In flight 1', 'Held 2', 'Failed 1', 'Done recently 0'])
      expect(text(el)).toContain(c);
    expect(text(el)).toContain('AISDLC-1');
    // Nothing is open until the person selects a row.
    expect(text(el)).not.toContain('executor s1');
    await click(el, /AISDLC-5(?!\d)/);
    expect(text(el)).toContain('executor s1');
    await click(el, /AISDLC-2(?!\d)/);
    expect(text(el)).toContain('held: waiting on AISDLC-9, waits on AISDLC-9');
    await click(el, /AISDLC-8(?!\d)/);
    expect(text(el)).toContain('outcome failed | notes: tests red');
    expect(text(el)).toContain('Pull request #77 (open)');
    await click(el, 'Backlog tasks by state');
    expect(text(el)).toContain('To Do (1)');
    expect(text(el)).toContain('In Progress (1)');
    await click(el, 'Load more');
    expect(text(el)).toContain('To Do (2)');
    await click(el, 'completed');
    expect(s.calls.some((c) => c.name === 'backlog.list' && c.params.state === 'completed')).toBe(
      true,
    );
  });

  it('shows a held item with no reason and counts items it did not load', async () => {
    const s = createStubApi(
      handlers({
        'hierarchy.boardItems': (p: Record<string, unknown>) =>
          p.state === 'queued'
            ? boardPage([{ taskId: 'AISDLC-3', state: 'queued', held: true }])
            : p.state === 'done'
              ? boardPage([], 4)
              : boardPage([]),
      }),
    );
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await click(el, /AISDLC-3(?!\d)/);
    expect(text(el)).toContain('held: not claimable');
  });

  it('refreshes the board on an orchestrator event and tasks on a board event', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<IssuesView api={s.api} project={P} />);
    const n = (name: string) => s.calls.filter((c) => c.name === name).length;
    await emitted(s, P, 'orchestrator');
    expect(n('hierarchy.boardItems')).toBe(8);
    await click(el, 'Backlog tasks by state');
    expect(n('backlog.list')).toBe(1);
    await emitted(s, P, 'board');
    expect(n('backlog.list')).toBe(2);
  });

  it('states empty, failed board, and a failed task list', async () => {
    const s = createStubApi(
      handlers({
        'hierarchy.boardItems': () => Promise.reject(new Error('no board')),
        'backlog.list': () => ({ items: [], cursor: null, total: 0, error: 'bad dir' }),
      }),
    );
    const el = await mount(<IssuesView api={s.api} project={P} />);
    expect(text(el)).toContain('Could not load the board: no board');
    await click(el, 'Backlog tasks by state');
    expect(text(el)).toContain('bad dir');
    const empty = createStubApi(
      handlers({
        'hierarchy.boardItems': () => boardPage([]),
        'hierarchy.heldPrs': () => ({ items: [], cursor: null, total: 0 }),
        'backlog.list': () => ({ items: [], cursor: null, total: 0, error: null }),
      }),
    );
    const el2 = await mount(<IssuesView api={empty.api} project={P} />);
    expect(text(el2)).toContain('None');
    await click(el2, 'Backlog tasks by state');
    expect(text(el2)).toContain('There are no open tasks.');
  });
});

// ── Knowledge ────────────────────────────────────────────────────────────────

describe('KnowledgeView', () => {
  const node = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: `title of ${id}`,
    trunk: 'systems',
    type: 'fact',
    authority: 'specialist',
    confidence: 0.9,
    superseded: false,
    supersededBy: null,
    distance: 0,
    ...extra,
  });
  const treeOf = (all = 3) => ({
    items: [],
    total: 0,
    offset: 0,
    limit: 25,
    nextOffset: null,
    all,
    trunks: [
      { trunk: 'systems', count: all, types: all ? [{ type: 'fact', count: all }] : [] },
      { trunk: 'people', count: 0, types: [] },
    ],
  });
  const detail = (id: string, extra: Record<string, unknown> = {}) => ({
    entry: {
      ...node(id),
      value: `title of ${id}`,
      scope: 'internal',
      source: 'docs/a.md',
      observed: '2026-12-01',
      decay: 'durable',
      reverify: null,
      proof: null,
      relations: [
        { ...node('k2', { distance: 1 }), relation: 'depends_on', direction: 'out' },
        { ...node('k3', { distance: 1 }), relation: 'supports', direction: 'in' },
      ],
      relationsTotal: 2,
      ...extra,
    },
  });
  const graphOf = (id: string, extra: Record<string, unknown> = {}) => ({
    nodes: [id, 'k2', 'k3'].sort(),
    summaries: [
      node(id),
      node('k2', { distance: 1, authority: 'inferred' }),
      node('k3', { distance: 1, superseded: true }),
    ].sort((a, b) => (a.id < b.id ? -1 : 1)),
    edges: [
      { src: id, type: 'depends_on', dst: 'k2' },
      { src: 'k3', type: 'supports', dst: id },
    ],
    depth: 2,
    depthLimited: false,
    nodesLimited: false,
    hidden: 0,
    beyond: 4,
    ...extra,
  });
  const handlers = (extra = {}) => ({
    'knowledge.tree': (p: Record<string, unknown>) =>
      p.trunk
        ? {
            items: [node('k1'), node('k2')],
            total: 2,
            offset: 0,
            limit: 25,
            nextOffset: null,
            all: 3,
            trunks: [],
          }
        : treeOf(),
    'knowledge.get': (p: Record<string, unknown>) => detail(String(p.id)),
    'knowledge.graph': (p: Record<string, unknown>) => graphOf(String(p.id)),
    ...extra,
  });
  const press = (target: Element, key: string) =>
    act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
  const graphEl = (el: HTMLElement) => el.querySelector('[data-testid="graph"]') as SVGElement;
  const nodeEl = (el: HTMLElement, id: string) => el.querySelector(`g[data-id="${id}"]`)!;

  it('shows the counts, opens an entry from the tree and updates the graph and the detail', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<KnowledgeView api={s.api} project={P} />);
    await flush();
    expect(text(el)).toContain('3 entries');
    expect(text(el)).toContain('Choose an entry in the tree');
    await click(el, /Systems/);
    await click(el, /fact\d/);
    await click(el, /k1/);
    expect(text(el)).toContain('Around');
    expect(text(el)).toContain('3 entries · 2 links · 4 more beyond depth 2');
    expect(text(el)).toContain('Depends on');
    expect(text(el)).toContain('Supported by');
    expect(nodeEl(el, 'k2').getAttribute('data-authority')).toBe('inferred');
    expect(nodeEl(el, 'k3').getAttribute('data-superseded')).toBe('true');
    expect(el.querySelectorAll('[data-edge]').length).toBe(2);
    expect(s.calls.find((c) => c.name === 'knowledge.graph')!.params).toEqual({
      id: 'k1',
      depth: 2,
      maxNodes: GRAPH_MAX_NODES,
    });
    // A node click selects it: the graph and the detail follow.
    await act(async () =>
      (nodeEl(el, 'k2') as unknown as HTMLElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      ),
    );
    expect(s.calls.filter((c) => c.name === 'knowledge.graph').pop()!.params.id).toBe('k2');
    expect(s.calls.filter((c) => c.name === 'knowledge.get').pop()!.params.id).toBe('k2');
    // A relation row selects too.
    await click(el, /k3.*title of k3/);
    expect(s.calls.filter((c) => c.name === 'knowledge.get').pop()!.params.id).toBe('k3');
  });

  it('changes the depth of the call with the depth control', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<KnowledgeView api={s.api} project={P} focusId="k1" />);
    await flush();
    await click(el, '3');
    expect(s.calls.filter((c) => c.name === 'knowledge.graph').pop()!.params.depth).toBe(3);
    await click(el, '1');
    expect(s.calls.filter((c) => c.name === 'knowledge.graph').pop()!.params.depth).toBe(1);
  });

  it('moves between neighbours with the arrow keys, opens with Enter and goes back with Esc', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<KnowledgeView api={s.api} project={P} focusId="k1" />);
    await flush();
    const g = graphEl(el);
    const focused = () =>
      el.querySelector('circle[class*="focusMark"]')?.parentElement?.getAttribute('data-id');
    expect(focused()).toBe('k1');
    const seen = new Set<string | null | undefined>();
    for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      await press(g, k);
      seen.add(focused());
    }
    expect([...seen].some((id) => id === 'k2' || id === 'k3')).toBe(true);
    const target = focused()!;
    await press(g, 'Enter');
    expect(s.calls.filter((c) => c.name === 'knowledge.get').pop()!.params.id).toBe(target);
    // Esc first returns the focus mark to the open entry, then moves focus to the tree.
    await press(g, 'ArrowLeft');
    await press(g, 'Escape');
    expect(focused()).toBe(target);
    const row = el.querySelector('button[aria-current="true"]') as HTMLElement;
    await press(g, 'Escape');
    expect(document.activeElement === row || row === null).toBe(true);
  });

  it('opens the view of a proof and comes back to the same entry', async () => {
    const seen: [unknown, unknown][] = [];
    const s = createStubApi(
      handlers({
        'knowledge.get': (p: Record<string, unknown>) =>
          detail(String(p.id), { proof: { id: 'DEC-0217', kind: 'decision' } }),
      }),
    );
    const el = await mount(
      <NavContext.Provider value={(to, from) => seen.push([to, from])}>
        <KnowledgeView api={s.api} project={P} focusId="k1" />
      </NavContext.Provider>,
    );
    await flush();
    await click(el, 'DEC-0217');
    expect(seen).toEqual([
      [
        { entry: 'Decisions', focusId: 'DEC-0217' },
        { focusId: 'k1', label: 'k1 title of k1' },
      ],
    ]);
    // Coming back mounts the view with the entry as focus: the same entry opens.
    expect(el.querySelector('[aria-label="Entry k1"]')).not.toBeNull();
    for (const [kindName, view] of [
      ['task', 'Tasks'],
      ['rfc', 'Plans'],
    ] as const) {
      seen.length = 0;
      const s2 = createStubApi(
        handlers({
          'knowledge.get': (p: Record<string, unknown>) =>
            detail(String(p.id), { proof: { id: 'X-1', kind: kindName } }),
        }),
      );
      const el2 = await mount(
        <NavContext.Provider value={(to, from) => seen.push([to, from])}>
          <KnowledgeView api={s2.api} project={P} focusId="k1" />
        </NavContext.Provider>,
      );
      await flush();
      await click(el2, 'X-1');
      expect((seen[0]![0] as { entry: string }).entry).toBe(view);
    }
  });

  it('shows the proof of another kind as text, the re-verify note and the replacing entry', async () => {
    const s = createStubApi(
      handlers({
        'knowledge.get': (p: Record<string, unknown>) =>
          p.id === 'old'
            ? detail('old', { superseded: true, supersededBy: 'new', authority: 'inferred' })
            : detail('k1', {
                authority: 'inferred',
                reverify: 'Check after the next upgrade.',
                proof: { id: 'docs/a.md', kind: 'other' },
              }),
      }),
    );
    const el = await mount(<KnowledgeView api={s.api} project={P} focusId="k1" />);
    await flush();
    expect(text(el.querySelector('[data-testid="reverify-note"]') as HTMLElement)).toContain(
      'Check after the next upgrade.',
    );
    expect(text(el)).toContain('docs/a.md');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'docs/a.md')).toBe(
      false,
    );
    const el2 = await mount(<KnowledgeView api={s.api} project={P} focusId="old" />);
    await flush();
    const note = el2.querySelector('[data-testid="superseded-note"]') as HTMLElement;
    expect(text(note)).toContain('new');
    await click(note, 'new');
    expect(s.calls.filter((c) => c.name === 'knowledge.get').pop()!.params.id).toBe('new');
  });

  it('says a graph was cut and why', async () => {
    const s = createStubApi(
      handlers({
        'knowledge.graph': (p: Record<string, unknown>) =>
          graphOf(String(p.id), { depthLimited: true, nodesLimited: true, hidden: 5, beyond: 0 }),
      }),
    );
    const el = await mount(<KnowledgeView api={s.api} project={P} focusId="k1" />);
    await flush();
    const cut = text(el.querySelector('[data-testid="graph-cut"]') as HTMLElement);
    expect(cut).toContain('cut');
    expect(cut).toContain('5 more within depth 2 are hidden');
    expect(cut).toContain('stops at depth 2');
  });

  it('searches the tree, names a miss, and ignores nothing else', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<KnowledgeView api={s.api} project={P} />);
    await flush();
    const input = el.querySelector('input') as HTMLInputElement;
    const type = async (q: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, q);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click(el, 'Search');
    };
    await type('  limit ');
    expect(s.calls.filter((c) => c.name === 'knowledge.tree').pop()!.params.text).toBe('limit');
    await flush();
    expect(
      s.calls.some(
        (c) =>
          c.name === 'knowledge.tree' && c.params.trunk === 'systems' && c.params.text === 'limit',
      ),
    ).toBe(true);
    await type('');
    expect(s.calls.filter((c) => c.name === 'knowledge.tree').pop()!.params.text).toBeUndefined();

    const none = createStubApi(
      handlers({
        'knowledge.tree': (p: Record<string, unknown>) =>
          p.text
            ? { ...treeOf(), all: 0, trunks: [{ trunk: 'systems', count: 0, types: [] }] }
            : treeOf(),
      }),
    );
    const el2 = await mount(<KnowledgeView api={none.api} project={P} />);
    await flush();
    const input2 = el2.querySelector('input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input2,
        'zzz',
      );
      input2.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(el2, 'Search');
    expect(text(el2)).toContain('No entry matches "zzz".');
  });

  it('shows the six trunks with 0 and the empty text, and no command', async () => {
    const s = createStubApi(
      handlers({
        'knowledge.tree': () => ({
          ...treeOf(0),
          trunks: ['systems', 'products', 'customers', 'decisions', 'people', 'process'].map(
            (trunk) => ({
              trunk,
              count: 0,
              types: [],
            }),
          ),
        }),
      }),
    );
    const el = await mount(<KnowledgeView api={s.api} project={P} />);
    await flush();
    expect(text(el)).toContain('The knowledge store is empty');
    expect(text(el)).toContain('There is nothing to do here.');
    for (const t of ['Systems', 'Products', 'Customers', 'Decisions', 'People', 'Process']) {
      expect(text(el)).toContain(`${t}0`);
    }
    expect(s.calls.some((c) => c.name === 'knowledge.graph')).toBe(false);
    expect(el.querySelector('code, pre')).toBeNull();
    expect([...el.querySelectorAll('button')]).toEqual([]);
  });

  it('puts the search field in the same toolbar with an empty store and with entries', async () => {
    const container = async (all: number) => {
      const s = createStubApi(handlers({ 'knowledge.tree': () => treeOf(all) }));
      const el = await mount(<KnowledgeView api={s.api} project={P} />);
      await flush();
      const field = el.querySelector<HTMLInputElement>('input[type="search"]')!;
      const bar = field.parentElement!;
      expect(bar.getAttribute('role')).toBe('search');
      expect(bar.parentElement!.getAttribute('aria-label')).toBe('Knowledge tree');
      return { className: bar.className, disabled: field.disabled };
    };
    const empty = await container(0);
    act(() => root!.unmount());
    const filled = await container(3);
    expect(empty.className).toBe(filled.className);
    expect(empty.disabled).toBe(true);
    expect(filled.disabled).toBe(false);
  });

  it('says in plain words that the store cannot show a graph', async () => {
    const s = createStubApi(
      handlers({
        'knowledge.graph': () =>
          Promise.reject(
            new ControlCallError(
              'failed',
              "cli-context graph is not available on the 'remote' backend",
              ERROR_REASONS.storeReadUnsupported,
            ),
          ),
      }),
    );
    const el = await mount(<KnowledgeView api={s.api} project={P} focusId="k1" />);
    await flush();
    const pane = el.querySelector('[aria-label="Knowledge graph"]') as HTMLElement;
    expect(pane.textContent).toBe(
      "This project's knowledge store can't show a graph yet. The tree and entry detail still work.",
    );
    expect(text(el)).not.toContain('cli-');
    expect(text(el)).not.toContain('backend');
    expect(el.querySelector('[aria-label="Entry k1"]')).not.toBeNull();
    expect(el.querySelector('[aria-label="Knowledge tree"] [role="tree"]')).not.toBeNull();
  });

  it('refreshes on a board event and states a failed call', async () => {
    const s = createStubApi(handlers());
    await mount(<KnowledgeView api={s.api} project={P} focusId="k1" />);
    await flush();
    const before = s.calls.length;
    await emitted(s, P, 'board');
    expect(s.calls.length).toBeGreaterThan(before);

    const failing = createStubApi(
      handlers({
        'knowledge.get': () => Promise.reject(new Error('no entry')),
        'knowledge.graph': () => Promise.reject('no graph'),
      }),
    );
    const el2 = await mount(<KnowledgeView api={failing.api} project={P} focusId="k1" />);
    await flush();
    expect(text(el2)).toContain('Could not load the entry: no entry');
    expect(text(el2)).toContain('Could not load the graph: no graph');

    const down = createStubApi({
      'knowledge.tree': () => Promise.reject(new Error('index missing')),
    });
    const el3 = await mount(<KnowledgeView api={down.api} project={P} />);
    await flush();
    expect(text(el3)).toContain('Could not load the knowledge store: index missing');

    const gone = createStubApi(handlers({ 'knowledge.get': () => ({ entry: null }) }));
    const el4 = await mount(<KnowledgeView api={gone.api} project={P} focusId="k9" />);
    await flush();
    expect(text(el4)).toContain('k9 is not in the knowledge store.');
  });

  it('pages the entries of a type', async () => {
    const s = createStubApi(
      handlers({
        'knowledge.tree': (p: Record<string, unknown>) =>
          p.trunk
            ? p.offset === undefined
              ? {
                  items: [node('k1')],
                  total: 2,
                  offset: 0,
                  limit: 25,
                  nextOffset: 1,
                  all: 3,
                  trunks: [],
                }
              : {
                  items: [node('k2')],
                  total: 2,
                  offset: 1,
                  limit: 25,
                  nextOffset: null,
                  all: 3,
                  trunks: [],
                }
            : treeOf(),
      }),
    );
    const el = await mount(<KnowledgeView api={s.api} project={P} />);
    await flush();
    await click(el, /Systems/);
    await click(el, /fact\d/);
    await click(el, 'Load more');
    expect(text(el)).toContain('k2');
  });
});

// ── Untrusted text ───────────────────────────────────────────────────────────

describe('untrusted repository text', () => {
  const hostile = [
    '# Title <script>window.__pwned = 1</script>',
    '<img src="https://evil.example/x.png" onerror="window.__pwned = 2">',
    '<a href="https://evil.example" onclick="window.__pwned = 3">click</a>',
    '![remote](https://evil.example/pixel.png)',
    '[link](javascript:window.__pwned=4)',
  ].join('\n');

  function guard() {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const xhr = vi.fn();
    vi.stubGlobal('XMLHttpRequest', xhr);
    return { fetchSpy, xhr };
  }
  function assertInert(el: HTMLElement, spies: ReturnType<typeof guard>) {
    expect(
      el.querySelector('script, img, a, iframe, object, embed, link, [onerror], [onclick]'),
    ).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(spies.fetchSpy).not.toHaveBeenCalled();
    expect(spies.xhr).not.toHaveBeenCalled();
    expect(text(el)).toContain('<script>');
    expect(text(el)).toContain('![remote](https://evil.example/pixel.png)');
  }

  it('renders a hostile RFC as text only', async () => {
    const spies = guard();
    const s = createStubApi({
      'rfcs.list': () => ({
        items: [{ id: 'RFC-1', title: 'T', lifecycle: 'draft', openQuestions: 0 }],
        total: 1,
        offset: 0,
        limit: 25,
        nextOffset: null,
      }),
      'rfcs.detail': () => ({
        ok: true,
        id: 'RFC-1',
        title: 'T1',
        lifecycle: 'draft',
        summary: '',
        questions: [],
        questionTotal: 0,
        tasks: [],
        taskTotal: 0,
        landedCount: 0,
      }),
      'rfcs.show': () => ({
        ok: true,
        id: 'RFC-1',
        title: 'T',
        lifecycle: 'draft',
        text: hostile,
        offset: 0,
        bytes: 1,
        totalBytes: 1,
        nextOffset: null,
      }),
    });
    const el = await mount(<RfcsView api={s.api} project={P} />);
    await click(el, /RFC-1/);
    await act(async () => el.querySelector('summary')!.click());
    assertInert(el, spies);
  });

  it('renders a hostile memory file as text only', async () => {
    const spies = guard();
    const s = createStubApi({
      'memory.list': () => ({
        items: [{ file: 'a.md', name: 'n', description: 'd', type: 't', bytes: 1 }],
        total: 1,
        offset: 0,
        limit: 25,
        nextOffset: null,
      }),
      'memory.show': () => ({
        ok: true,
        file: 'a.md',
        name: 'n',
        type: 't',
        text: hostile,
        offset: 0,
        bytes: 1,
        totalBytes: 1,
        nextOffset: null,
      }),
    });
    const el = await mount(<MemoriesView api={s.api} project={P} />);
    await click(el, /^nt/);
    assertInert(el, spies);
  });

  it('renders a hostile decision text and option as text only', async () => {
    const spies = guard();
    const s = createStubApi({
      'decisions.list': () => ({
        items: [decision('DEC-1', 'open')],
        total: 1,
        nextCursor: null,
        skipped: 0,
      }),
      'decisions.show': () => ({
        found: true,
        decision: {
          ...decision('DEC-1', 'open'),
          spec: { summary: 's', body: hostile, options: [] },
        },
        options: [{ id: 'o', description: hostile }],
      }),
    });
    const el = await mount(<DecisionsView api={s.api} project={P} />);
    await click(el, /DEC-1/);
    expect(el.querySelector('script, img, a, iframe, [onerror], [onclick]')).toBeNull();
    expect(spies.fetchSpy).not.toHaveBeenCalled();
    expect(text(el)).toContain('<script>');
  });
});

// ── The menu ─────────────────────────────────────────────────────────────────

describe('ProjectView', () => {
  it('routes each entry to its view and states the ones not built', async () => {
    const s = createStubApi({
      'decisions.list': () => ({ items: [], total: 0, nextCursor: null, skipped: 0 }),
      'rfcs.list': () => ({ items: [], total: 0, offset: 0, limit: 25, nextOffset: null }),
      'memory.list': () => ({ items: [], total: 0, offset: 0, limit: 25, nextOffset: null }),
      'hierarchy.boardItems': () => ({ items: [], cursor: null, total: 0 }),
      'hierarchy.heldPrs': () => ({ items: [], cursor: null, total: 0 }),
      'backlog.list': () => ({ items: [], cursor: null, total: 0, error: null }),
    });
    const expectations: [Parameters<typeof ProjectView>[0]['entry'], string][] = [
      ['Decisions', 'There are no decisions.'],
      ['Plans', 'There are no RFCs.'],
      ['Tasks', 'None'],
      ['Knowledge', 'Could not load the knowledge store'],
      ['Memories', 'There are no memory files.'],
    ];
    for (const [entry, want] of expectations) {
      const el = await mount(<ProjectView entry={entry} api={s.api} project={P} />);
      await flush();
      expect(text(el)).toContain(want);
    }
  });
});

describe('RfcsView backlog documents', () => {
  const list = () => ({
    items: [
      { id: 'doc-2', title: 'Plain', lifecycle: 'no status', openQuestions: 0 },
      { id: 'doc-1', title: 'Old', lifecycle: 'superseded', openQuestions: 0 },
    ],
    total: 2,
    offset: 0,
    limit: PAGE_SIZE,
    nextOffset: null,
    retired: 1,
  });
  const detail = (goal: string | null) => () => ({
    ok: true,
    id: 'doc-2',
    title: 'Plain',
    lifecycle: 'no status',
    summary: '',
    goal,
    questions: [],
    questionTotal: 0,
    tasks: [],
    taskTotal: 0,
    landedCount: 0,
  });

  it.each([
    ['Ship it.', 'Goal: Ship it.'],
    [null, 'No goal section'],
    ['', 'Goal: (the section is empty)'],
  ])('shows the documents and the goal line for %s', async (goal, line) => {
    const s = createStubApi({ 'rfcs.list': list, 'rfcs.detail': detail(goal) });
    const el = await mount(<RfcsView api={s.api} project={P} focusId="doc-2" />);
    expect(text(el)).toContain('doc-2Plain');
    expect(text(el)).toContain('1 superseded or archived document, listed last.');
    expect(text(el)).toContain(line);
    expect(text(el)).toContain('No task links to this document.');
    expect(text(el)).toContain('Read the full document');
    expect(text(el)).not.toContain('Open questions');
  });
});
