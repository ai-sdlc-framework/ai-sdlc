import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { SLOW_AFTER_S } from '../design/components/States.js';
import { LoadingState, StateBadge, statusOf } from '../design/index.js';
import { HeaderSlotContext } from '../nav.js';
import { applyZoom } from '../zoom.js';
import { DecisionsView, openedAt, sourceParts } from './DecisionsView.js';
import { IssuesView, prText } from './IssuesView.js';
import { MemoriesView } from './MemoriesView.js';
import { RfcsView } from './RfcsView.js';
import { SafeText } from './SafeText.js';
import { COALESCE_MS, PAGE_SIZE } from './use-view.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  applyZoom(100);
  vi.useRealTimers();
});

async function mount(ui: ReactElement) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}
const text = (el: Element | null) => el?.textContent ?? '';
const P = 'alpha';

describe('status color is spent only on known states', () => {
  it('gives a word statusOf does not map the neutral badge', async () => {
    const el = await mount(
      <>
        <StateBadge word="mystery" />
        <StateBadge word="" />
        <StateBadge word="draft" />
        <StateBadge word="Implemented" />
        <StateBadge word="Signed Off" />
        <StateBadge word="open">open (2)</StateBadge>
      </>,
    );
    const badges = [...el.querySelectorAll('[data-status]')].map((b) =>
      b.getAttribute('data-status'),
    );
    expect(badges).toEqual(['neutral', 'neutral', 'neutral', 'done', 'done', 'waiting']);
    expect(text(el.querySelectorAll('[data-status]')[1] ?? null)).toBe('unknown');
    expect(statusOf('Approved')).toBe('done');
    expect(statusOf('draft')).toBeNull();
  });

  it('lists the plans without a stage badge and without the template', async () => {
    const s = createStubApi({
      'rfcs.list': () => ({
        items: [
          { id: 'RFC-1', title: 'One', lifecycle: 'Implemented', openQuestions: 0 },
          { id: 'RFC-2', title: 'Two', lifecycle: 'weird', openQuestions: 0 },
          { id: 'RFC-NNNN', title: 'Title', lifecycle: 'draft', openQuestions: 0 },
        ],
        total: 3,
        offset: 0,
        limit: PAGE_SIZE,
        nextOffset: null,
      }),
    });
    const el = await mount(<RfcsView api={s.api} project={P} />);
    const badges = [...el.querySelectorAll('[data-status]')].map((b) =>
      b.getAttribute('data-status'),
    );
    // The list rows carry no stage badge; the next step line replaced it (AISDLC-1843).
    expect(badges).toEqual([]);
    expect(text(el)).not.toContain('RFC-NNNN');
  });
});

describe('decision detail', () => {
  const show = (ok: boolean) =>
    createStubApi({
      meta: () => ({
        serviceVersion: '1',
        contractVersion: '1.2.0',
        project: 'alpha',
        operator: 'operator:dom',
      }),
      'decisions.list': () => ({
        items: [
          {
            metadata: { id: 'D-1', createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString() },
            spec: { summary: 's', options: [] },
            status: { lifecycle: 'open' },
          },
        ],
        total: 1,
        nextCursor: null,
        skipped: 0,
      }),
      'decisions.show': () => ({
        found: true,
        decision: {
          metadata: { id: 'D-1', createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString() },
          spec: { body: 'a) one\nb) two', options: [] },
          status: { lifecycle: 'open', escalationTier: 'planner' },
        },
        options: [
          { id: 'o1', description: 'one' },
          { id: 'o2', description: 'two' },
        ],
        recommendedOptionId: 'o2',
      }),
      'decisions.evidence': () => ({
        status: 'ledger',
        decisionId: 'D-1',
        ok,
        claims: [],
        failures: [],
      }),
    });

  for (const ok of [true, false]) {
    it(`shows the head, the banner and the recommendation (${ok ? 'passing' : 'failed'} ledger)`, async () => {
      const s = show(ok);
      const el = await mount(<DecisionsView api={s.api} project={P} focusId="D-1" />);
      await vi.waitFor(() =>
        expect(el.querySelector('[aria-label="Options of D-1"]')).not.toBeNull(),
      );
      const strip = el.querySelector('[aria-label="Summary of D-1"]')!;
      await vi.waitFor(() =>
        expect(el.querySelector('[data-ledger]')?.getAttribute('data-ledger')).toBe(
          ok ? 'passed' : 'failed',
        ),
      );
      expect(text(strip)).toContain('planner');
      expect(text(strip)).toContain('3d ago');
      expect(text(el.querySelector('[aria-label="Research of D-1"]') as HTMLElement)).toContain(
        'o2',
      );
      const rows = [...el.querySelectorAll('[aria-label="Options of D-1"] li')];
      // A passing ledger promotes the recommended option and puts it first; a failed one promotes none.
      expect(rows.map((r) => r.getAttribute('data-option'))).toEqual(
        ok ? ['o2', 'o1'] : ['o1', 'o2'],
      );
      expect(rows.map((r) => r.querySelector('button')!.disabled)).toEqual([!ok, !ok]);
      expect(el.querySelector('[data-testid="command"]')).toBeNull();
    });
  }

  it('shows the age since opening on an open row, and of the last change on a closed one', async () => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const item = (id: string, lifecycle: string, created: string, updated: string) => ({
      metadata: { id, created, updated },
      spec: { summary: id, options: [] },
      status: { lifecycle },
    });
    const s = createStubApi({
      'decisions.list': (p: Record<string, unknown>) => {
        const items =
          p.state === 'closed'
            ? [
                item('D-2', 'answered', ago(9), ago(2)),
                item('D-3', 'answered', ago(9), ago(0)),
                item('D-4', 'answered', ago(9), 'unreadable'),
              ]
            : [item('D-1', 'open', ago(5), ago(1))];
        return { items, total: items.length, nextCursor: null, skipped: 0 };
      },
    });
    const el = await mount(<DecisionsView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Closed 3'));
    await act(async () =>
      el.querySelector<HTMLButtonElement>('[aria-label="Closed decisions"] h3 button')!.click(),
    );
    const row = (id: string) =>
      text([...el.querySelectorAll('li')].find((li) => text(li).includes(id))!);
    await vi.waitFor(() => expect(row('D-2')).toContain('changed 2d ago'));
    expect(row('D-1')).toContain('5d');
    expect(row('D-1')).not.toContain('changed');
    expect(row('D-3')).toContain('changed just now');
    expect(row('D-4')).not.toContain('changed');
  });

  it('groups decisions under Open and Closed headings and focuses the opened row', async () => {
    const s = show(true);
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="D-1" />);
    await vi.waitFor(() => expect(text(el)).toContain('Open 1'));
    expect(text(el)).toContain('Closed 0');
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('data-pane')).toBe('detail'),
    );
  });

  it('reads sources as file:line plus quote, and the opening time from the record', () => {
    expect(sourceParts({ file: 'a.md', line: 3, quote: 'q' })).toEqual({
      where: 'a.md:3',
      quote: 'q',
    });
    expect(sourceParts({ path: 'b.md' })).toEqual({ where: 'b.md', quote: null });
    expect(sourceParts({ k: 'v', n: 1 }).where).toBe('k: v, n: 1');
    expect(sourceParts({})).toEqual({ where: 'none', quote: null });
    expect(sourceParts('x').where).toBe('x');
    // The shape the projection writes (AISDLC-1764).
    expect(openedAt({ metadata: { created: 'c', updated: 'z' } })).toBe('c');
    expect(openedAt({ metadata: { createdAt: 's' } })).toBe('s');
    expect(openedAt({ metadata: { creationTimestamp: 't' } })).toBe('t');
    expect(openedAt({ status: { openedAt: 'u' } })).toBe('u');
    expect(openedAt({ spec: { createdAt: 'v' } })).toBe('v');
    expect(openedAt({})).toBeUndefined();
  });
});

describe('selection, details and paging', () => {
  const rfc = (id: string) => ({ id, title: `T ${id}`, lifecycle: 'open', openQuestions: 0 });
  const handlers = () => ({
    'rfcs.list': (p: Record<string, unknown>) =>
      p.offset === undefined
        ? { items: [rfc('RFC-1'), rfc('RFC-2')], total: 3, offset: 0, limit: 2, nextOffset: 2 }
        : { items: [rfc('RFC-3')], total: 3, offset: 2, limit: 2, nextOffset: null },
    'rfcs.show': () => ({
      ok: true,
      id: 'RFC-1',
      title: 'T',
      lifecycle: 'open',
      text: '# Head\nline',
      offset: 0,
      bytes: 6,
      totalBytes: 6,
      nextOffset: null,
    }),
  });

  it('selects an RFC in the split and marks the row current', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<RfcsView api={s.api} project={P} />);
    expect(text(el)).toContain('Select a plan to see its summary, open questions and tasks.');
    expect(text(el)).not.toMatch(/Read RFC|Hide RFC/);
    const pick = () => el.querySelector('button[aria-pressed]') as HTMLButtonElement;
    await act(async () => pick().click());
    expect(pick().closest('li')!.getAttribute('aria-current')).toBe('true');
  });

  const note = (file: string) => ({ file, name: file, description: 'd', type: 't', bytes: 1 });
  const pagedNotes = () => ({
    'memory.list': (p: Record<string, unknown>) =>
      p.offset === undefined
        ? { items: [note('a.md'), note('b.md')], total: 3, offset: 0, limit: 2, nextOffset: 2 }
        : { items: [note('c.md')], total: 3, offset: 2, limit: 2, nextOffset: null },
  });

  it('shows n of total and moves focus to the first new row after Load more', async () => {
    const s = createStubApi(pagedNotes());
    const el = await mount(<MemoriesView api={s.api} project={P} />);
    expect(text(el.querySelector('[data-testid="figure"]'))).toBe('2 of 3');
    const more = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Load more')!;
    await act(async () => more.click());
    await vi.waitFor(() => expect(text(el.querySelector('[data-testid="figure"]'))).toBe('3 of 3'));
    expect(document.activeElement?.textContent).toContain('c.md');
  });

  it('keeps the pages already loaded when a change event reloads the list', async () => {
    const s = createStubApi(pagedNotes());
    const el = await mount(<MemoriesView api={s.api} project={P} />);
    const more = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Load more')!;
    await act(async () => more.click());
    await vi.waitFor(() => expect(text(el)).toContain('c.md'));
    const before = s.calls.length;
    await act(async () => {
      s.emit(P, 'orchestrator');
      s.emit(P, 'orchestrator');
      await new Promise((r) => setTimeout(r, COALESCE_MS + 100));
    });
    expect(s.calls.slice(before).filter((c) => c.name === 'memory.list')).toHaveLength(2);
    expect(text(el)).toContain('c.md');
    expect(text(el.querySelector('[data-testid="figure"]'))).toBe('3 of 3');
  });

  it('shows a memory with no type without brackets, and opens it beside the list', async () => {
    const s = createStubApi({
      'memory.list': () => ({
        items: [{ file: 'a.md', name: 'A', description: 'd', type: '', bytes: 1 }],
        total: 1,
        offset: 0,
        limit: 25,
        nextOffset: null,
      }),
      'memory.show': () => ({ ok: true, text: 'body', offset: 0, nextOffset: null }),
    });
    const el = await mount(<MemoriesView api={s.api} project={P} focusId="a.md" />);
    await vi.waitFor(() => expect(text(el)).toContain('body'));
    expect(text(el)).not.toContain('[]');
  });
});

describe('the board', () => {
  const NOW = new Date('2026-12-13T12:00:00Z');
  const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
  const boardApi = (byState: Record<string, unknown[]>) =>
    createStubApi({
      'hierarchy.boardItems': (p: Record<string, unknown>) => {
        const items = byState[p.state as string] ?? [];
        return { items, cursor: null, total: items.length };
      },
      'hierarchy.heldPrs': () => ({ items: [], cursor: null, total: 0 }),
    });
  const names = (el: Element) =>
    [...el.querySelectorAll('section[aria-label]')].map((c) => c.getAttribute('aria-label'));

  it('renders the five groups in order with counts and None for an empty group', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const s = boardApi({});
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Queued 0'));
    expect(names(el)).toEqual(['Queued', 'Held', 'In flight', 'Failed', 'Done recently']);
    expect(text(el.querySelector('section[aria-label="Done recently"]'))).toContain(
      'last 24 hours, up to 10',
    );
    expect(text(el).match(/None/g)).toHaveLength(5);
  });

  it('keeps only items from the last 24 hours in Done recently, at most 10', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const recent = Array.from({ length: 12 }, (_, i) => ({
      taskId: `R-${i}`,
      state: 'done',
      completedAt: hoursAgo(1 + i / 10),
    }));
    const s = boardApi({
      done: [
        ...recent,
        { taskId: 'H-23', state: 'done', completedAt: hoursAgo(23) },
        { taskId: 'H-25', state: 'done', completedAt: hoursAgo(25) },
      ],
    });
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Done recently 10'));
    const done = el.querySelector('section[aria-label="Done recently"]')!;
    expect(done.querySelectorAll('li')).toHaveLength(10);
    expect(text(done)).not.toContain('H-25');
    // H-23 is inside the window but older than the ten newest.
    expect(text(done)).not.toContain('H-23');
    const s2 = boardApi({
      done: [
        { taskId: 'H-23', state: 'done', completedAt: hoursAgo(23) },
        { taskId: 'H-25', state: 'done', completedAt: hoursAgo(25) },
      ],
    });
    const el2 = await mount(<IssuesView api={s2.api} project={P} />);
    await vi.waitFor(() => expect(text(el2)).toContain('Done recently 1'));
    expect(text(el2)).toContain('H-23');
    expect(text(el2)).not.toContain('H-25');
  });

  it('shows the PR state in the stated wording on each row, and keeps a delivered task in flight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const s = boardApi({
      queued: [{ taskId: 'Q-1', state: 'queued', title: 'queued task' }],
      inflight: [
        { taskId: 'F-1', state: 'inflight', prNumber: 1, prState: 'checks-running' },
        { taskId: 'F-2', state: 'inflight', prNumber: 2, prState: 'checks-green' },
      ],
      failed: [
        {
          taskId: 'X-1',
          state: 'failed',
          prNumber: 3,
          prState: 'checks-failing',
          completedAt: hoursAgo(2),
        },
      ],
      done: [
        { taskId: 'D-1', state: 'done', prNumber: 4, prState: 'armed', completedAt: hoursAgo(1) },
        { taskId: 'D-2', state: 'done', prNumber: 5, prState: 'merged', completedAt: hoursAgo(2) },
      ],
    });
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('In flight 3'));
    const prOf = (id: string) =>
      text(
        [...el.querySelectorAll('li')]
          .find((li) => text(li).includes(id))!
          .querySelector('[data-testid="pr-state"]'),
      );
    expect(prOf('Q-1')).toBe('no PR');
    expect(prOf('F-1')).toBe('#1 checks running');
    expect(prOf('F-2')).toBe('#2 checks green');
    expect(prOf('X-1')).toBe('#3 checks failing');
    expect(prOf('D-1')).toBe('#4 armed');
    expect(prOf('D-2')).toBe('#5 merged');
    expect(text(el.querySelector('section[aria-label="In flight"]'))).toContain('D-1');
    expect(text(el.querySelector('section[aria-label="Done recently"]'))).not.toContain('D-1');
    // The group heading names the state; the row shows a dot, not the word.
    expect(
      el.querySelector('section[aria-label="Queued"] li [data-status="queued"]'),
    ).not.toBeNull();
    expect(text(el.querySelector('section[aria-label="Queued"] li'))).not.toContain('queued');
    expect(prText({ prNumber: 9 })).toBe('#9');
    expect(prText({ prUrl: 'x' })).toBe('PR');
  });

  it('opens the detail of a selected row on the right', async () => {
    const s = boardApi({ failed: [{ taskId: 'X-1', state: 'failed', notes: 'tests red' }] });
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Failed 1'));
    expect(text(el)).toContain(
      'Select an item. A failed or held item opens its verdict, escalation, log tail and session.',
    );
    await act(async () =>
      [...el.querySelectorAll('button')].find((b) => text(b).includes('X-1'))!.click(),
    );
    expect(text(el.querySelector('aside'))).toContain('notes: tests red');
  });

  it('shows an age on every row that has a time, from since or completedAt (AISDLC-1615)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const s = boardApi({
      queued: [
        { taskId: 'Q-1', state: 'queued', since: hoursAgo(5) },
        { taskId: 'Q-2', state: 'queued' },
      ],
      inflight: [{ taskId: 'F-1', state: 'inflight', since: hoursAgo(1) }],
      failed: [{ taskId: 'X-1', state: 'failed', since: hoursAgo(3), completedAt: hoursAgo(3) }],
      done: [{ taskId: 'D-1', state: 'done', completedAt: hoursAgo(2) }],
    });
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Queued 2'));
    const ageOfRow = (id: string) =>
      text(
        [...el.querySelectorAll('li')]
          .find((li) => text(li).includes(id))!
          .querySelector('button > span:last-child'),
      );
    expect(ageOfRow('Q-1')).toContain('5h');
    expect(ageOfRow('F-1')).toContain('1h');
    expect(ageOfRow('X-1')).toContain('3h');
    expect(ageOfRow('D-1')).toContain('2h');
    // Never defaulted: a row the board gives no time for shows none.
    expect(ageOfRow('Q-2')).toBe('');
  });

  it('names a group and its count as the mockup does, not as a card title with a bracket', async () => {
    const s = boardApi({ queued: [{ taskId: 'Q-1', state: 'queued' }] });
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Queued 1'));
    const heading = el.querySelector('section[aria-label="Queued"] h3')!;
    expect(text(heading)).toBe('Queued 1');
    expect(heading.querySelector('span')?.textContent).toBe('1');
    expect(text(el)).not.toContain('Queued (');
  });

  it('draws a held PR as a held dot, a title, a PR chip and an age', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const s = createStubApi({
      'hierarchy.boardItems': () => ({ items: [], cursor: null, total: 0 }),
      'hierarchy.heldPrs': () => ({
        items: [
          {
            pr: 77,
            state: 'open',
            holdUntil: '2026-12-20',
            updatedAt: hoursAgo(4),
            source: 'landing-record',
          },
        ],
        cursor: null,
        total: 1,
      }),
    });
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Pull request #77'));
    const row = el.querySelector('section[aria-label="Held"] li button')!;
    expect(row.querySelector('[data-status="held"]')).not.toBeNull();
    expect(text(row)).toContain('Pull request #77 (open)');
    expect(text(row)).toContain('#77');
    expect(text(row)).toContain('4h');
  });

  it('puts the view controls in the heading slot and the board first beneath it', async () => {
    const s = boardApi({});
    const el = await mount(
      <HeaderSlotContext.Provider value={document.body}>
        <IssuesView api={s.api} project={P} />
      </HeaderSlotContext.Provider>,
    );
    await vi.waitFor(() => expect(text(el)).toContain('Queued 0'));
    // The controls moved out of the view: the first thing in it is the first group.
    expect(el.querySelector('[aria-label="Issues view"]')).toBeNull();
    expect(document.body.querySelector('[aria-label="Issues view"]')).not.toBeNull();
    expect(el.querySelector('section')?.getAttribute('aria-label')).toBe('Queued');
  });
});

describe('text, loading and scroll regions', () => {
  it('draws a box only around a document; a short string is row text', async () => {
    const el = await mount(
      <>
        <SafeText text="short" />
        <SafeText text={'# Head\nbody'} label="Doc" />
      </>,
    );
    const [short, doc] = [...el.querySelectorAll('[data-testid="safe-text"]')];
    expect(short!.getAttribute('role')).toBeNull();
    expect(doc!.getAttribute('role')).toBe('region');
    expect(doc!.getAttribute('aria-label')).toBe('Doc');
    expect(doc!.getAttribute('tabindex')).toBe('0');
  });

  it('shows the elapsed time of a slow load', async () => {
    vi.useFakeTimers();
    const el = await mount(<LoadingState>Loading.</LoadingState>);
    expect(el.querySelector('[data-testid="elapsed"]')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(SLOW_AFTER_S * 1000);
    });
    expect(text(el.querySelector('[data-testid="elapsed"]'))).toContain(`${SLOW_AFTER_S} s`);
  });
});
