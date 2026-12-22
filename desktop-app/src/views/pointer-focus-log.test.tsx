import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { TerminalPane } from './TerminalPane.js';
import type { TermLike } from './xterm-term.js';

const plugin = vi.hoisted(() => ({
  info: vi.fn((_message: string) => Promise.resolve()),
  error: vi.fn((_message: string) => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-log', () => plugin);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const records = () => plugin.info.mock.calls.map(([message]) => message);

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  plugin.info.mockClear();
  vi.restoreAllMocks();
});

async function mountPane() {
  let type: (d: string) => void = () => {};
  const written: string[] = [];
  const term: TermLike = {
    open: () => undefined,
    write: (d) => void written.push(d),
    onData: (l) => (type = l),
    onResize: () => undefined,
    fit: () => ({ cols: 80, rows: 24 }),
    focus: () => undefined,
    dispose: () => undefined,
  };
  const s = createStubApi({
    'terminal.open': () => ({ ok: true, terminal: 't1' }),
    'terminal.input': () => ({ ok: true }),
    'terminal.close': () => ({ ok: true }),
  });
  const createTerm = () => term;
  const pane = (session: string) => (
    <TerminalPane
      api={s.api}
      project="p"
      session={session}
      createTerm={createTerm}
      shown
      onClose={() => undefined}
    />
  );
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(pane('one')));
  return {
    el,
    s,
    written,
    type: (d: string) => act(async () => type(d)),
    show: (session: string) => act(async () => root!.render(pane(session))),
  };
}

const probe = () => {
  const el = document.createElement('div');
  el.className = 'alpha beta';
  el.style.cursor = 'col-resize';
  return document.body.appendChild(el);
};

const fire = (target: EventTarget, type: string, init: MouseEventInit = {}) =>
  act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init })));
const plain = (target: EventTarget, type: string) =>
  act(async () => void target.dispatchEvent(new Event(type)));

const EVENTS = ['pointerdown', 'mousedown', 'mouseup', 'focusin', 'focusout'];

describe('the pointer and focus log', () => {
  it('writes one record per event, with element, focus, buttons, cursor and position', async () => {
    await mountPane();
    const el = probe();
    const at = { clientX: 10, clientY: 20, buttons: 1 };
    const rest =
      `target=div.alpha.beta active=body buttons=1 cursor=col-resize pointer left=10 top=20` +
      ` right=${window.innerWidth - 10} bottom=${window.innerHeight - 20}`;
    for (const type of EVENTS) {
      plugin.info.mockClear();
      await fire(el, type, at);
      expect(records()).toEqual([`terminal-diag ${type} ${rest}`]);
    }
    for (const type of ['blur', 'focus']) {
      plugin.info.mockClear();
      await plain(window, type);
      expect(records()).toEqual([
        `terminal-diag window-${type} ${rest.replace('div.alpha.beta', 'window')}`,
      ]);
    }
    // The blur of an element is not the window's.
    plugin.info.mockClear();
    await plain(el, 'blur');
    expect(records()).toEqual([]);
  });

  it('says the position is unknown before the pointer moved', async () => {
    await mountPane();
    plugin.info.mockClear();
    await plain(window, 'blur');
    expect(records()).toEqual([
      'terminal-diag window-blur target=window active=body buttons=unknown cursor=unknown pointer unknown',
    ]);
  });

  it('writes a pointer move only when the element or the cursor under it changes', async () => {
    await mountPane();
    const a = probe();
    const b = probe();
    plugin.info.mockClear();
    await fire(a, 'pointermove', { clientX: 1 });
    await fire(a, 'pointermove', { clientX: 2 });
    await fire(a, 'pointermove', { clientX: 3 });
    expect(records()).toHaveLength(1);
    await fire(b, 'pointermove');
    expect(records()).toHaveLength(2);
    b.style.cursor = 'text';
    await fire(b, 'pointermove');
    await fire(b, 'pointermove');
    expect(records()).toHaveLength(3);
    expect(records()[2]).toContain('under-pointer target=div.alpha.beta');
    expect(records()[2]).toContain('cursor=text');
  });

  it('leaves no listener and writes nothing once no pane is mounted', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    await mountPane();
    const key = ([type, listener]: unknown[]) => [type, listener] as const;
    const added = add.mock.calls.map(key);
    act(() => root!.unmount());
    root = null;
    const removed = remove.mock.calls.map(key);
    for (const [type, listener] of added) {
      expect(removed.some(([t, l]) => t === type && l === listener)).toBe(true);
    }
    plugin.info.mockClear();
    const el = probe();
    for (const type of [...EVENTS, 'pointermove']) await fire(el, type);
    await plain(window, 'blur');
    await plain(window, 'focus');
    expect(records()).toEqual([]);
  });

  it('says whether the attach came from "Attach" or "Attach again"', async () => {
    const h = await mountPane();
    const attaches = () => records().filter((r) => r.includes(' attach '));
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 't1', exited: true }));
    const again = [...h.el.querySelectorAll('button')].find(
      (b) => b.textContent === 'Attach again',
    )!;
    await act(async () => again.click());
    // Another session's "Attach" button keeps this pane mounted.
    await h.show('two');
    expect(attaches()).toEqual([
      'terminal-diag attach from="Attach"',
      'terminal-diag attach from="Attach again"',
      'terminal-diag attach from="Attach"',
    ]);
  });

  it('never writes typed keys, terminal text or the text of an element', async () => {
    const marker = 'zz-private-marker';
    const h = await mountPane();
    const box = document.body.appendChild(document.createElement('textarea'));
    box.value = marker;
    box.textContent = marker;
    box.title = marker;
    box.setAttribute('aria-label', marker);
    await act(async () => box.focus());
    box.select();
    for (const type of ['keydown', 'keypress', 'keyup']) {
      await act(
        async () => void box.dispatchEvent(new KeyboardEvent(type, { key: marker, bubbles: true })),
      );
    }
    for (const type of ['beforeinput', 'input', 'paste', 'copy', 'compositionend']) {
      await act(async () => void box.dispatchEvent(new Event(type, { bubbles: true })));
    }
    await h.type(marker);
    await act(async () => h.s.emitTerminal({ kind: 'terminal', terminal: 't1', data: marker }));
    for (const type of [...EVENTS, 'pointermove']) await fire(box, type);
    await plain(window, 'blur');
    await act(async () => box.blur());
    expect(h.written).toEqual([marker]);
    expect(records().some((r) => r.includes('target=textarea'))).toBe(true);
    expect(records().filter((r) => r.includes(marker))).toEqual([]);
  });
});
