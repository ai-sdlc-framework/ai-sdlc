import { useCallback, useEffect, useRef, useState } from 'react';
import type { TerminalFrame } from '@ai-sdlc/control-contract';
import { Button, ErrorState, Notice, StatusBadge } from '../design/index.js';
import { logInfo } from '../logging.js';
import type { ViewApi } from '../service.js';
import { DIAG_PREFIX, logPointerAndFocus } from './pointer-focus-log.js';
import { callWrite } from './write.js';
import { createXterm, type CreateTerm } from './xterm-term.js';
import styles from './TerminalPane.module.css';

/** The most characters one input call carries (the contract's limit). */
const INPUT_CHUNK = 16 * 1024;

const SEND_REFUSED = {
  'terminal.input': 'Your keys did not reach the session',
  'terminal.resize': 'The session did not take the new size',
} as const;

type State =
  | { kind: 'connecting' }
  | { kind: 'attached'; cols: number; rows: number }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'ended' }
  | { kind: 'moved' };

/**
 * The terminal of one session: xterm.js attached to the session through the service (RFC-0066
 * OQ-4). The pane never starts a shell; it shows what the service sends for the terminal it
 * opened and sends back the keys a person types. The emulator fits the pane and the session's
 * window takes that size while attached (AISDLC-1635). Close ends the attachment and removes the
 * pane (`onClose`; unmounting closes the terminal). The pane stays mounted while another view is
 * shown (`attached-terminal.tsx`). Open in Terminal opens the session in the
 * Terminal app and ends the attachment. The session keeps running either way. Pop out asks the
 * holder to show the terminal in its own window; the attachment stays here (AISDLC-1652).
 */
export function TerminalPane(props: {
  api: ViewApi;
  project: string;
  session: string;
  createTerm?: CreateTerm;
  /** False while another view is shown: the terminal stays open and keeps its size. */
  shown: boolean;
  onClose: () => void;
  /** True while the terminal is in its own window. */
  popped?: boolean;
  onPopOut?: () => void;
  onBringBack?: () => void;
  /** Why the window could not be opened. */
  popError?: string | null;
  /** Hears what the service refused, so the terminal window can say it too. */
  onRefusal?: (text: string | null) => void;
}) {
  const { api, project, session, shown, onClose } = props;
  // Set while the pane is off the page, and until it has taken its size again: no other refit.
  const parked = useRef(!shown);
  const wasShown = useRef(shown);
  if (!shown) parked.current = true;
  const createTerm = props.createTerm ?? createXterm;
  const host = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLElement>(null);
  const [state, setState] = useState<State>({ kind: 'connecting' });
  const [refusal, setRefusal] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const current = useRef<{ close: () => void; focus: () => void; reshow: () => void } | null>(null);

  // Pointer and focus records for as long as the pane is mounted, shown or not (AISDLC-1683).
  useEffect(() => logPointerAndFocus(), []);

  // Only "Attach again" raises the round; anything else that attaches came from "Attach".
  const loggedRound = useRef(round);

  useEffect(() => {
    const from = loggedRound.current === round ? 'Attach' : 'Attach again';
    loggedRound.current = round;
    logInfo(`${DIAG_PREFIX} attach from="${from}"`);
    setState({ kind: 'connecting' });
    setRefusal(null);
    const el = host.current;
    if (!el) return;
    const term = createTerm();
    term.open(el);
    const size = term.fit();
    let id: string | null = null;
    let cancelled = false;
    let ended = false;
    // True while `reshow` fits: it sends the size itself, once.
    let reshowing = false;
    // Output can arrive before the answer of the open call names the terminal.
    const early: TerminalFrame[] = [];
    const show = (f: TerminalFrame) => {
      if ('data' in f) term.write(f.data);
      else if (!cancelled) {
        ended = true;
        setState({ kind: 'ended' });
      }
    };
    const unsubscribe = api.subscribeTerminal((f) => {
      if (id === null) early.push(f);
      else if (f.terminal === id) show(f);
    });
    // The size the service last heard about: an unchanged size sends nothing.
    let sent = { cols: size.cols, rows: size.rows };
    const send = (name: 'terminal.input' | 'terminal.resize', params: object) => {
      const to = id;
      if (to === null) return;
      void callWrite(api, name, { terminal: to, ...params } as never, project).then((r) => {
        // An answer for a terminal the pane has left says nothing about the current one.
        if (id !== to) return;
        if (!r.ok) setRefusal(`${SEND_REFUSED[name]}: ${r.reason}`);
        else if (name === 'terminal.input') setRefusal(null);
      });
    };
    term.onData((data) => {
      for (let at = 0; at < data.length; at += INPUT_CHUNK) {
        send('terminal.input', { data: data.slice(at, at + INPUT_CHUNK) });
      }
    });
    term.onResize(({ cols, rows }) => {
      if (reshowing) return;
      if (cols !== sent.cols || rows !== sent.rows) {
        sent = { cols, rows };
        send('terminal.resize', { cols, rows });
      }
      setState((s) => (s.kind === 'attached' ? { kind: 'attached', cols, rows } : s));
    });
    const close = () => {
      const was = id;
      id = null;
      if (was !== null)
        api.call('terminal.close', { terminal: was }, project).catch(() => undefined);
    };
    const reshow = () => {
      parked.current = false;
      if (ended) return;
      reshowing = true;
      const { cols, rows } = term.fit();
      reshowing = false;
      sent = { cols, rows };
      send('terminal.resize', sent);
      setState((s) => (s.kind === 'attached' ? { kind: 'attached', cols, rows } : s));
    };
    current.current = { close, focus: () => term.focus(), reshow };
    api
      .call('terminal.open', { session, cols: size.cols, rows: size.rows }, project)
      .then((r) => {
        if (cancelled) {
          if (r.ok) {
            api.call('terminal.close', { terminal: r.terminal }, project).catch(() => undefined);
          }
          return;
        }
        if (r.ok) {
          id = r.terminal;
          setState({ kind: 'attached', ...sent });
          // A resize while the open call was on its way had no terminal to go to.
          if (sent.cols !== size.cols || sent.rows !== size.rows) send('terminal.resize', sent);
          for (const f of early.splice(0)) if (f.terminal === id) show(f);
          term.focus();
        } else if ('unavailable' in r) {
          setState({ kind: 'unavailable', reason: r.reason });
        } else {
          setState({ kind: 'refused', reason: r.reason });
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setState({ kind: 'refused', reason: e instanceof Error ? e.message : String(e) });
        }
      });
    // Refit when the window, the split or the sidebar changes the pane's size. The pane is
    // observed, never the host: the emulator's own output must not drive a refit (growth loop).
    // A pane that is off the page has no size to fit to.
    const refit = () => {
      if (!parked.current) term.fit();
    };
    window.addEventListener('resize', refit);
    let observer: ResizeObserver | undefined;
    const paneEl = pane.current;
    if (paneEl && typeof ResizeObserver !== 'undefined') {
      let last = '';
      observer = new ResizeObserver((entries) => {
        const box = entries[entries.length - 1]?.contentRect;
        // 0 by 0 is a pane off the page: it is not a size to remember or to fit.
        if (!box || (box.width === 0 && box.height === 0)) return;
        const key = `${Math.round(box.width)}x${Math.round(box.height)}`;
        if (key === last) return;
        const first = last === '';
        last = key;
        if (!first) refit();
      });
      observer.observe(paneEl);
    }
    return () => {
      cancelled = true;
      window.removeEventListener('resize', refit);
      observer?.disconnect();
      unsubscribe();
      close();
      current.current = null;
      term.dispose();
    };
  }, [api, project, session, createTerm, round]);

  const { popped, onBringBack, onRefusal } = props;
  useEffect(() => onRefusal?.(refusal), [refusal, onRefusal]);
  // A terminal that ended or failed has its message and buttons here, not in the window.
  useEffect(() => {
    if (popped && state.kind !== 'attached' && state.kind !== 'connecting') onBringBack?.();
  }, [popped, state.kind, onBringBack]);

  // Back on the page: the session takes the pane's size again.
  useEffect(() => {
    const back = shown && !wasShown.current;
    wasShown.current = shown;
    if (!back) return;
    // The emulator draws again from the next frame; a fit before that loses the last lines.
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => current.current?.reshow());
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [shown]);

  const openInTerminal = useCallback(async () => {
    setRefusal(null);
    const r = await callWrite(api, 'hierarchy.openTerminal', { session }, project);
    if (!r.ok) {
      // The attachment stays: nothing took its place.
      setRefusal(r.reason);
      return;
    }
    current.current?.close();
    setState({ kind: 'moved' });
  }, [api, project, session]);

  const attached = state.kind === 'attached';
  const closeButton = (variant: 'ghost' | 'secondary') => (
    <Button variant={variant} aria-label={`Close terminal for ${session}`} onClick={onClose}>
      Close
    </Button>
  );
  const openButton = (variant: 'ghost' | 'secondary') => (
    <Button
      variant={variant}
      aria-label={`Open ${session} in Terminal`}
      onClick={() => void openInTerminal()}
    >
      Open in Terminal
    </Button>
  );
  return (
    <section ref={pane} className={styles.pane} aria-label={`Terminal for ${session}`}>
      {/* Escape closes from the header only: inside the terminal it belongs to the agent. */}
      <div
        className={styles.head}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.defaultPrevented) return;
          e.preventDefault();
          onClose();
        }}
      >
        <span className={styles.name}>{session}</span>
        {attached ? (
          <StatusBadge status="done">attached</StatusBadge>
        ) : (
          <StatusBadge status="failed">not attached</StatusBadge>
        )}
        <span className={styles.muted}>
          {attached
            ? `${state.cols} × ${state.rows} · the session follows this pane while attached`
            : ''}
        </span>
        <span className={styles.spacer} />
        {attached && props.onPopOut && (
          <Button
            variant="ghost"
            aria-label={`Pop out the terminal for ${session}`}
            onClick={props.onPopOut}
          >
            Pop out
          </Button>
        )}
        {openButton('ghost')}
        {closeButton('ghost')}
      </div>
      {refusal && <ErrorState>{refusal}</ErrorState>}
      {props.popError && <ErrorState>The window could not be opened: {props.popError}</ErrorState>}
      {state.kind === 'unavailable' && (
        <div className={styles.message}>
          <ErrorState>
            <strong>The terminal is unavailable.</strong> {state.reason} Everything else works; open
            the session in the Terminal app instead.
          </ErrorState>
          {openButton('secondary')}
        </div>
      )}
      {state.kind === 'refused' && (
        <div className={styles.message}>
          <ErrorState>The terminal could not be opened: {state.reason}</ErrorState>
        </div>
      )}
      {state.kind === 'ended' && (
        <div className={styles.message}>
          <Notice>The terminal ended. The session keeps running.</Notice>
          <Button onClick={() => setRound((n) => n + 1)}>Attach again</Button>
        </div>
      )}
      {state.kind === 'moved' && (
        <div className={styles.message}>
          <Notice>Detached. The session keeps running in the Terminal app.</Notice>
          <Button onClick={() => setRound((n) => n + 1)}>Attach again</Button>
          {closeButton('secondary')}
        </div>
      )}
      {/* A click anywhere in the terminal area gives the keyboard back to the emulator. */}
      <div
        onMouseDown={(e) => {
          // Without this the browser's own mouse-down takes the focus away again.
          e.preventDefault();
          current.current?.focus();
        }}
        ref={host}
        className={styles.term}
        data-terminal=""
        hidden={state.kind !== 'connecting' && state.kind !== 'attached'}
        aria-label={`Terminal for ${session}`}
        role="group"
      />
    </section>
  );
}
