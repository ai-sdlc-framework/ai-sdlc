import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

/** The part of a terminal emulator the pane uses; tests replace it. */
export interface TermLike {
  open(host: HTMLElement): void;
  /** `done` is called when the emulator has read the data. */
  write(data: string, done?: () => void): void;
  onData(listener: (data: string) => void): void;
  onResize(listener: (size: { cols: number; rows: number }) => void): void;
  /** Fits the emulator to its host and returns the size it has now. */
  fit(): { cols: number; rows: number };
  focus(): void;
  dispose(): void;
}

export type CreateTerm = () => TermLike;

const FALLBACK = { cols: 80, rows: 24 };

/** True for Cmd+Escape (Ctrl+Escape elsewhere): the key that leaves the terminal. */
export function isLeaveKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'>): boolean {
  return e.key === 'Escape' && (e.metaKey || e.ctrlKey);
}

/** The design token behind each colour of the emulator (tokens.css). */
const THEME_TOKENS = {
  background: '--color-bg',
  foreground: '--color-text',
  cursor: '--color-text',
  cursorAccent: '--color-bg',
  selectionBackground: '--color-surface-selected',
  black: '--terminal-ansi-black',
  red: '--terminal-ansi-red',
  green: '--terminal-ansi-green',
  yellow: '--terminal-ansi-yellow',
  blue: '--terminal-ansi-blue',
  magenta: '--terminal-ansi-magenta',
  cyan: '--terminal-ansi-cyan',
  white: '--terminal-ansi-white',
  brightBlack: '--terminal-ansi-bright-black',
  brightRed: '--terminal-ansi-bright-red',
  brightGreen: '--terminal-ansi-bright-green',
  brightYellow: '--terminal-ansi-bright-yellow',
  brightBlue: '--terminal-ansi-bright-blue',
  brightMagenta: '--terminal-ansi-bright-magenta',
  brightCyan: '--terminal-ansi-bright-cyan',
  brightWhite: '--terminal-ansi-bright-white',
} as const satisfies Partial<Record<keyof ITheme, `--${string}`>>;

/** The emulator theme as the tokens resolve on `el`, so `data-theme` and the OS both apply. */
export function terminalTheme(el: Element): ITheme {
  const style = getComputedStyle(el);
  const theme: Record<string, string> = {};
  for (const [key, token] of Object.entries(THEME_TOKENS)) {
    const value = style.getPropertyValue(token).trim();
    if (value) theme[key] = value;
  }
  return theme;
}

/** Calls `apply` when the app theme may have changed; returns the function that stops it. */
function watchTheme(apply: () => void): () => void {
  const observer = new MutationObserver(apply);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
    subtree: true,
  });
  const os = window.matchMedia?.('(prefers-color-scheme: dark)');
  os?.addEventListener('change', apply);
  return () => {
    observer.disconnect();
    os?.removeEventListener('change', apply);
  };
}

/** The emulator the app uses: xterm.js with the fit addon. */
export const createXterm: CreateTerm = () => {
  const term = new Terminal({
    cursorBlink: true,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: 13,
    scrollback: 2000,
    // Programs pick colours for a dark terminal; this keeps their text readable on a light one.
    minimumContrastRatio: 4.5,
  });
  const fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  // The leave key goes to the page, not to the session: xterm ignores it and does not stop it.
  term.attachCustomKeyEventHandler((e) => !isLeaveKey(e));
  let unwatch = () => {};
  return {
    open: (host) => {
      const apply = () => {
        // A host that is off the page resolves no token; the root of the document still does.
        term.options.theme = terminalTheme(host.isConnected ? host : document.documentElement);
      };
      apply();
      unwatch = watchTheme(apply);
      term.open(host);
    },
    write: (data, done) => term.write(data, done),
    onData: (l) => void term.onData(l),
    onResize: (l) => void term.onResize(l),
    fit: () => {
      try {
        fitAddon.fit();
      } catch {
        // a host with no size yet keeps the current one
      }
      const { cols, rows } = term;
      return cols > 0 && rows > 0 ? { cols, rows } : FALLBACK;
    },
    focus: () => term.focus(),
    dispose: () => {
      unwatch();
      term.dispose();
    },
  };
};
