import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { createStubApi } from './__test-helpers/stub-api.js';
import { BINDINGS, ariaKeys, keyLabel, projectBinding, viewBinding } from './keys/bindings.js';
import { MENU_ENTRIES } from './menu.js';
import type { ProjectRow, ServiceStore, Snapshot } from './service.js';
import { COALESCE_MS } from './views/use-view.js';
import { ZOOM_EVENT, ZOOM_KEY, applyZoom, currentZoom } from './zoom.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  localStorage.clear();
  applyZoom(100);
});
beforeEach(() => applyZoom(100));

const decision = (id: string, lifecycle: string, createdAt?: string) => ({
  metadata: { id, ...(createdAt ? { createdAt } : {}) },
  spec: { summary: `summary of ${id}`, options: [] },
  status: { lifecycle },
});

const project = (id: string): ProjectRow => ({
  id,
  root: `/w/${id}`,
  available: true,
  counts: { waiting: 1, running: 0, failed: 0 },
});

function stub(projects: ProjectRow[], byProject: Record<string, ReturnType<typeof decision>[]>) {
  const s = createStubApi({
    'decisions.list': (_p, proj) => ({
      items: byProject[proj] ?? [],
      total: (byProject[proj] ?? []).length,
      nextCursor: null,
      skipped: 0,
    }),
    'hierarchy.boardItems': (p, proj) => ({
      items:
        p.state === 'failed' && proj === 'alpha'
          ? [
              {
                taskId: 'T-9',
                state: 'failed',
                title: 'broke',
                completedAt: '2026-01-05T00:00:00Z',
              },
            ]
          : [],
      cursor: null,
      total: 0,
    }),
    'decisions.show': (p) => ({
      found: true,
      decision: decision(String(p.decisionId), 'open'),
      options: [{ id: 'a1', description: 'first' }],
      recommendedOptionId: 'a1',
    }),
    'decisions.evidence': (p) => ({ status: 'no-ledger', decisionId: p.decisionId }),
    'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.researchStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
  });
  const snapshot: Snapshot = { status: { kind: 'connecting' }, projects };
  const store = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    api: s.api,
  } as unknown as ServiceStore;
  return { store, ...s };
}

async function mount(store: ServiceStore) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<App store={store} />));
  return el;
}

async function press(
  key: string,
  init: KeyboardEventInit = {},
  target: Element | null = document.activeElement,
) {
  await act(async () => {
    (target ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
}
/** Inside a project the list is a rail; the names show once the rail is expanded (AISDLC-1607). */
async function expandRail(el: HTMLElement) {
  await vi.waitFor(() =>
    expect(el.querySelector('[aria-label="Show project names"]')).not.toBeNull(),
  );
  await act(async () =>
    (el.querySelector('[aria-label="Show project names"]') as HTMLElement).click(),
  );
}
const active = () => document.activeElement as HTMLElement;

describe('keyboard model', () => {
  it('opens a decision beside the list with 1, j, Enter and keeps focus in the list', async () => {
    const s = stub([project('alpha')], {
      alpha: [decision('DEC-1', 'open', '2026-01-02T00:00:00Z')],
    });
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Menu of alpha"]')).not.toBeNull());
    await press('1', {}, document.body);
    await vi.waitFor(() => expect(el.textContent).toContain('summary of DEC-1'));
    expect(active().dataset.pane).toBe('list');
    await press('j');
    expect(active().getAttribute('aria-label')).toContain('DEC-1');
    expect(el.textContent).toContain('Select a decision. j k move, Enter opens.');
    await act(async () => active().click());
    await vi.waitFor(() => expect(el.textContent).toContain('No research yet.'));
    // Enter on a row opens the detail on the right; focus stays in the list.
    expect(active().dataset.pane).not.toBe('detail');
    expect(active().getAttribute('aria-label')).toContain('DEC-1');
  });

  it('keeps one tab stop per pane and moves rows with j, k, Home and End', async () => {
    const s = stub([project('alpha')], {
      alpha: [decision('A', 'open'), decision('B', 'open'), decision('C', 'open')],
    });
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.textContent).toContain('summary of C'));
    const rows = [...el.querySelectorAll<HTMLElement>('[data-pane="list"] [data-nav]')];
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    rows[0]!.focus();
    await press('j');
    expect(active()).toBe(rows[1]);
    await press('End');
    expect(active()).toBe(rows[2]);
    await press('k');
    expect(active()).toBe(rows[1]);
    await press('Home');
    expect(active()).toBe(rows[0]);
    await press('ArrowDown');
    await vi.waitFor(() => expect(rows[1]!.tabIndex).toBe(0));
    expect(rows[0]!.tabIndex).toBe(-1);
  });

  it('jumps with n to the oldest open decision across projects and wraps with a message', async () => {
    const s = stub([project('alpha'), project('beta')], {
      alpha: [decision('A-1', 'open', '2026-01-03T00:00:00Z')],
      beta: [decision('B-1', 'open', '2026-01-01T00:00:00Z')],
    });
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.textContent).toContain('Waiting for you3'));
    const home = [...el.querySelectorAll('[aria-label="Waiting for you"] li')].map(
      (l) => l.textContent,
    );
    expect(home[0]).toContain('B-1');
    expect(home[1]).toContain('A-1');
    expect(home[2]).toContain('T-9');
    await press('n', {}, document.body);
    await vi.waitFor(() => expect(el.textContent).toContain('summary of B-1'));
    expect(el.querySelector('[aria-label="Menu of beta"]')).not.toBeNull();
    await vi.waitFor(() => expect(el.querySelector('[data-pane="detail"]')).not.toBeNull());
    await press('n');
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Menu of alpha"]')).not.toBeNull());
    await press('n');
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-current="page"]')?.textContent).toContain('Tasks'),
    );
    await press('n');
    expect(el.querySelector('[data-testid="live"]')?.textContent).toContain('Back at the first');
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Menu of beta"]')).not.toBeNull());
  });

  it('says so when nothing waits', async () => {
    const s = stub([project('gamma'), project('delta')], {});
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.textContent).toContain('Nothing is waiting for you.'));
    await press('n', {}, document.body);
    expect(el.querySelector('[data-testid="live"]')?.textContent).toBe('Nothing is waiting.');
  });

  it('never fires a single key while focus is in a text field', async () => {
    const s = stub([project('alpha')], { alpha: [] });
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Menu of alpha"]')).not.toBeNull());
    await press('4', {}, document.body);
    await vi.waitFor(() => expect(el.querySelector('input')).not.toBeNull());
    const input = el.querySelector('input')!;
    input.focus();
    await press('2');
    await press('?');
    await press('j');
    expect(el.querySelector('[aria-current="page"]')?.textContent).toContain('Knowledge');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    // A Cmd key still works inside the field.
    await press('1', { ctrlKey: true });
    expect(el.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toMatch(
      /^alpha\b/,
    );
  });

  it('opens the shortcut sheet with ? and lists every binding of the table', async () => {
    const s = stub([project('alpha')], {});
    const el = await mount(s.store);
    await press('?', {}, document.body);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    for (const g of ['Navigate', 'Views', 'Projects', 'Window'])
      expect(dialog.querySelector(`[data-testid="sheet-${g}"]`), g).not.toBeNull();
    for (const b of BINDINGS) {
      expect(dialog.textContent, b.id).toContain(b.label);
      expect(dialog.textContent, b.id).toContain(keyLabel(b));
    }
    await press('Escape', {}, dialog);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(el).not.toBeNull();
  });

  it('shows each key beside its entry and carries aria-keyshortcuts', async () => {
    const s = stub([project('alpha')], {});
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Menu of alpha"]')).not.toBeNull());
    const entries = [...el.querySelectorAll('nav li button')];
    expect(entries).toHaveLength(MENU_ENTRIES.length);
    entries.forEach((b, i) => {
      // Only the first ten entries have a number key; the eleventh shows and names none.
      const key = viewBinding(i);
      expect(b.textContent).toBe(`${MENU_ENTRIES[i]}${key ? keyLabel(key) : ''}`);
      expect(b.getAttribute('aria-keyshortcuts')).toBe(key ? ariaKeys(key) : null);
    });
    await expandRail(el);
    const projectButton = el.querySelector('[aria-label="Projects"] li:nth-child(2) > button')!;
    expect(projectButton.getAttribute('aria-keyshortcuts')).toBe(ariaKeys(projectBinding(0)!));
    expect(projectButton.textContent).toContain(keyLabel(projectBinding(0)!));
  });

  it('opens the project at a position with Cmd+digit and the skip link focuses the content', async () => {
    const s = stub([project('alpha'), project('beta')], {});
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.textContent).toContain('Waiting for you'));
    await press('2', { ctrlKey: true }, document.body);
    expect(el.querySelector('[aria-label="Menu of beta"]')).not.toBeNull();
    await press('9', { ctrlKey: true });
    expect(el.querySelector('[aria-label="Menu of beta"]')).not.toBeNull();
    (el.querySelector('.skip-link') as HTMLElement).click();
    expect(active().dataset.pane).toBe('list');
    await press('Escape', { ctrlKey: true });
    expect(active().dataset.pane).toBe('list');
  });

  it('does nothing for a view key without a project, and ignores keys with other modifiers', async () => {
    const s = stub([project('alpha'), project('beta')], {});
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.textContent).toContain('Waiting for you'));
    await press('1', {}, document.body);
    expect(el.querySelector('nav')).toBeNull();
    await press('j', { altKey: true }, document.body);
    await press('z', {}, document.body);
    expect(el.querySelector('nav')).toBeNull();
  });

  it('zooms with Cmd+= Cmd+- Cmd+0 between 70% and 200% and remembers the level', async () => {
    const s = stub([project('alpha')], {});
    await mount(s.store);
    await press('=', { ctrlKey: true }, document.body);
    expect(currentZoom()).toBe(110);
    expect(document.documentElement.style.fontSize).toBe('17.6px');
    expect(localStorage.getItem(ZOOM_KEY)).toBe('110');
    for (let i = 0; i < 12; i++) await press('=', { ctrlKey: true });
    expect(currentZoom()).toBe(200);
    for (let i = 0; i < 12; i++) await press('-', { ctrlKey: true });
    expect(currentZoom()).toBe(70);
    await press('0', { ctrlKey: true });
    expect(currentZoom()).toBe(100);
    await act(async () => {
      window.dispatchEvent(new CustomEvent(ZOOM_EVENT, { detail: 'in' }));
    });
    expect(currentZoom()).toBe(110);
  });

  it('leaves zoom to the native menu inside the Tauri shell', async () => {
    const s = stub([project('alpha')], {});
    await mount(s.store);
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    try {
      await press('=', { ctrlKey: true }, document.body);
      expect(currentZoom()).toBe(100);
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    }
  });

  it('opens a project on launch when there is one, with counts that name their noun', async () => {
    const p = { ...project('alpha'), counts: { waiting: 15, running: 2, failed: 0 } };
    const s = stub([p], {});
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Menu of alpha"]')).not.toBeNull());
    await expandRail(el);
    const counts = el.querySelector('[data-testid="counts-alpha"]')!;
    // Dot-and-count chips: a zero count shows no chip, a count has its words for a screen reader.
    expect(counts.textContent).toContain('15 waiting');
    expect(counts.textContent).toContain('2 running');
    expect(counts.textContent).not.toContain('failed');
    expect(counts.querySelectorAll('[data-status]')).toHaveLength(2);
    expect(counts.querySelector('button')).toBeNull();
  });

  it('waits out the coalescing window before refreshing what waits', async () => {
    const s = stub([project('alpha'), project('beta')], { alpha: [decision('A', 'open')] });
    const el = await mount(s.store);
    await vi.waitFor(() => expect(el.textContent).toContain('Waiting for you2'));
    const before = s.calls.length;
    s.emit('alpha', 'decisions');
    s.emit('alpha', 'decisions');
    await act(async () => {
      await new Promise((r) => setTimeout(r, COALESCE_MS + 100));
    });
    expect(s.calls.length).toBeGreaterThan(before);
  });
});
