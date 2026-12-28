import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import type { ViewApi } from '../service.js';
import { TerminalPane } from './TerminalPane.js';
import styles from './ControlViews.module.css';
import { createXterm, type CreateTerm } from './xterm-term.js';

export type Attach = (project: string, session: string) => void;

interface Holder {
  attached: { project: string; session: string } | null;
  /** Attaches the session, or closes the pane when it is the attached one. */
  toggle: (project: string, session: string) => void;
  /** Attaches the session; the attached one stays attached. */
  attach: Attach;
  /** Where the pane is shown; the returned function takes it off the page again. */
  slot: (el: HTMLElement | null) => void | (() => void);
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
 */
export function AttachedTerminal(props: {
  api: ViewApi;
  keeps: (project: string) => boolean;
  createTerm?: CreateTerm;
  /** Lets the owner of the holder attach from outside it (Go to anything). */
  attachRef?: Ref<Attach>;
  children: ReactNode;
}) {
  const [attached, setAttached] = useState<Holder['attached']>(null);
  const [shown, setShown] = useState(false);
  const [node] = useState(() => {
    const el = document.createElement('div');
    el.className = styles.slot!;
    return el;
  });
  const dropped = attached !== null && !props.keeps(attached.project);
  useEffect(() => {
    if (dropped) setAttached(null);
  }, [dropped]);
  const toggle = useCallback((project: string, session: string) => {
    setAttached((a) =>
      a?.project === project && a.session === session ? null : { project, session },
    );
  }, []);
  const attach = useCallback((project: string, session: string) => {
    setAttached((a) =>
      a?.project === project && a.session === session ? a : { project, session },
    );
  }, []);
  useImperativeHandle(props.attachRef, () => attach, [attach]);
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
    <HolderContext.Provider value={{ attached, toggle, attach, slot }}>
      {props.children}
      {attached &&
        createPortal(
          <TerminalPane
            api={props.api}
            project={attached.project}
            session={attached.session}
            createTerm={props.createTerm ?? createXterm}
            shown={shown}
            onClose={close}
          />,
          node,
        )}
    </HolderContext.Provider>
  );
}
