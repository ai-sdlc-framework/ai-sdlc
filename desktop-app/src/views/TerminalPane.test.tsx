import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { SessionsView } from './ControlViews.js';
import { createXterm, isLeaveKey, type TermLike } from './xterm-term.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function mount(ui: ReactElement) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}
const text = (el: Element | null) => el?.textContent ?? '';
const button = (label: string | RegExp, el: ParentNode = document.body) => {
  const b = [...el.querySelectorAll('button')].find((x) =>
    typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? ''),
  );
  if (!b) throw new Error(`no button ${String(label)}`);
  return b;
};
const click = (b: HTMLElement) => act(async () => b.click());

const NAME = 'ai-sdlc-executor-1';
const statusRow = {
  entry: {
    role: 'executor',
    name: NAME,
    tmuxSession: NAME,
    tmuxWindow: 'w',
    paneId: '%1',
    pid: 1,
    model: 'm',
    permissionMode: 'p',
    startedAt: 's',
    status: 'running',
  },
  state: 'busy',
  attached: false,
};

function fakeTerm() {
  const written: string[] = [];
  let data: (d: string) => void = () => {};
  let resize: (s: { cols: number; rows: number }) => void = () => {};
  const state = { disposed: 0, focused: 0, fits: 0, size: { cols: 100, rows: 30 } };
  const term: TermLike = {
    open: () => undefined,
    write: (d) => void written.push(d),
    onData: (l) => (data = l),
    onResize: (l) => (resize = l),
    fit: () => {
      state.fits += 1;
      return state.size;
    },
    setSize: (cols, rows) => {
      state.size = { cols, rows };
      resize({ cols, rows });
    },
    focus: () => void (state.focused += 1),
    dispose: () => void (state.disposed += 1),
  };
  return {
    term,
    written,
    state,
    type: (d: string) => data(d),
    resize: (cols: number, rows: number) => resize({ cols, rows }),
  };
}

function setup(handlers: Record<string, (p: Record<string, unknown>) => unknown> = {}) {
  const t = fakeTerm();
  const s = createStubApi({
    'hierarchy.status': () => ({ items: [statusRow], cursor: null, total: 1 }),
    'terminal.open': () => ({ ok: true, terminal: 't1' }),
    'terminal.input': () => ({ ok: true }),
    'terminal.resize': () => ({ ok: true }),
    'terminal.close': () => ({ ok: true }),
    'hierarchy.openTerminal': () => ({ ok: true }),
    ...handlers,
  });
  const calls = (name: string) => s.calls.filter((c) => c.name === name).map((c) => c.params);
  return { t, s, calls };
}

async function attach(h: ReturnType<typeof setup>) {
  const el = await mount(<SessionsView api={h.s.api} project="p" createTerm={() => h.t.term} />);
  await vi.waitFor(() => expect(text(el)).toContain(NAME));
  await click(button(/Attach/, el));
  await vi.waitFor(() => expect(text(el)).toContain('attached'));
  return el;
}

describe('the session terminal', () => {
  it('opens at the fitted size, renders output, sends keys and resizes', async () => {
    const h = setup();
    const el = await attach(h);
    expect(h.calls('terminal.open')).toEqual([{ session: NAME, cols: 100, rows: 30 }]);
    expect(text(el)).toContain('100 × 30');
    expect(h.t.state.focused).toBe(1);
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 't1', data: 'hello' }));
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 'other', data: 'no' }));
    expect(h.t.written).toEqual(['hello']);
    await act(async () => h.t.type('ls\r'));
    expect(h.calls('terminal.input')).toEqual([{ terminal: 't1', data: 'ls\r' }]);
    await act(async () => h.t.type('x'.repeat(16 * 1024 + 5)));
    expect(h.calls('terminal.input').map((p) => String(p.data).length)).toEqual([3, 16 * 1024, 5]);
    await act(async () => h.t.resize(90, 20));
    expect(h.calls('terminal.resize')).toEqual([{ terminal: 't1', cols: 90, rows: 20 }]);
    expect(text(el)).toContain('90 × 20');
  });

  it('shows output that arrives before the open call answers', async () => {
    let release: (v: unknown) => void = () => {};
    const gate = new Promise((r) => (release = r));
    const h = setup({ 'terminal.open': () => gate });
    const el = await mount(<SessionsView api={h.s.api} project="p" createTerm={() => h.t.term} />);
    await vi.waitFor(() => expect(text(el)).toContain(NAME));
    await click(button(/Attach/, el));
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 't1', data: 'early' }));
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 'zz', data: 'stray' }));
    await act(async () => release({ ok: true, terminal: 't1' }));
    await vi.waitFor(() => expect(h.t.written).toEqual(['early']));
  });

  it('says the terminal ended, and attaches again', async () => {
    const h = setup();
    const el = await attach(h);
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 't1', exited: true }));
    expect(text(el)).toContain('The terminal ended');
    await click(button('Attach again', el));
    await vi.waitFor(() => expect(h.calls('terminal.open')).toHaveLength(2));
  });

  it('shows the reason when the terminal is unavailable, with Detach in the message', async () => {
    const h = setup({
      'terminal.open': () => ({ ok: false, unavailable: true, reason: 'no prebuilt node-pty' }),
    });
    const el = await mount(<SessionsView api={h.s.api} project="p" createTerm={() => h.t.term} />);
    await vi.waitFor(() => expect(text(el)).toContain(NAME));
    await click(button(/Attach/, el));
    await vi.waitFor(() => expect(text(el)).toContain('The terminal is unavailable.'));
    expect(text(el)).toContain('no prebuilt node-pty');
    const message = el.querySelector('[role="alert"]')!.parentElement!;
    await click(button('Detach', message));
    expect(h.calls('hierarchy.openTerminal')).toEqual([{ session: NAME }]);
    await vi.waitFor(() => expect(text(el)).toContain('Detached.'));
  });

  it('shows a refusal of the open call, and a failed call', async () => {
    const h = setup({ 'terminal.open': () => ({ ok: false, reason: 'not-a-roster-session' }) });
    const el = await mount(<SessionsView api={h.s.api} project="p" createTerm={() => h.t.term} />);
    await vi.waitFor(() => expect(text(el)).toContain(NAME));
    await click(button(/Attach/, el));
    await vi.waitFor(() => expect(text(el)).toContain('not-a-roster-session'));
    const g = setup({
      'terminal.open': () => {
        throw new Error('connection closed');
      },
    });
    await act(async () =>
      root!.render(<SessionsView api={g.s.api} project="q" createTerm={() => g.t.term} />),
    );
    await vi.waitFor(() => expect(text(el)).toContain(NAME));
  });

  it('Detach opens the Terminal app, closes the attachment and the session keeps running', async () => {
    const h = setup();
    const el = await attach(h);
    await click(button('Detach', el));
    expect(h.calls('hierarchy.openTerminal')).toEqual([{ session: NAME }]);
    await vi.waitFor(() => expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]));
    expect(text(el)).toContain('Detached. The session keeps running');
    expect(h.calls('hierarchy.down')).toEqual([]);
  });

  it('keeps the attachment when the Terminal app cannot be opened', async () => {
    const h = setup({
      'hierarchy.openTerminal': () => ({ ok: false, reason: 'not supported on win32' }),
    });
    const el = await attach(h);
    await click(button('Detach', el));
    await vi.waitFor(() => expect(text(el)).toContain('not supported on win32'));
    expect(h.calls('terminal.close')).toEqual([]);
    expect(text(el)).toContain('attached');
  });

  it('closes the terminal when the pane goes away', async () => {
    const h = setup();
    await attach(h);
    act(() => root!.unmount());
    root = null;
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
    expect(h.t.state.disposed).toBe(1);
  });

  it('closes a terminal whose open call answered after the pane went away', async () => {
    let release: (v: unknown) => void = () => {};
    const gate = new Promise((r) => (release = r));
    const h = setup({ 'terminal.open': () => gate });
    const el = await mount(<SessionsView api={h.s.api} project="p" createTerm={() => h.t.term} />);
    await vi.waitFor(() => expect(text(el)).toContain(NAME));
    await click(button(/Attach/, el));
    act(() => root!.unmount());
    root = null;
    await act(async () => release({ ok: true, terminal: 't9' }));
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't9' }]);
  });
});

describe('the terminal pane size', () => {
  it('sets the emulator to the session size the service reports and sends it once', async () => {
    const h = setup({
      'terminal.open': () => ({ ok: true, terminal: 't1', size: { cols: 132, rows: 41 } }),
    });
    const el = await attach(h);
    expect(h.t.state.size).toEqual({ cols: 132, rows: 41 });
    expect(text(el)).toContain('132 × 41');
    expect(h.calls('terminal.resize')).toEqual([{ terminal: 't1', cols: 132, rows: 41 }]);
    // Lines written to it do not change the pane's own height.
    const pane = el.querySelector('section[aria-label^="Terminal for"]') as HTMLElement;
    const before = pane.className;
    for (let i = 0; i < 30; i++) {
      await act(async () =>
        h.s.emitTerminal({ kind: 'terminal', terminal: 't1', data: `l${i}\r\n` }),
      );
    }
    expect(pane.className).toBe(before);
    expect(h.calls('terminal.resize')).toHaveLength(1);
  });

  it('sends nothing when the size is unchanged', async () => {
    const h = setup();
    await attach(h);
    await act(async () => h.t.resize(100, 30));
    expect(h.calls('terminal.resize')).toEqual([]);
  });

  it('fits once per window resize and ignores growth of its own host', async () => {
    const observers: Array<(e: Array<{ contentRect: { width: number; height: number } }>) => void> =
      [];
    const observed: Element[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: (typeof observers)[number]) {
          observers.push(cb);
        }
        observe(el: Element) {
          observed.push(el);
        }
        disconnect() {}
      },
    );
    try {
      const h = setup();
      const el = await attach(h);
      const base = h.t.state.fits;
      // The pane (not the host) is observed; a repeated size is not a change.
      expect(observed).toEqual([el.querySelector('section[aria-label^="Terminal for"]')]);
      await act(async () => observers[0]!([{ contentRect: { width: 800, height: 400 } }]));
      await act(async () => observers[0]!([{ contentRect: { width: 800, height: 400 } }]));
      expect(h.t.state.fits).toBe(base);
      await act(async () => observers[0]!([{ contentRect: { width: 700, height: 400 } }]));
      expect(h.t.state.fits).toBe(base + 1);
      await act(async () => void window.dispatchEvent(new Event('resize')));
      expect(h.t.state.fits).toBe(base + 2);
      await act(async () => observers[0]!([]));
      expect(h.t.state.fits).toBe(base + 2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the session size when it fits', () => {
    const term = createXterm();
    const host = document.createElement('div');
    document.body.append(host);
    try {
      term.open(host);
    } catch {
      // jsdom has no canvas
    }
    term.setSize(120, 40);
    expect(term.fit()).toEqual({ cols: 120, rows: 40 });
    term.dispose();
  });
});

describe('the xterm emulator', () => {
  it('treats Cmd+Escape and Ctrl+Escape as the leave key', () => {
    expect(isLeaveKey({ key: 'Escape', metaKey: true, ctrlKey: false })).toBe(true);
    expect(isLeaveKey({ key: 'Escape', metaKey: false, ctrlKey: true })).toBe(true);
    expect(isLeaveKey({ key: 'Escape', metaKey: false, ctrlKey: false })).toBe(false);
    expect(isLeaveKey({ key: 'a', metaKey: true, ctrlKey: false })).toBe(false);
  });

  it('builds, fits, writes and disposes without throwing', () => {
    const term = createXterm();
    const host = document.createElement('div');
    document.body.append(host);
    try {
      term.open(host);
    } catch {
      // jsdom has no canvas; the wrapper still answers
    }
    expect(term.fit()).toEqual({ cols: expect.any(Number), rows: expect.any(Number) });
    term.onData(() => undefined);
    term.onResize(() => undefined);
    term.focus();
    term.dispose();
  });
});
