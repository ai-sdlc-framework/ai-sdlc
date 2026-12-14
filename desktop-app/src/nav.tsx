import { createContext, useContext } from 'react';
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
}

export type NavigateFn = (to: NavTo, from: NavFrom) => void;

/** The step back that opening `to` from `where` leaves behind. */
export const backStepFor = (
  where: { project: string; entry: MenuEntry },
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
