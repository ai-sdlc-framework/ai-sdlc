import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from './__test-helpers/stub-api.js';
import { App } from './App.js';
import { isMac } from './keys/bindings.js';
import type { ProjectRow, ServiceStore, Snapshot } from './service.js';
import { SESSIONS_POLL_MS } from './views/ControlViews.js';
import type { TermLike } from './views/xterm-term.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const row = (role: string, name: string, state = 'busy') => ({
  entry: { role, name, status: 'running' },
  state,
  attached: false,
});

// The service answers in an order of its own.
const ROWS = [
  row('executor', 'executor-10'),
  row('executor', 'executor-2', 'idle'),
  row('executor', 'executor-3', 'gone'),
  row('operator-dispatch', 'dispatch', 'starting'),
  row('planner', 'planner', 'unknown'),
];
const RUNNING = ['planner', 'dispatch', 'executor-2', 'executor-10'];

const project = (id: string, available = true): ProjectRow => ({
  id,
  root: `/w/${id}`,
  available,
  counts: { waiting: 0, running: 0, failed: 0 },
});

const term: TermLike = {
  open: () => {},
  write: () => {},
  onData: () => {},
  onResize: () => {},
  fit: () => ({ cols: 80, rows: 24 }),
  focus: () => {},
  dispose: () => {},
};

async function mount(projects = [project('alpha'), project('beta')]) {
  const s = createStubApi({
    'hierarchy.status': (_p, proj) => ({
      items: proj === 'alpha' ? ROWS : [row('planner', 'beta-planner')],
      cursor: null,
      total: 0,
    }),
    'terminal.open': () => ({ ok: true, terminal: 't1' }),
    'terminal.input': () => ({ ok: true }),
    'terminal.resize': () => ({ ok: true }),
    'terminal.close': () => ({ ok: true }),
  });
  const snapshot: Snapshot = { status: { kind: 'connecting' }, projects };
  const store = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    api: s.api,
  } as unknown as ServiceStore;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () =>
    root!.render(<App store={store} initialProject="alpha" createTerm={() => term} />),
  );
  const menu = () => el.querySelector('[data-pane="menu"]')!;
  const shortcuts = () => [
    ...menu().querySelectorAll<HTMLButtonElement>('[aria-label="Running sessions"] button'),
  ];
  const click = (target: Element | undefined | null) =>
    act(async () => (target as HTMLElement).click());
  const terminal = () => el.querySelector('section[aria-label^="Terminal for"]');
  const calls = (name: string) => s.calls.filter((c) => c.name === name);
  return { el, menu, shortcuts, click, terminal, calls };
}

const key = async (target: Element, k: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }),
    );
  });

describe('shortcuts to the running sessions', () => {
  it('lists planner, dispatch and the executors under Sessions, without a stopped one', async () => {
    const h = await mount();
    await vi.waitFor(() => expect(h.shortcuts()).toHaveLength(4));
    expect(h.shortcuts().map((b) => b.textContent)).toEqual(RUNNING);
    const parent = h.menu().querySelector('[aria-label="Running sessions"]')!.parentElement!;
    expect(parent.querySelector('button')!.textContent).toContain('Sessions');
  });

  it('shows the session attached, and keeps it attached on a second click', async () => {
    const h = await mount();
    await vi.waitFor(() => expect(h.shortcuts()).toHaveLength(4));
    await h.click(h.shortcuts()[2]);
    await vi.waitFor(() =>
      expect(h.terminal()?.getAttribute('aria-label')).toBe('Terminal for executor-2'),
    );
    expect(h.shortcuts()[2]!.getAttribute('aria-current')).toBe('true');
    await h.click(h.shortcuts()[2]);
    expect(h.terminal()?.getAttribute('aria-label')).toBe('Terminal for executor-2');
    expect(h.calls('terminal.open')).toHaveLength(1);
    expect(h.calls('terminal.close')).toEqual([]);
  });

  it('reads the status once per interval for the menu and the Sessions view together', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const h = await mount();
    await vi.waitFor(() => expect(h.shortcuts()).toHaveLength(4));
    await h.click(h.shortcuts()[0]);
    await vi.waitFor(() => expect(h.el.querySelector('table')).not.toBeNull());
    const before = h.calls('hierarchy.status').length;
    await act(async () => void vi.advanceTimersByTime(SESSIONS_POLL_MS));
    expect(h.calls('hierarchy.status')).toHaveLength(before + 1);
  });

  it('is reached from the keyboard by the arrows of the menu', async () => {
    const h = await mount();
    await vi.waitFor(() => expect(h.shortcuts()).toHaveLength(4));
    const sessions = h.shortcuts()[0]!.closest('ul')!.parentElement!.querySelector('button')!;
    await act(async () => sessions.focus());
    for (const name of RUNNING) {
      await key(document.activeElement!, 'ArrowDown');
      expect(document.activeElement!.textContent).toBe(name);
    }
  });

  it('is reached from Go to anything, in another project too', async () => {
    const h = await mount();
    await key(document.body, 'k', isMac() ? { metaKey: true } : { ctrlKey: true });
    const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    const sessions = () => options().filter((o) => o.textContent?.startsWith('Session'));
    await vi.waitFor(() => expect(sessions()).toHaveLength(5));
    expect(document.body.textContent).not.toContain('executor-3');
    await h.click(sessions().find((o) => o.textContent?.includes('beta-planner')));
    await vi.waitFor(() =>
      expect(h.terminal()?.getAttribute('aria-label')).toBe('Terminal for beta-planner'),
    );
    expect(h.menu().getAttribute('aria-label')).toBe('Menu of beta');
  });

  it('reads no status of a project that is not available', async () => {
    const h = await mount([project('alpha', false)]);
    expect(h.shortcuts()).toEqual([]);
    expect(h.calls('hierarchy.status')).toEqual([]);
  });
});
