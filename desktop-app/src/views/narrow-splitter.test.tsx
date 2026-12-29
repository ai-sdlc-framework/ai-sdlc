import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { DecisionsView } from './DecisionsView.js';
import { IssuesView } from './IssuesView.js';
import { MemoriesView } from './MemoriesView.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

beforeEach(() => localStorage.clear());
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const api = () =>
  createStubApi({
    meta: () => ({ operator: 'operator:t' }),
    'decisions.list': () => ({
      items: [
        {
          metadata: { id: 'DEC-1', createdAt: '2026-12-01T00:00:00Z' },
          spec: { summary: 'one', options: [] },
          status: { lifecycle: 'open' },
        },
      ],
      total: 1,
      nextCursor: null,
      skipped: 0,
    }),
    'memory.list': () => ({
      items: [{ file: 'a.md', name: 'a', description: 'b' }],
      total: 1,
      nextOffset: null,
    }),
  }).api;

/** Every element reports this width; the root font size is 16px. */
const width = (px: number, top = 0) =>
  vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, top, width: px } as DOMRect);

async function mount(ui: ReactElement, selector: string) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  await vi.waitFor(() => expect(el.querySelector(selector)).not.toBeNull());
  return el;
}

const VIEWS = [
  {
    name: 'Decisions',
    key: 'ai-sdlc.split.decisions',
    ui: () => <DecisionsView api={api()} project="alpha" />,
    list: '[aria-label="Open decisions list"]',
  },
  {
    name: 'Memories',
    key: 'ai-sdlc.split.memories',
    ui: () => <MemoriesView api={api()} project="alpha" />,
    list: '[aria-label="Memory files"]',
  },
];

describe.each(VIEWS)('the list divider of $name', ({ key, ui, list }) => {
  it('is absent where the window leaves no width to move between', async () => {
    // 41rem, the room of the view in a 1000px window.
    width(656);
    localStorage.setItem(key, '30');
    const el = await mount(ui(), list);
    expect(el.querySelector('[role="separator"]')).toBeNull();
    expect(el.querySelector('[data-splitter="fixed"]')).not.toBeNull();
    expect(el.querySelector('[data-splitter="fixed"]')!.hasAttribute('tabindex')).toBe(false);
  });

  it.each([
    ['200', 544],
    ['5', 240],
  ])('clamps a stored width of %s rem', async (stored, shown) => {
    width(1000);
    localStorage.setItem(key, stored);
    const el = await mount(ui(), list);
    const separator = el.querySelector('[role="separator"]')!;
    expect(Number(separator.getAttribute('aria-valuenow'))).toBe(shown);
  });
});

describe('a task chosen on the stacked board', () => {
  it('brings its detail into view', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    width(656, 900);
    const stub = createStubApi({
      'hierarchy.boardItems': (p) => ({
        items: p.state === 'queued' ? [{ taskId: 'AISDLC-1', title: 't' }] : [],
        total: p.state === 'queued' ? 1 : 0,
      }),
      'hierarchy.heldPrs': () => ({ items: [], total: 0 }),
    }).api;
    const el = await mount(<IssuesView api={stub} project="alpha" />, 'button[data-nav]');
    expect(scroll).not.toHaveBeenCalled();
    await act(async () => el.querySelector<HTMLElement>('button[data-nav]')!.click());
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });
});
