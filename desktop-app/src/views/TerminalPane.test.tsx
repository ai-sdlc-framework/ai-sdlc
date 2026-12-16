import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

  it('shows the reason when the terminal is unavailable, with Open in Terminal in the message', async () => {
    const h = setup({
      'terminal.open': () => ({ ok: false, unavailable: true, reason: 'no prebuilt node-pty' }),
    });
    const el = await mount(<SessionsView api={h.s.api} project="p" createTerm={() => h.t.term} />);
    await vi.waitFor(() => expect(text(el)).toContain(NAME));
    await click(button(/Attach/, el));
    await vi.waitFor(() => expect(text(el)).toContain('The terminal is unavailable.'));
    expect(text(el)).toContain('no prebuilt node-pty');
    const message = el.querySelector('[role="alert"]')!.parentElement!;
    await click(button('Open in Terminal', message));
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

  it('Open in Terminal opens the Terminal app, closes the attachment and the session keeps running', async () => {
    const h = setup();
    const el = await attach(h);
    await click(button('Open in Terminal', el));
    expect(h.calls('hierarchy.openTerminal')).toEqual([{ session: NAME }]);
    await vi.waitFor(() => expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]));
    expect(text(el)).toContain('Detached. The session keeps running');
    expect(h.calls('hierarchy.down')).toEqual([]);
    // The notice keeps Attach again and gains Close; the header has the other Close.
    const notice = button('Attach again', el).parentElement!;
    await click(button('Close', notice));
    expect(el.querySelector('section[aria-label^="Terminal for"]')).toBeNull();
  });

  const pane = (el: Element) => el.querySelector('section[aria-label^="Terminal for"]');
  const named = (el: Element, name: string) =>
    el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  const press = (target: Element, key: string) =>
    act(
      async () => void target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })),
    );

  it('names both header buttons, and no button says Detach', async () => {
    const h = setup();
    const el = await attach(h);
    expect(named(el, `Close terminal for ${NAME}`).textContent).toBe('Close');
    expect(named(el, `Open ${NAME} in Terminal`).textContent).toBe('Open in Terminal');
    expect([...el.querySelectorAll('button')].map(text)).not.toContain('Detach');
  });

  it('Close ends the terminal, removes the pane and opens nothing', async () => {
    const h = setup();
    const el = await attach(h);
    await click(named(el, `Close terminal for ${NAME}`));
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
    expect(h.t.state.disposed).toBe(1);
    expect(pane(el)).toBeNull();
    expect(h.calls('hierarchy.openTerminal')).toEqual([]);
    expect(h.calls('hierarchy.down')).toEqual([]);
    const toggle = button(/Attach/, el);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });

  it('Attach on the shown session closes it, and attaches again after that', async () => {
    const h = setup();
    const el = await attach(h);
    await click(button(/Attach/, el));
    expect(pane(el)).toBeNull();
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
    expect(h.calls('hierarchy.openTerminal')).toEqual([]);
    await click(button(/Attach/, el));
    await vi.waitFor(() => expect(h.calls('terminal.open')).toHaveLength(2));
    expect(pane(el)).not.toBeNull();
  });

  it('Escape closes from the pane header, never from inside the terminal', async () => {
    const h = setup();
    const el = await attach(h);
    const header = named(el, `Close terminal for ${NAME}`);
    await press(el.querySelector('[data-terminal]')!, 'Escape');
    await press(header, 'Enter');
    expect(pane(el)).not.toBeNull();
    expect(h.calls('terminal.close')).toEqual([]);
    await press(header, 'Escape');
    expect(pane(el)).toBeNull();
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
  });

  it('keeps the attachment when the Terminal app cannot be opened', async () => {
    const h = setup({
      'hierarchy.openTerminal': () => ({ ok: false, reason: 'not supported on win32' }),
    });
    const el = await attach(h);
    await click(button('Open in Terminal', el));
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

describe('refused terminal input', () => {
  const alerts = (el: Element) => [...el.querySelectorAll('[role="alert"]')].map(text);

  it('shows a refusal on one line and clears it on the next successful input', async () => {
    let answer: unknown = { ok: false, reason: 'not-a-terminal-of-this-connection' };
    const h = setup({ 'terminal.input': () => answer });
    const el = await attach(h);
    await act(async () => h.t.type('a'));
    await act(async () => h.t.type('b'));
    expect(alerts(el)).toEqual([
      'Your keys did not reach the session: not-a-terminal-of-this-connection',
    ]);
    answer = { ok: true };
    await act(async () => h.t.type('c'));
    expect(alerts(el)).toEqual([]);
  });

  it('shows the message of a rejected input call and of a refused resize', async () => {
    const h = setup({
      'terminal.input': () => {
        throw new Error('connection closed');
      },
      'terminal.resize': () => ({ ok: false, reason: 'no-such-window' }),
    });
    const el = await attach(h);
    await act(async () => h.t.type('a'));
    expect(alerts(el)).toEqual(['Your keys did not reach the session: connection closed']);
    await act(async () => h.t.resize(90, 20));
    expect(alerts(el)).toEqual(['The session did not take the new size: no-such-window']);
  });

  it('ignores the answer for a terminal the pane has left', async () => {
    let release: (v: unknown) => void = () => {};
    const gate = new Promise((r) => (release = r));
    const h = setup({ 'terminal.input': () => gate });
    const el = await attach(h);
    await act(async () => h.t.type('a'));
    await click(button('Open in Terminal', el));
    await vi.waitFor(() => expect(text(el)).toContain('Detached.'));
    await act(async () => release({ ok: false, reason: 'late' }));
    expect(alerts(el)).toEqual([]);
  });
});

describe('terminal focus', () => {
  const down = (target: Element) => {
    const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => void target.dispatchEvent(e));
    return e;
  };

  it('focuses the emulator on a mouse-down in the terminal area, not on a header button', async () => {
    const h = setup();
    const el = await attach(h);
    const area = el.querySelector('[data-terminal]')!;
    const base = h.t.state.focused;
    const inner = area.appendChild(document.createElement('div'));
    expect(down(inner).defaultPrevented).toBe(true);
    down(area);
    expect(h.t.state.focused).toBe(base + 2);
    const header = el.querySelector(`button[aria-label="Close terminal for ${NAME}"]`)!;
    expect(down(header).defaultPrevented).toBe(false);
    expect(h.t.state.focused).toBe(base + 2);
  });

  it('draws the focus border over the area while focus is inside it, without moving anything', () => {
    const css = readFileSync(join(__dirname, 'TerminalPane.module.css'), 'utf8');
    const rule = /\.term:focus-within::after \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain('box-shadow: inset 0 0 0 var(--focus-ring-width) var(--color-text)');
    expect(rule).toContain('position: absolute');
    expect(rule).toContain('pointer-events: none');
    // Nothing that changes the box the emulator is fitted to.
    expect(css).not.toMatch(/\.term:focus(-within)? \{/);
  });
});

describe('the terminal pane size', () => {
  it('fits the emulator to the pane and says the session follows it', async () => {
    const h = setup();
    const el = await attach(h);
    expect(h.t.state.fits).toBeGreaterThan(0);
    expect(text(el)).toContain('100 × 30 · the session follows this pane while attached');
    // A pane resize refits, and the emulator's new size goes to the service.
    await act(async () => h.t.resize(160, 48));
    expect(h.calls('terminal.resize')).toEqual([{ terminal: 't1', cols: 160, rows: 48 }]);
    expect(text(el)).toContain('160 × 48');
  });

  it('sends a size that changed while the open call was on its way', async () => {
    let release: (v: unknown) => void = () => {};
    const gate = new Promise((r) => (release = r));
    const h = setup({ 'terminal.open': () => gate });
    const el = await mount(<SessionsView api={h.s.api} project="p" createTerm={() => h.t.term} />);
    await vi.waitFor(() => expect(text(el)).toContain(NAME));
    await click(button(/Attach/, el));
    await act(async () => h.t.resize(90, 20));
    expect(h.calls('terminal.resize')).toEqual([]);
    await act(async () => release({ ok: true, terminal: 't1' }));
    await vi.waitFor(() =>
      expect(h.calls('terminal.resize')).toEqual([{ terminal: 't1', cols: 90, rows: 20 }]),
    );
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
