import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from './__test-helpers/stub-api.js';
import { App } from './App.js';
import type { ProjectRow, ServiceStore, Snapshot } from './service.js';
import type { TermLike } from './views/xterm-term.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const NAME = 'ai-sdlc-executor-1';
const OTHER = 'ai-sdlc-executor-2';
const statusRow = (name: string) => ({
  entry: { role: 'executor', name, status: 'running' },
  state: 'busy',
  attached: false,
});

const project = (id: string): ProjectRow => ({
  id,
  root: `/w/${id}`,
  available: true,
  counts: { waiting: 0, running: 0, failed: 0 },
});

function fakeTerm() {
  let resize: (s: { cols: number; rows: number }) => void = () => {};
  const state = { created: 0, disposed: 0, focused: 0, fits: 0, size: { cols: 100, rows: 30 } };
  let last = state.size;
  let typed: (d: string) => void = () => {};
  const written: string[] = [];
  let host: HTMLElement | null = null;
  const term: TermLike = {
    open: (el) => {
      host = el;
    },
    write: (d) => void written.push(d),
    onData: (l) => (typed = l),
    onResize: (l) => (resize = l),
    // Like xterm: a fit that changes the size reports it before it returns.
    fit: () => {
      state.fits += 1;
      if (state.size !== last) {
        last = state.size;
        resize(last);
      }
      return state.size;
    },
    focus: () => void (state.focused += 1),
    dispose: () => void (state.disposed += 1),
  };
  return {
    state,
    written,
    type: (d: string) => typed(d),
    host: () => host!,
    create: () => {
      state.created += 1;
      return term;
    },
  };
}

/** A return fits after the next frame. */
const nextFrame = () =>
  act(() => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 5))));

async function start(
  handlers: Record<string, (p: Record<string, unknown>) => unknown> = {},
  answered = true,
) {
  const t = fakeTerm();
  const s = createStubApi({
    'hierarchy.status': () => ({
      items: [statusRow(NAME), statusRow(OTHER)],
      cursor: null,
      total: 2,
    }),
    'terminal.open': () => ({ ok: true, terminal: 't1' }),
    'terminal.input': () => ({ ok: true }),
    'terminal.resize': () => ({ ok: true }),
    'terminal.close': () => ({ ok: true }),
    ...handlers,
  });
  let snapshot: Snapshot = {
    status: { kind: 'connecting' },
    projects: [project('alpha'), project('beta')],
  };
  const listeners = new Set<() => void>();
  const store = {
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    getSnapshot: () => snapshot,
    api: s.api,
  } as unknown as ServiceStore;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () =>
    root!.render(<App store={store} initialProject="alpha" createTerm={t.create} />),
  );
  const click = (target: Element | undefined | null) =>
    act(async () => (target as HTMLElement).click());
  const button = (text: string) =>
    [...el.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text));
  const view = async (name: string) => {
    const menu = el.querySelector('[data-pane="menu"]')!;
    await click([...menu.querySelectorAll('button')].find((b) => b.textContent?.includes(name)));
  };
  const attach = async (name: string) => {
    await vi.waitFor(() => expect(button(`Attach ${name}`)).toBeDefined());
    await click(button(`Attach ${name}`));
  };
  const terminal = () => el.querySelector('section[aria-label^="Terminal for"]');
  const calls = (name: string) => s.calls.filter((c) => c.name === name).map((c) => c.params);
  const setProjects = (projects: ProjectRow[]) =>
    act(async () => {
      snapshot = { ...snapshot, projects };
      for (const l of listeners) l();
    });
  await view('Sessions');
  await attach(NAME);
  if (answered) await vi.waitFor(() => expect(terminal()?.textContent).toContain('100 × 30'));
  return { t, s, el, click, button, view, attach, terminal, calls, setProjects };
}

describe('the attached terminal across views', () => {
  it('stays open while another view is shown, and is the same terminal after', async () => {
    const h = await start();
    const pane = h.terminal();
    await h.view('Settings');
    expect(h.terminal()).toBeNull();
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 't1', data: 'away' }));
    await h.view('Sessions');
    await vi.waitFor(() => expect(h.terminal()).toBe(pane));
    expect(h.button(`Attach ${NAME}`)!.getAttribute('aria-pressed')).toBe('true');
    expect(h.calls('terminal.open')).toHaveLength(1);
    expect(h.calls('terminal.close')).toEqual([]);
    expect(h.t.state).toMatchObject({ created: 1, disposed: 0 });
    expect(h.t.written).toEqual(['away']);
    await act(async () => h.t.type('ls'));
    expect(h.calls('terminal.input')).toEqual([{ terminal: 't1', data: 'ls' }]);
  });

  it('stays open across the waiting list and the same project', async () => {
    const h = await start();
    const pane = h.terminal();
    await h.click(h.el.querySelector('button[aria-label^="Waiting for you"]'));
    expect(h.terminal()).toBeNull();
    // With no project open the list shows names, not the rail.
    await h.click(h.button('alpha'));
    await h.view('Sessions');
    await vi.waitFor(() => expect(h.terminal()).toBe(pane));
    expect(h.calls('terminal.open')).toHaveLength(1);
    expect(h.calls('terminal.close')).toEqual([]);
  });

  it.each([
    ['the same size', { cols: 100, rows: 30 }],
    ['a new size', { cols: 90, rows: 20 }],
  ])('sends one resize with %s on returning', async (_, size) => {
    const h = await start();
    await h.view('Settings');
    h.t.state.size = size;
    const fits = h.t.state.fits;
    await act(async () => void window.dispatchEvent(new Event('resize')));
    expect(h.t.state.fits).toBe(fits);
    expect(h.calls('terminal.resize')).toEqual([]);
    await h.view('Sessions');
    await vi.waitFor(() => expect(h.terminal()).not.toBeNull());
    // A refit that comes before the emulator draws again must not send a size of its own.
    await act(async () => void window.dispatchEvent(new Event('resize')));
    await nextFrame();
    expect(h.calls('terminal.resize')).toEqual([{ terminal: 't1', ...size }]);
    expect(h.terminal()!.textContent).toContain(`${size.cols} × ${size.rows}`);
  });

  it('takes the size of the pane when the open call answers after a return', async () => {
    let release: (v: unknown) => void = () => {};
    const gate = new Promise((r) => (release = r));
    const h = await start({ 'terminal.open': () => gate }, false);
    await h.view('Settings');
    h.t.state.size = { cols: 90, rows: 20 };
    await h.view('Sessions');
    await vi.waitFor(() => expect(h.terminal()).not.toBeNull());
    await nextFrame();
    await act(async () => release({ ok: true, terminal: 't1' }));
    expect(h.calls('terminal.resize')).toEqual([{ terminal: 't1', cols: 90, rows: 20 }]);
  });

  it('sends no resize for a terminal that ended while away', async () => {
    const h = await start();
    await h.view('Settings');
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 't1', exited: true }));
    await h.view('Sessions');
    await vi.waitFor(() => expect(h.terminal()?.textContent).toContain('The terminal ended'));
    await nextFrame();
    expect(h.calls('terminal.resize')).toEqual([]);
  });

  it('ignores a pane size of nothing', async () => {
    const observers: Array<(e: Array<{ contentRect: { width: number; height: number } }>) => void> =
      [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: (typeof observers)[number]) {
          observers.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    const h = await start();
    const box = (width: number, height: number) =>
      act(async () => {
        for (const o of observers) o([{ contentRect: { width, height } }]);
      });
    await box(800, 400);
    const fits = h.t.state.fits;
    await box(0, 0);
    await box(800, 400);
    expect(h.t.state.fits).toBe(fits);
  });

  it('takes the hidden terminal out of reach of the keyboard', async () => {
    const h = await start();
    const inner = h.t.host().appendChild(document.createElement('textarea'));
    inner.focus();
    expect(document.activeElement).toBe(inner);
    await h.view('Settings');
    expect(inner.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(inner);
    inner.focus();
    expect(document.activeElement).not.toBe(inner);
    expect(h.calls('terminal.input')).toEqual([]);
  });

  it('closes once on Close after a return, and returns focus to Attach', async () => {
    const h = await start();
    await h.view('Settings');
    await h.view('Sessions');
    await vi.waitFor(() => expect(h.terminal()).not.toBeNull());
    await h.click(h.el.querySelector(`button[aria-label="Close terminal for ${NAME}"]`));
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
    expect(h.terminal()).toBeNull();
    expect(document.activeElement).toBe(h.button(`Attach ${NAME}`));
  });

  it('closes once when another session is selected', async () => {
    const h = await start();
    await h.attach(OTHER);
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
    expect(h.calls('terminal.open')).toHaveLength(2);
    expect(h.terminal()!.getAttribute('aria-label')).toBe(`Terminal for ${OTHER}`);
  });

  it.each(['Sessions', 'Settings'])('closes once on a switch of project from %s', async (from) => {
    const h = await start();
    await h.view(from);
    await h.click(h.el.querySelector('[aria-label="Projects sidebar"] button[aria-label^="beta"]'));
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
    expect(h.t.state.disposed).toBe(1);
    await h.view('Sessions');
    expect(h.terminal()).toBeNull();
  });

  it.each([
    ['its folder is gone', [{ ...project('alpha'), available: false }, project('beta')]],
    ['it leaves the list', [project('beta')]],
    ['the list empties', []],
  ])('closes once when the project is dropped because %s', async (_, projects) => {
    const h = await start();
    await h.setProjects(projects);
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
    expect(h.terminal()).toBeNull();
  });
});
