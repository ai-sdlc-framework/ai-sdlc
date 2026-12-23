import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { DecisionsView } from './DecisionsView.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'ai-sdlc.split.decisions';
let root: Root | null = null;

beforeEach(() => localStorage.clear());
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const decision = (id: string, lifecycle: string) => ({
  metadata: { id, createdAt: '2026-12-01T00:00:00Z' },
  spec: { summary: `summary of ${id}`, options: [] },
  status: { lifecycle },
});

const api = () =>
  createStubApi({
    meta: () => ({ operator: 'operator:t' }),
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
        spec: { summary: 's', body: '# Title\nthe body', options: [] },
      },
      options: [{ id: 'opt-a', description: 'first way' }],
      ledgerPath: '/x.json',
    }),
    'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.researchStatus': () => ({ state: 'ledger', decisionId: 'DEC-1', ok: true }),
    'decisions.evidence': () => ({
      status: 'ledger',
      decisionId: 'DEC-1',
      ok: true,
      claims: [],
    }),
  }).api;

async function mount(ui: ReactElement) {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}

async function view() {
  const el = await mount(<DecisionsView api={api()} project="alpha" focusId="DEC-1" />);
  await vi.waitFor(() => expect(el.querySelector('[aria-label="Body of DEC-1"]')).not.toBeNull());
  return el;
}

const separator = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="separator"]')!;
const now = (el: HTMLElement) => Number(separator(el).getAttribute('aria-valuenow'));
const list = (el: HTMLElement) =>
  (separator(el).parentElement as HTMLElement).style.getPropertyValue('--split-list');
const press = (el: HTMLElement, key: string) =>
  act(async () => {
    separator(el).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
const pointer = (el: HTMLElement, type: string, clientX = 0, button = 0) =>
  act(async () => {
    separator(el).dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, button }));
  });

describe('decision row layout', () => {
  it('stacks state, id, research and age in one column before the summary', async () => {
    const el = await view();
    const row = el.querySelector('button[data-nav]')!;
    expect(row.getAttribute('aria-label')).toBe('DEC-1 summary of DEC-1');
    const [meta, summary] = [...row.children] as HTMLElement[];
    expect(row.children).toHaveLength(2);
    expect(meta!.className).toBe('meta');
    const parts = [...meta!.children].map((c) => c.textContent);
    expect(parts.slice(0, 3)).toEqual(['open', 'DEC-1', 'researched']);
    expect(parts).toHaveLength(4);
    expect(summary!.textContent).toBe('summary of DEC-1');
  });
});

describe('list and detail splitter', () => {
  it('is a separator with its values and no stored width by default', async () => {
    const el = await view();
    const s = separator(el);
    expect(s.getAttribute('aria-orientation')).toBe('vertical');
    expect(s.getAttribute('tabindex')).toBe('0');
    expect(now(el)).toBe(540);
    expect(Number(s.getAttribute('aria-valuemin'))).toBe(240);
    expect(Number(s.getAttribute('aria-valuemax'))).toBeGreaterThan(540);
    expect(list(el)).toBe('');
  });

  it('moves with Left and Right within the clamp, restores on double click', async () => {
    const el = await view();
    await press(el, 'ArrowRight');
    expect(now(el)).toBe(556);
    await press(el, 'ArrowLeft');
    await press(el, 'ArrowLeft');
    expect(now(el)).toBe(524);
    expect(list(el)).toBe('32.75rem');
    for (let i = 0; i < 30; i++) await press(el, 'ArrowLeft');
    expect(now(el)).toBe(240);
    for (let i = 0; i < 80; i++) await press(el, 'ArrowRight');
    expect(now(el)).toBe(Number(separator(el).getAttribute('aria-valuemax')));
    await press(el, 'Enter');
    await pointer(el, 'dblclick');
    expect(now(el)).toBe(540);
    expect(list(el)).toBe('');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('follows a drag, clamped to the measured container', async () => {
    // jsdom 31 throws for a pointer id that is not active, and jsdom 27 has no method to spy on.
    const capture = Object.getOwnPropertyDescriptor(Element.prototype, 'setPointerCapture');
    Element.prototype.setPointerCapture = () => {};
    onTestFinished(() => {
      if (capture) Object.defineProperty(Element.prototype, 'setPointerCapture', capture);
      else Reflect.deleteProperty(Element.prototype, 'setPointerCapture');
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      width: 1000,
    } as DOMRect);
    const el = await view();
    expect(Number(separator(el).getAttribute('aria-valuemax'))).toBe(1000 - 456);
    await pointer(el, 'pointermove', 500);
    expect(list(el)).toBe('');
    await pointer(el, 'pointerdown', 0, 2);
    await pointer(el, 'pointermove', 500);
    expect(list(el)).toBe('');
    await pointer(el, 'pointerdown');
    expect(document.activeElement).toBe(separator(el));
    await pointer(el, 'pointermove', 500);
    expect(now(el)).toBe(400);
    await pointer(el, 'pointermove', 2000);
    expect(now(el)).toBe(544);
    await pointer(el, 'pointerup');
    await pointer(el, 'pointermove', 500);
    expect(now(el)).toBe(544);
  });

  it('remembers the width across a remount and survives a blocked store', async () => {
    const first = await view();
    await press(first, 'ArrowRight');
    expect(localStorage.getItem(KEY)).toBe('34.75');
    const again = await view();
    expect(now(again)).toBe(556);
    expect(list(again)).toBe('34.75rem');

    const fail = () => {
      throw new Error('blocked');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(fail);
    const blocked = await view();
    expect(now(blocked)).toBe(540);
    await press(blocked, 'ArrowRight');
    expect(now(blocked)).toBe(556);
  });
});

describe('detail text width', () => {
  it('lets the body and the rationale field fill the pane', async () => {
    const el = await view();
    const body = el.querySelector('[aria-label="Body of DEC-1"]')!;
    expect(body.classList).toContain('full');
    expect(body.classList).not.toContain('document');
    await act(async () => el.querySelector<HTMLElement>('[data-option="opt-a"] button')!.click());
    const field = el.querySelector('form input')!;
    expect(field.classList).toContain('rationale');
  });
});
