import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { SLOW_AFTER_S } from '../design/components/States.js';
import { LoadingState, StateBadge, statusOf } from '../design/index.js';
import { applyZoom } from '../zoom.js';
import { DecisionsView, openedAt, sourceParts } from './DecisionsView.js';
import { IssuesView, STACK_BELOW_CSS_PX } from './IssuesView.js';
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

  it('renders an RFC with an unknown lifecycle neutral and Implemented as done', async () => {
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
    expect(badges).toEqual(['done', 'neutral']);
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
    it(`shows a header strip with the verdict as a status badge (${ok ? 'passing' : 'failed'} ledger)`, async () => {
      const s = show(ok);
      const el = await mount(<DecisionsView api={s.api} project={P} focusId="D-1" />);
      await vi.waitFor(() => expect(text(el)).toContain('Recommended'));
      const strip = el.querySelector('[aria-label="Summary of D-1"]')!;
      await vi.waitFor(() =>
        expect(strip.querySelector('[data-status]')?.getAttribute('data-status')).toBe(
          ok ? 'done' : 'failed',
        ),
      );
      expect(text(strip)).toContain('planner');
      expect(text(strip)).toContain('3d ago');
      expect(text(strip)).toContain('o2');
      const rows = [...el.querySelectorAll('[aria-label="Options of D-1"] li button')];
      // A passing ledger promotes the recommended option and puts it first; a failed one promotes none.
      expect(rows.map((r) => r.getAttribute('data-option'))).toEqual(
        ok ? ['o2', 'o1'] : ['o1', 'o2'],
      );
      expect(rows.map((r) => (r as HTMLButtonElement).disabled)).toEqual([!ok, !ok]);
      expect(el.querySelector('[data-testid="command"]')).toBeNull();
    });
  }

  it('groups decisions under Open and Answered headings and focuses the opened row', async () => {
    const s = show(true);
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="D-1" />);
    await vi.waitFor(() => expect(text(el)).toContain('Open (1)'));
    expect(text(el)).toContain('Answered (0)');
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

  it('opens an RFC under its row as a toggle, marks the row current and closes it again', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<RfcsView api={s.api} project={P} />);
    const toggle = () => el.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await act(async () => toggle().click());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    const row = toggle().closest('li')!;
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(row.querySelector('[data-pane="detail"]')).not.toBeNull();
    expect(text(row)).toContain('Head');
    await act(async () => toggle().click());
    expect(row.querySelector('[data-pane="detail"]')).toBeNull();
    expect(row.hasAttribute('aria-current')).toBe(false);
  });

  it('shows n of total and moves focus to the first new row after Load more', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<RfcsView api={s.api} project={P} />);
    expect(text(el.querySelector('[data-testid="figure"]'))).toBe('2 of 3');
    const more = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Load more')!;
    await act(async () => more.click());
    await vi.waitFor(() => expect(text(el.querySelector('[data-testid="figure"]'))).toBe('3 of 3'));
    expect(document.activeElement?.textContent).toBe('Read RFC-3');
  });

  it('keeps the pages already loaded when a change event reloads the list', async () => {
    const s = createStubApi(handlers());
    const el = await mount(<RfcsView api={s.api} project={P} />);
    const more = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Load more')!;
    await act(async () => more.click());
    await vi.waitFor(() => expect(text(el)).toContain('RFC-3'));
    const before = s.calls.length;
    await act(async () => {
      s.emit(P, 'board');
      s.emit(P, 'board');
      await new Promise((r) => setTimeout(r, COALESCE_MS + 100));
    });
    expect(s.calls.slice(before).filter((c) => c.name === 'rfcs.list')).toHaveLength(2);
    expect(text(el)).toContain('RFC-3');
    expect(text(el.querySelector('[data-testid="figure"]'))).toBe('3 of 3');
  });

  it('shows a memory with no type without brackets, and opens it under its row', async () => {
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
  const board = (doneCount: number) =>
    createStubApi({
      'hierarchy.boardItems': (p: Record<string, unknown>) => ({
        items:
          p.state === 'done'
            ? Array.from({ length: 8 }, (_, i) => ({
                taskId: `D-${i}`,
                state: 'done',
                completedAt: `2026-01-0${i + 1}T00:00:00Z`,
              }))
            : [],
        cursor: null,
        total: p.state === 'done' ? doneCount : 0,
      }),
      'hierarchy.heldPrs': () => ({ items: [], cursor: null, total: 0 }),
    });

  it('orders the columns Failed first, collapses Done to the last 5 and says it is cut', async () => {
    const s = board(40);
    window.innerWidth = 1920;
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Done (40)'));
    const names = [...el.querySelectorAll('[aria-label="Board columns"] > section')].map((c) =>
      c.getAttribute('aria-label'),
    );
    expect(names).toEqual(['Failed', 'Held', 'In flight', 'Queued', 'Done']);
    const done = el.querySelector('section[aria-label="Done"]')!;
    expect(done.querySelectorAll('li')).toHaveLength(5);
    expect(text(done.querySelector('li'))).toContain('D-7');
    expect(text(el.querySelector('[data-testid="cut-Done"]'))).toContain('5 of 40');
  });

  it('stacks the columns below the CSS-pixel breakpoint at any zoom', async () => {
    const s = board(0);
    window.innerWidth = 1920;
    const el = await mount(<IssuesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Board columns"]')).not.toBeNull());
    const row = () => el.querySelector('[aria-label="Board columns"]')!;
    expect(row().getAttribute('data-stacked')).toBe('false');
    await act(async () => applyZoom(150));
    expect(1920 / 1.5).toBeLessThan(STACK_BELOW_CSS_PX);
    expect(row().getAttribute('data-stacked')).toBe('true');
    await act(async () => applyZoom(70));
    expect(row().getAttribute('data-stacked')).toBe('false');
    await act(async () => applyZoom(100));
    window.innerWidth = 1200;
    await act(async () => window.dispatchEvent(new Event('resize')));
    expect(row().getAttribute('data-stacked')).toBe('true');
    expect(row().getAttribute('role')).toBe('region');
    expect(row().getAttribute('tabindex')).toBe('0');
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
