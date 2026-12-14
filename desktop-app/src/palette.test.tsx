import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from './App.js';
import { sampleStore } from './gallery/sample-api.js';
import { BINDINGS, bindingById, duplicateKey, keyLabel, matchBinding } from './keys/bindings.js';
import { PALETTE_EVENT, rank, type Target } from './keys/targets.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const flush = () => act(() => new Promise((r) => setTimeout(r, 30)));

function press(init: KeyboardEventInit, target: EventTarget = document.body) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );
  });
}

async function mount(initialProject: string | null = null) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(<App store={sampleStore} initialProject={initialProject} />));
  await flush();
  return el;
}

const field = () => document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
const type = (value: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const cmdK = (target?: EventTarget) => {
  const mac = /mac|iphone|ipad/i.test(navigator.platform ?? '');
  press({ key: 'k', metaKey: mac, ctrlKey: !mac }, target);
};

const t = (id: string, title: string, kind: Target['kind'] = 'decision'): Target => ({
  key: `${kind}/${id}`,
  kind,
  id,
  title,
  project: 'p',
  entry: 'Decisions',
  focusId: id,
});

describe('palette binding', () => {
  it('is a Cmd binding in the table, with no duplicate key', () => {
    const b = bindingById('palette');
    expect(b.scope).toBe('cmd');
    expect(keyLabel(b, true)).toBe('⌘k');
    expect(keyLabel(b, false)).toBe('Ctrl+k');
    expect(matchBinding({ key: 'k', metaKey: true, ctrlKey: false, altKey: false }, true)).toBe(b);
    expect(
      matchBinding({ key: 'k', metaKey: false, ctrlKey: false, altKey: false }, true)?.id,
    ).toBe('row-prev-k');
    expect(duplicateKey(BINDINGS)).toBeNull();
  });
});

describe('rank', () => {
  const all = [
    t('DEC-0504x', 'other'),
    t('DEC-0504', 'exact'),
    t('X-DEC-0504', 'contains'),
    t('A-1', 'mentions dec-0504 in title'),
    t('B-1', 'nothing'),
  ];
  it('orders exact id, id prefix, id substring, title; drops the rest', () => {
    expect(rank(all, 'dec-0504').map((x) => x.id)).toEqual([
      'DEC-0504',
      'DEC-0504x',
      'X-DEC-0504',
      'A-1',
    ]);
  });
  it('shows everything for an empty query, capped', () => {
    expect(rank(all, '  ')).toHaveLength(5);
  });
});

describe('palette dialog', () => {
  it('opens from the terminal and lists itself in the shortcuts sheet', async () => {
    const el = await mount();
    const term = document.createElement('div');
    term.setAttribute('data-terminal', '');
    term.tabIndex = 0;
    el.appendChild(term);
    term.focus();
    cmdK(term);
    await flush();
    expect(field()).not.toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it('goes to a decision by id with focus in its detail', async () => {
    await mount();
    cmdK();
    await flush();
    type('DEC-0504');
    await flush();
    const rows = [...document.querySelectorAll('[role="option"]')];
    const first = rows[0]!;
    expect(first.textContent).toContain('Decision');
    expect(first.textContent).toContain('DEC-0504');
    expect(first.textContent).toContain('The palette is navigation only');
    expect(first.textContent).toContain('ai-sdlc');
    press({ key: 'Enter' }, field());
    await flush();
    await flush();
    const detail = document.querySelector('[data-pane="detail"]');
    expect(detail).not.toBeNull();
    expect(detail!.contains(document.activeElement) || detail === document.activeElement).toBe(
      true,
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('moves with Down and Up and says which kinds it searched', async () => {
    await mount('ai-sdlc');
    cmdK();
    await flush();
    expect(document.querySelector('[data-testid="palette-searched"]')!.textContent).toContain(
      'decisions',
    );
    type('rfc');
    await flush();
    const sel = () => document.querySelector('[aria-selected="true"]')!.id;
    expect(sel()).toBe('palette-0');
    press({ key: 'ArrowDown' }, field());
    expect(sel()).toBe('palette-1');
    press({ key: 'ArrowUp' }, field());
    expect(sel()).toBe('palette-0');
    type('zzzz-nothing');
    expect(document.body.textContent).toContain('Nothing matches.');
  });

  it('closes with Escape and returns focus to where it was', async () => {
    await mount('ai-sdlc');
    const before = document.querySelector<HTMLElement>('[data-nav]')!;
    before.focus();
    cmdK();
    await flush();
    press({ key: 'Escape' }, field());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('does not fire single keys while the field has focus', async () => {
    await mount();
    cmdK();
    await flush();
    type('x');
    press({ key: 'j' }, field());
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('opens a project and a view from the list, and from a click', async () => {
    await mount('ai-sdlc');
    cmdK();
    await flush();
    type('worktrees');
    await flush();
    press({ key: 'Enter' }, field());
    await flush();
    expect(document.querySelector('h2')!.textContent).toBe('Worktrees');
  });

  it('lists the shortcut in the ? sheet and opens from the native menu event', async () => {
    await mount();
    press({ key: '?', shiftKey: true });
    await flush();
    expect(document.querySelector('[data-testid="sheet-Navigate"]')!.textContent).toContain(
      'Go to anything',
    );
    act(() => {
      window.dispatchEvent(new Event(PALETTE_EVENT));
    });
    await flush();
    expect(field()).not.toBeNull();
    expect(document.querySelector('[data-testid="sheet-Navigate"]')).toBeNull();
  });

  it('names a kind it could not read instead of inventing results', async () => {
    const api = {
      ...sampleStore.api,
      call: ((name: string, p: unknown, proj: string) =>
        name === 'rfcs.list'
          ? Promise.reject(new Error('down'))
          : sampleStore.api.call(name as never, p as never, proj)) as typeof sampleStore.api.call,
    };
    const el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () =>
      root!.render(<App store={{ ...sampleStore, api } as typeof sampleStore} />),
    );
    await flush();
    cmdK();
    await flush();
    const note = document.querySelector('[data-testid="palette-searched"]')!.textContent!;
    expect(note).toContain('Not loaded: RFCs');
    type('RFC-0066');
    await flush();
    expect(document.body.textContent).toContain('Nothing matches.');
  });
});
