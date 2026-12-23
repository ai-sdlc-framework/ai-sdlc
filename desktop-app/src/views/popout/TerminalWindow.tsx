import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Button, ErrorState } from '../../design/index.js';
import { THEME_STORAGE_KEY, applyTheme, readStoredTheme } from '../../design/theme.js';
import { logPointerAndFocus } from '../pointer-focus-log.js';
import { createXterm, type CreateTerm } from '../xterm-term.js';
import paneStyles from '../TerminalPane.module.css';
import { CHANNEL_NAME, TERMINAL_LABEL, type ToApp, type ToWindow } from './channel.js';
import styles from './TerminalWindow.module.css';

/**
 * The terminal window (AISDLC-1652): the attached session's terminal and nothing else. It holds no
 * service connection and no token; output comes from the app window, and keys and size go back to
 * it. Closing the window returns the terminal to the Sessions view.
 */
export function TerminalWindow(props: { createTerm?: CreateTerm }) {
  const createTerm = props.createTerm ?? createXterm;
  const host = useRef<HTMLDivElement>(null);
  const focus = useRef<() => void>(() => {});
  const [session, setSession] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pinned, setPinned] = useState(true);

  // Typing happens here too, so this window records what the pane records (AISDLC-1706).
  useEffect(() => logPointerAndFocus(TERMINAL_LABEL), []);

  useEffect(() => {
    const el = host.current!;
    const term = createTerm();
    term.open(el);
    focus.current = () => term.focus();
    const channel = new BroadcastChannel(CHANNEL_NAME);
    const post = (m: ToApp) => channel.postMessage(m);
    let greeted = false;
    // Old output is drawn again: what the emulator answers to it must not reach the session.
    let replaying = true;
    term.onData((data) => {
      if (!replaying) post({ type: 'input', data });
    });
    term.onResize(({ cols, rows }) => {
      if (greeted) post({ type: 'size', cols, rows });
    });
    channel.onmessage = (e: MessageEvent<ToWindow>) => {
      const m = e.data;
      if (m.type === 'close') {
        void getCurrentWindow().close();
      } else if (m.type === 'hello') {
        if (greeted) return;
        setSession(m.session);
        setRefusal(m.refusal);
        const done = () => void (replaying = false);
        if (m.replay) term.write(m.replay, done);
        else done();
        const size = term.fit();
        greeted = true;
        post({ type: 'size', ...size });
        term.focus();
      } else if (m.type === 'data') {
        if (greeted) term.write(m.data);
      } else setRefusal(m.refusal);
    };
    const refit = () => void term.fit();
    window.addEventListener('resize', refit);
    // The theme is chosen in the app window; storage events tell this one.
    const retheme = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) applyTheme(readStoredTheme(localStorage));
    };
    window.addEventListener('storage', retheme);
    post({ type: 'ready' });
    return () => {
      window.removeEventListener('resize', refit);
      window.removeEventListener('storage', retheme);
      channel.close();
      term.dispose();
    };
  }, [createTerm]);

  const togglePin = async () => {
    const next = !pinned;
    try {
      await getCurrentWindow().setAlwaysOnTop(next);
      setPinned(next);
    } catch (e) {
      setRefusal(`The window could not be ${next ? 'pinned' : 'unpinned'}: ${String(e)}`);
    }
  };

  const name = session ?? 'Terminal';
  return (
    <main className={styles.window} aria-label={`Terminal for ${name}`}>
      <div className={styles.head}>
        <span className={paneStyles.name}>{name}</span>
        <span className={paneStyles.spacer} />
        <Button variant="ghost" aria-pressed={pinned} onClick={() => void togglePin()}>
          {pinned ? 'Pinned on top' : 'Pin on top'}
        </Button>
      </div>
      {refusal && <ErrorState>{refusal}</ErrorState>}
      <div
        onMouseDown={(e) => {
          e.preventDefault();
          focus.current();
        }}
        ref={host}
        className={paneStyles.term}
        data-terminal=""
        aria-label={`Terminal for ${name}`}
        role="group"
      />
    </main>
  );
}
