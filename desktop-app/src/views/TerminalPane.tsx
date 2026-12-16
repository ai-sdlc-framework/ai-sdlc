import { useCallback, useEffect, useRef, useState } from 'react';
import type { TerminalFrame } from '@ai-sdlc/control-contract';
import { Button, ErrorState, Notice, StatusBadge } from '../design/index.js';
import type { ViewApi } from '../service.js';
import { callWrite } from './write.js';
import { createXterm, type CreateTerm } from './xterm-term.js';
import styles from './TerminalPane.module.css';

/** The most characters one input call carries (the contract's limit). */
const INPUT_CHUNK = 16 * 1024;

type State =
  | { kind: 'connecting' }
  | { kind: 'attached'; cols: number; rows: number }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'ended' }
  | { kind: 'detached' };

/**
 * The terminal of one session: xterm.js attached to the session through the service (RFC-0066
 * OQ-4). The pane never starts a shell; it shows what the service sends for the terminal it
 * opened and sends back the keys a person types. The emulator fits the pane and the session's
 * window takes that size while attached (AISDLC-1635). Detach opens the session in the Terminal app and
 * ends the attachment; the session keeps running.
 */
export function TerminalPane(props: {
  api: ViewApi;
  project: string;
  session: string;
  createTerm?: CreateTerm;
}) {
  const { api, project, session } = props;
  const createTerm = props.createTerm ?? createXterm;
  const host = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLElement>(null);
  const [state, setState] = useState<State>({ kind: 'connecting' });
  const [refusal, setRefusal] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const current = useRef<{ id: string | null; close: () => void } | null>(null);

  useEffect(() => {
    setState({ kind: 'connecting' });
    setRefusal(null);
    const el = host.current;
    if (!el) return;
    const term = createTerm();
    term.open(el);
    const size = term.fit();
    let id: string | null = null;
    let cancelled = false;
    // Output can arrive before the answer of the open call names the terminal.
    const early: TerminalFrame[] = [];
    const show = (f: TerminalFrame) => {
      if ('data' in f) term.write(f.data);
      else if (!cancelled) setState({ kind: 'ended' });
    };
    const unsubscribe = api.subscribeTerminal((f) => {
      if (id === null) early.push(f);
      else if (f.terminal === id) show(f);
    });
    // The size the service last heard about: an unchanged size sends nothing.
    let sent = { cols: size.cols, rows: size.rows };
    const send = (name: 'terminal.input' | 'terminal.resize', params: object) => {
      if (id === null) return;
      api.call(name, { terminal: id, ...params } as never, project).catch(() => undefined);
    };
    term.onData((data) => {
      for (let at = 0; at < data.length; at += INPUT_CHUNK) {
        send('terminal.input', { data: data.slice(at, at + INPUT_CHUNK) });
      }
    });
    term.onResize(({ cols, rows }) => {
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
    current.current = { id: null, close };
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
    const refit = () => void term.fit();
    window.addEventListener('resize', refit);
    let observer: ResizeObserver | undefined;
    const paneEl = pane.current;
    if (paneEl && typeof ResizeObserver !== 'undefined') {
      let last = '';
      observer = new ResizeObserver((entries) => {
        const box = entries[entries.length - 1]?.contentRect;
        if (!box) return;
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

  const detach = useCallback(async () => {
    setRefusal(null);
    const r = await callWrite(api, 'hierarchy.openTerminal', { session }, project);
    if (!r.ok) {
      // The attachment stays: nothing took its place.
      setRefusal(r.reason);
      return;
    }
    current.current?.close();
    setState({ kind: 'detached' });
  }, [api, project, session]);

  const attached = state.kind === 'attached';
  return (
    <section ref={pane} className={styles.pane} aria-label={`Terminal for ${session}`}>
      <div className={styles.head}>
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
        <Button variant="ghost" onClick={() => void detach()}>
          Detach
        </Button>
      </div>
      {refusal && <ErrorState>{refusal}</ErrorState>}
      {state.kind === 'unavailable' && (
        <div className={styles.message}>
          <ErrorState>
            <strong>The terminal is unavailable.</strong> {state.reason} Everything else works; open
            the session in the Terminal app instead.
          </ErrorState>
          <Button onClick={() => void detach()}>Detach</Button>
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
      {state.kind === 'detached' && (
        <div className={styles.message}>
          <Notice>Detached. The session keeps running in the Terminal app.</Notice>
          <Button onClick={() => setRound((n) => n + 1)}>Attach again</Button>
        </div>
      )}
      <div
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
