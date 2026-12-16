import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

/** The part of a terminal emulator the pane uses; tests replace it. */
export interface TermLike {
  open(host: HTMLElement): void;
  write(data: string): void;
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

/** The emulator the app uses: xterm.js with the fit addon. */
export const createXterm: CreateTerm = () => {
  const term = new Terminal({
    cursorBlink: true,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: 13,
    scrollback: 2000,
  });
  const fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  // The leave key goes to the page, not to the session: xterm ignores it and does not stop it.
  term.attachCustomKeyEventHandler((e) => !isLeaveKey(e));
  return {
    open: (host) => term.open(host),
    write: (data) => term.write(data),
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
    dispose: () => term.dispose(),
  };
};
