import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from './__test-helpers/stub-api.js';
import { App } from './App.js';
import type { ProjectRow, ServiceStore } from './service.js';
import { createMirror } from './views/popout/mirror.js';
import { TerminalWindow } from './views/popout/TerminalWindow.js';
import type { TermLike } from './views/xterm-term.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The core, as the two pages see it: window creation, pin and close. */
const core = vi.hoisted(() => ({
  created: [] as Array<{ label: string; options: Record<string, unknown> }>,
  fail: null as string | null,
  pin: vi.fn((_on: boolean) => Promise.resolve()),
  close: vi.fn(() => Promise.resolve()),
}));
const log = vi.hoisted(() => ({
  info: vi.fn((_message: string) => Promise.resolve()),
  error: vi.fn((_message: string) => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-log', () => log);
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  WebviewWindow: class {
    constructor(label: string, options: Record<string, unknown>) {
      core.created.push({ label, options });
    }
    once(event: string, handler: (e: { payload: unknown }) => void) {
      if ((event === 'tauri://error') === (core.fail !== null)) {
        queueMicrotask(() => handler({ payload: core.fail }));
      }
      return Promise.resolve(() => {});
    }
  },
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setAlwaysOnTop: core.pin, close: core.close }),
}));

const roots: Root[] = [];
beforeEach(() => {
  core.created.length = 0;
  core.fail = null;
  core.pin.mockClear();
  core.close.mockClear();
});
afterEach(() => {
  act(() => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = '';
});

function fakeTerm(size = { cols: 100, rows: 30 }) {
  const written: string[] = [];
  let typed: (d: string) => void = () => {};
  let resized: (s: { cols: number; rows: number }) => void = () => {};
  const term: TermLike = {
    open: () => {},
    write: (d, done) => {
      written.push(d);
      done?.();
    },
    onData: (l) => (typed = l),
    onResize: (l) => (resized = l),
    fit: () => size,
    focus: () => {},
    dispose: () => {},
  };
  return {
    written,
    type: (d: string) => typed(d),
    resize: (s: { cols: number; rows: number }) => resized(s),
    create: () => term,
  };
}

const NAME = 'ai-sdlc-executor-1';
const project: ProjectRow = {
  id: 'alpha',
  root: '/w/alpha',
  available: true,
  counts: { waiting: 0, running: 0, failed: 0 },
};

async function mount(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () => root.render(node));
  return el;
}

/** Messages of a BroadcastChannel arrive on a later turn. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));

async function start() {
  const pane = fakeTerm();
  const s = createStubApi({
    'hierarchy.status': () => ({
      items: [
        {
          entry: { role: 'executor', name: NAME, status: 'running' },
          state: 'busy',
          attached: false,
        },
      ],
      cursor: null,
      total: 1,
    }),
    'terminal.open': () => ({ ok: true, terminal: 't1' }),
    'terminal.input': () => ({ ok: true }),
    'terminal.resize': () => ({ ok: true }),
    'terminal.close': () => ({ ok: true }),
  });
  const snapshot = { status: { kind: 'connecting' }, projects: [project] };
  const store = {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    api: s.api,
  } as unknown as ServiceStore;
  const app = await mount(<App store={store} initialProject="alpha" createTerm={pane.create} />);
  const click = (target: Element | undefined | null) =>
    act(async () => (target as HTMLElement).click());
  const button = (text: string, el = app) =>
    [...el.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text));
  const view = async (name: string) =>
    click(
      [...app.querySelectorAll('[data-pane="menu"] button')].find((b) =>
        b.textContent?.includes(name),
      ),
    );
  await view('Sessions');
  await vi.waitFor(() => expect(button(`Attach ${NAME}`)).toBeDefined());
  await click(button(`Attach ${NAME}`));
  await vi.waitFor(() => expect(button('Pop out')).toBeDefined());
  const calls = (name: string) => s.calls.filter((c) => c.name === name).map((c) => c.params);
  const section = () => app.querySelector(`section[aria-label="Terminal for ${NAME}"]`);
  const output = (data: string) =>
    act(async () => s.emitTerminal({ kind: 'terminal', terminal: 't1', data }));
  const popOut = async () => {
    await click(button('Pop out'));
    const screen = fakeTerm({ cols: 90, rows: 25 });
    const el = await mount(<TerminalWindow createTerm={screen.create} />);
    await settle();
    return { screen, el };
  };
  return { s, app, pane, click, button, view, calls, section, output, popOut };
}

describe('the terminal in its own window', () => {
  it('opens the terminal window on top and takes over the attachment', async () => {
    const h = await start();
    await h.output('before ');
    const { screen, el } = await h.popOut();
    expect(core.created).toEqual([
      {
        label: 'terminal',
        options: expect.objectContaining({
          alwaysOnTop: true,
          title: `${NAME} - AI-SDLC terminal`,
          url: 'index.html?window=terminal',
          width: 900,
          height: 560,
          resizable: true,
        }),
      },
    ]);
    expect(h.app.textContent).toContain('Open in its own window');
    expect(h.section()).toBeNull();
    await h.output('after');
    await settle();
    expect(screen.written).toEqual(['before ', 'after']);
    expect(el.textContent).toContain(NAME);
    await act(async () => screen.type('ls'));
    await act(async () => h.pane.type('a reply of the hidden emulator'));
    await act(async () => screen.resize({ cols: 70, rows: 20 }));
    await settle();
    expect(h.calls('terminal.input')).toEqual([{ terminal: 't1', data: 'ls' }]);
    expect(h.calls('terminal.resize')).toEqual([
      { terminal: 't1', cols: 90, rows: 25 },
      { terminal: 't1', cols: 70, rows: 20 },
    ]);
    expect(h.calls('terminal.open')).toHaveLength(1);
  });

  it('takes keys while the app window shows another view', async () => {
    const h = await start();
    const { screen } = await h.popOut();
    await h.view('Settings');
    await act(async () => screen.type('pwd'));
    await settle();
    expect(h.calls('terminal.input')).toEqual([{ terminal: 't1', data: 'pwd' }]);
    expect(h.calls('terminal.close')).toEqual([]);
  });

  it.each(['Bring back', 'closing the window'])(
    'returns to the Sessions pane on %s, still attached',
    async (how) => {
      const h = await start();
      const { screen } = await h.popOut();
      if (how === 'Bring back') {
        await h.click(h.button('Bring back'));
        await settle();
        expect(core.close).toHaveBeenCalled();
      } else {
        await act(async () => void window.dispatchEvent(new Event('ai-sdlc-terminal-closed')));
      }
      await vi.waitFor(() => expect(h.section()?.textContent).toContain('attached'));
      expect(h.app.textContent).not.toContain('Open in its own window');
      await act(() => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 5))));
      expect(h.calls('terminal.resize').at(-1)).toEqual({ terminal: 't1', cols: 100, rows: 30 });
      await act(async () => h.pane.type('x'));
      expect(h.calls('terminal.input')).toEqual([{ terminal: 't1', data: 'x' }]);
      await act(async () => screen.type('late'));
      await settle();
      expect(h.calls('terminal.input')).toHaveLength(1);
      expect(h.calls('terminal.open')).toHaveLength(1);
      expect(h.calls('terminal.close')).toEqual([]);
    },
  );

  it('closes the window when the session is detached', async () => {
    const h = await start();
    await h.popOut();
    await h.click(h.button(`Attach ${NAME}`));
    await settle();
    expect(core.close).toHaveBeenCalled();
    expect(h.calls('terminal.close')).toEqual([{ terminal: 't1' }]);
  });

  it('returns to the pane when the terminal ends', async () => {
    const h = await start();
    await h.popOut();
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 't1', exited: true }));
    await settle();
    expect(core.close).toHaveBeenCalled();
    await vi.waitFor(() => expect(h.section()?.textContent).toContain('The terminal ended'));
  });

  it('shows in the window what the service refused', async () => {
    const h = await start();
    const { screen, el } = await h.popOut();
    h.s.api.call = () => Promise.resolve({ ok: false, reason: 'not yours' }) as never;
    await act(async () => screen.type('a'));
    await settle();
    await settle();
    expect(el.textContent).toContain('Your keys did not reach the session: not yours');
  });

  it('keeps the pane and says why when the window cannot be created', async () => {
    const h = await start();
    core.fail = 'not allowed';
    await h.click(h.button('Pop out'));
    await vi.waitFor(() =>
      expect(h.section()?.textContent).toContain('The window could not be opened: not allowed'),
    );
    expect(h.calls('terminal.close')).toEqual([]);
  });

  it('pins and unpins the window', async () => {
    const h = await start();
    const { el } = await h.popOut();
    const pin = () => el.querySelector('button[aria-pressed]') as HTMLButtonElement;
    expect(pin().getAttribute('aria-pressed')).toBe('true');
    await h.click(pin());
    expect(core.pin).toHaveBeenLastCalledWith(false);
    expect(pin().getAttribute('aria-pressed')).toBe('false');
    await h.click(pin());
    expect(core.pin).toHaveBeenLastCalledWith(true);
    core.pin.mockRejectedValueOnce(new Error('denied'));
    await h.click(pin());
    expect(el.textContent).toContain('could not be unpinned');
    expect(pin().getAttribute('aria-pressed')).toBe('true');
  });

  it('follows the theme chosen in the app window', async () => {
    await mount(<TerminalWindow createTerm={fakeTerm().create} />);
    localStorage.setItem('ai-sdlc.theme', 'dark');
    await act(
      async () => void window.dispatchEvent(new StorageEvent('storage', { key: 'ai-sdlc.theme' })),
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    localStorage.removeItem('ai-sdlc.theme');
    document.documentElement.removeAttribute('data-theme');
  });

  it('tells a window nobody asked for to close', async () => {
    const mirror = createMirror();
    const stop = mirror.listen();
    await mount(<TerminalWindow createTerm={fakeTerm().create} />);
    await settle();
    expect(core.close).toHaveBeenCalled();
    stop();
  });

  it('keeps the first output and only the latest of a long session', async () => {
    const mirror = createMirror();
    const stop = mirror.listen();
    const term = mirror.wrap(fakeTerm().create)();
    term.write('H'.repeat(4096));
    for (let i = 0; i < 10; i++) term.write(String(i).repeat(100_000));
    mirror.popOut(NAME);
    const screen = fakeTerm();
    await mount(<TerminalWindow createTerm={screen.create} />);
    await settle();
    expect(screen.written[0]!.startsWith('HHHH')).toBe(true);
    expect(screen.written[0]!.length).toBeLessThan(600_000);
    expect(screen.written[0]!.endsWith('9')).toBe(true);
    stop();
  });
});

describe('the records of the terminal window (AISDLC-1706)', () => {
  it('names the window in pointer and focus records and puts no typed text in them', async () => {
    log.info.mockClear();
    const t = fakeTerm();
    const el = await mount(<TerminalWindow createTerm={t.create} />);
    const host = el.querySelector('[data-terminal]')!;
    const input = host.appendChild(document.createElement('textarea'));
    await act(async () => {
      host.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      input.focus();
      input.value = 'secret-marker';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }));
      input.dispatchEvent(new InputEvent('input', { data: 'secret-marker', bubbles: true }));
      t.type('secret-marker');
      window.dispatchEvent(new FocusEvent('blur'));
    });
    const records = log.info.mock.calls.map(([message]) => message);
    for (const event of ['mousedown', 'focusin', 'window-blur']) {
      expect(records.some((r) => r.startsWith(`terminal-diag window=terminal ${event} `))).toBe(
        true,
      );
    }
    expect(records.join('\n')).not.toContain('secret-marker');
    expect(records.join('\n')).not.toContain('keydown');
  });
});
