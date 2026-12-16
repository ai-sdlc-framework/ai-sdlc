import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createXterm } from './xterm-term.js';

const built = vi.hoisted(
  () => [] as Array<{ options: { theme?: Record<string, string> }; disposed: boolean }>,
);
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options: Record<string, unknown>;
    disposed = false;
    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
      built.push(this as never);
    }
    loadAddon() {}
    attachCustomKeyEventHandler() {}
    open() {}
    dispose() {
      this.disposed = true;
    }
  },
}));

const css = readFileSync(resolve(process.cwd(), 'src/design/tokens.css'), 'utf8');
/** The value of a token in the block that follows the theme's marker. */
const token = (theme: 'light' | 'dark', name: string) =>
  new RegExp(`${name}:\\s*([^;]+);`).exec(css.slice(css.indexOf(`/* theme:${theme} */`)))![1];

const settle = () => new Promise((r) => setTimeout(r, 0));
const root = document.documentElement;

function openTerm() {
  const host = document.createElement('div');
  document.body.append(host);
  const term = createXterm();
  term.open(host);
  return { term, fake: built[built.length - 1]! };
}

// jsdom matches the token selectors but does not inherit custom properties; this adds that.
const computed = window.getComputedStyle.bind(window);
const inherited = (el: Element) => ({
  getPropertyValue(name: string): string {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const value = computed(e).getPropertyValue(name);
      if (value) return value;
    }
    return '';
  },
});
beforeEach(() => vi.stubGlobal('getComputedStyle', inherited));
beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
});
afterEach(() => {
  root.removeAttribute('data-theme');
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('the terminal theme', () => {
  for (const theme of ['light', 'dark'] as const) {
    it(`takes its colours from the ${theme} tokens`, () => {
      root.setAttribute('data-theme', theme);
      const { term, fake } = openTerm();
      expect(fake.options.theme).toMatchObject({
        background: token(theme, '--color-bg'),
        foreground: token(theme, '--color-text'),
        cursor: token(theme, '--color-text'),
        cursorAccent: token(theme, '--color-bg'),
        selectionBackground: token(theme, '--color-surface-selected'),
        black: token(theme, '--terminal-ansi-black'),
        brightWhite: token(theme, '--terminal-ansi-bright-white'),
      });
      expect(Object.keys(fake.options.theme!)).toHaveLength(21);
      term.dispose();
    });
  }

  it('updates the open terminal when the app theme changes, until it is disposed', async () => {
    root.setAttribute('data-theme', 'light');
    const { term, fake } = openTerm();
    root.setAttribute('data-theme', 'dark');
    await settle();
    expect(fake.options.theme!.background).toBe(token('dark', '--color-bg'));
    term.dispose();
    expect(fake.disposed).toBe(true);
    root.setAttribute('data-theme', 'light');
    await settle();
    expect(fake.options.theme!.background).toBe(token('dark', '--color-bg'));
  });

  it('follows an OS theme switch', () => {
    let listener: (() => void) | undefined;
    const removed = vi.fn();
    vi.stubGlobal('matchMedia', () => ({
      addEventListener: (_: string, l: () => void) => (listener = l),
      removeEventListener: removed,
    }));
    root.setAttribute('data-theme', 'light');
    const { term, fake } = openTerm();
    fake.options.theme = {};
    listener!();
    expect(fake.options.theme).toHaveProperty('background', token('light', '--color-bg'));
    term.dispose();
    expect(removed).toHaveBeenCalledWith('change', listener);
  });
});
