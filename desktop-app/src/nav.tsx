import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MenuEntry } from './menu.js';
import { keyLabel, bindingById } from './keys/bindings.js';
import styles from './nav.module.css';

/**
 * Cross-item navigation (AISDLC-1607). A reference to another item opens that item in its own
 * view, with a back link at the top of its detail. There is one back step, no history: choosing
 * a menu entry or a project drops it.
 */

/** The item being left: shown in the back link, and reopened when the person goes back. */
export interface NavFrom {
  /** The item that was open in the view being left, or null when none was. */
  focusId: string | null;
  /** The `<id> <title>` shown after the arrow. */
  label: string;
}

/** The item to open, in its own view. */
export interface NavTo {
  entry: MenuEntry;
  focusId: string;
}

/** The one step back: where to return to. */
export interface BackStep extends NavFrom {
  project: string;
  entry: MenuEntry;
  /** The item that was opened; its row gets the focus on return. */
  row: string;
}

export type NavigateFn = (to: NavTo, from: NavFrom) => void;

/** The step back that opening `to` from `where` leaves behind. */
export const backStepFor = (
  where: { project: string; entry: MenuEntry; row: string },
  from: NavFrom,
): BackStep => ({
  ...where,
  ...from,
});

export const NavContext = createContext<NavigateFn>(() => {});

/** The helper every view calls to open another item: `navigate({ entry, focusId }, { focusId, label })`. */
export const useNavigate = (): NavigateFn => useContext(NavContext);

/** The link at the top of a detail that leads back. */
export function BackLink({ step, onBack }: { step: BackStep; onBack: () => void }) {
  return (
    <button type="button" className={styles.back} data-testid="back-link" onClick={onBack}>
      <span aria-hidden="true">←</span> <span className={styles.label}>{step.label}</span>{' '}
      <kbd className={styles.hint}>{keyLabel(bindingById('back'))}</kbd>
    </button>
  );
}

/** What waits for the person across the project list, and the way to open the next of it. */
export interface WaitingNav {
  /** The ids of everything that waits: decisions, failed tasks and held tasks. */
  ids: string[];
  /** Opens the next waiting item; the same action as its key in `keys/bindings.ts`. */
  next: () => void;
}

export const WaitingContext = createContext<WaitingNav>({ ids: [], next: () => {} });

/** What a split view needs to put the back link at the top of its detail column. */
export interface BackSlot {
  step: BackStep | null;
  onBack: () => void;
  /** A detail column tells the frame it shows the link, so the frame does not show it too. */
  claim: (on: boolean) => void;
}

export const BackContext = createContext<BackSlot | null>(null);

/** The back link inside a detail column; the frame shows it above the view when no column does. */
export function DetailBack() {
  const slot = useContext(BackContext);
  const claim = slot?.claim;
  useLayoutEffect(() => {
    claim?.(true);
    return () => claim?.(false);
  }, [claim]);
  if (!slot?.step) return null;
  return <BackLink step={slot.step} onBack={slot.onBack} />;
}

/**
 * The end of the view heading: `undefined` outside a frame (the controls render in place), `null`
 * until the frame has mounted the slot.
 */
export const HeaderSlotContext = createContext<HTMLElement | null | undefined>(undefined);

/** Controls of a view, drawn at the right of its heading. */
export function HeaderActions({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderSlotContext);
  if (slot === undefined) return <>{children}</>;
  return slot ? createPortal(children, slot) : null;
}
