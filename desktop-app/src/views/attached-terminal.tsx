import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { ViewApi } from '../service.js';
import { TerminalPane } from './TerminalPane.js';
import { WINDOW_CLOSED_EVENT } from './popout/channel.js';
import { createMirror } from './popout/mirror.js';
import { openTerminalWindow } from './popout/open-window.js';
import styles from './ControlViews.module.css';
import { createXterm, type CreateTerm } from './xterm-term.js';

interface Holder {
  attached: { project: string; session: string } | null;
  /** Attaches the session, or closes the pane when it is the attached one. */
  toggle: (project: string, session: string) => void;
  /** Where the pane is shown; the returned function takes it off the page again. */
  slot: (el: HTMLElement | null) => void | (() => void);
  /** True while the attached terminal is in its own window (AISDLC-1652). */
  popped: boolean;
  /** Returns the terminal from its window to the pane; it stays attached. */
  bringBack: () => void;
}

const HolderContext = createContext<Holder | null>(null);

/** The holder above, or null for a view that is on its own (the gallery). */
export const useAttachedTerminal = (): Holder | null => useContext(HolderContext);

/** The attribute of a session's Attach button: focus returns to it when the pane closes. */
export const ATTACH_ATTRIBUTE = 'data-attach';

/**
 * Holds the attached session above the view switch (AISDLC-1650). The pane is rendered into a node
 * of its own, which the Sessions view puts on the page. Another view takes the node off the page,
 * so the terminal stays open and out of reach of the keyboard. `keeps` says whether the attachment
 * of a project outlives what is open now; when it does not, the terminal closes.
 *
 * Pop out (AISDLC-1652) moves what is seen and typed into a second window. The pane stays mounted
 * off the page and keeps the one attachment, so nothing is opened or closed on the way.
 */
export function AttachedTerminal(props: {
  api: ViewApi;
  keeps: (project: string) => boolean;
  createTerm?: CreateTerm;
  children: ReactNode;
}) {
  const [attached, setAttached] = useState<Holder['attached']>(null);
  const [shown, setShown] = useState(false);
  const [node] = useState(() => {
    const el = document.createElement('div');
    el.className = styles.slot!;
    return el;
  });
  const [popped, setPopped] = useState(false);
  const [popError, setPopError] = useState<string | null>(null);
  const [mirror] = useState(createMirror);
  const base = props.createTerm ?? createXterm;
  const createTerm = useMemo(() => mirror.wrap(base), [mirror, base]);
  const bringBack = useCallback(() => {
    mirror.bringBack();
    setPopped(false);
  }, [mirror]);
  useEffect(() => mirror.listen(), [mirror]);
  useEffect(() => {
    window.addEventListener(WINDOW_CLOSED_EVENT, bringBack);
    return () => window.removeEventListener(WINDOW_CLOSED_EVENT, bringBack);
  }, [bringBack]);
  // Another session, or none: the window showed the old one.
  const key = attached && `${attached.project}/${attached.session}`;
  useEffect(() => {
    setPopError(null);
    return bringBack;
  }, [key, bringBack]);
  const popOut = () => {
    const session = attached!.session;
    setPopError(null);
    mirror.popOut(session);
    setPopped(true);
    openTerminalWindow(session).catch((e: unknown) => {
      bringBack();
      setPopError(e instanceof Error ? e.message : String(e));
    });
  };
  const dropped = attached !== null && !props.keeps(attached.project);
  useEffect(() => {
    if (dropped) setAttached(null);
  }, [dropped]);
  const toggle = useCallback((project: string, session: string) => {
    setAttached((a) =>
      a?.project === project && a.session === session ? null : { project, session },
    );
  }, []);
  const slot = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      el.append(node);
      setShown(true);
      return () => {
        node.remove();
        setShown(false);
      };
    },
    [node],
  );
  const close = () => {
    const button = [...document.querySelectorAll<HTMLElement>(`[${ATTACH_ATTRIBUTE}]`)].find(
      (b) => b.getAttribute(ATTACH_ATTRIBUTE) === attached?.session,
    );
    setAttached(null);
    button?.focus();
  };
  return (
    <HolderContext.Provider value={{ attached, toggle, slot, popped, bringBack }}>
      {props.children}
      {attached &&
        createPortal(
          <TerminalPane
            api={props.api}
            project={attached.project}
            session={attached.session}
            createTerm={createTerm}
            shown={shown}
            onClose={close}
            popped={popped}
            onPopOut={popOut}
            onBringBack={bringBack}
            popError={popError}
            onRefusal={mirror.refusal}
          />,
          node,
        )}
    </HolderContext.Provider>
  );
}
