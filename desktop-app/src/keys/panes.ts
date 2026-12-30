import { useEffect } from 'react';

/**
 * The four panes, in Tab order: project list, menu, list, detail. A pane is an element with
 * `data-pane`; its rows carry `data-nav`. Each pane is one Tab stop: the row focused last, else
 * its first row (roving tabindex). Up/Down, j/k, Home and End move between the rows of a pane.
 */
export const PANES = ['projects', 'menu', 'list', 'detail'] as const;
export type PaneName = (typeof PANES)[number];

const stops = new WeakMap<Element, Element>();

/** The rows of one pane; rows of a pane nested inside it (a detail under a row) are not its own. */
export function navItems(pane: Element): HTMLElement[] {
  return [...pane.querySelectorAll<HTMLElement>('[data-nav]')].filter(
    (el) =>
      el.closest('[data-pane]') === pane && !el.hasAttribute('disabled') && !el.closest('[hidden]'),
  );
}

export function paneOf(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>('[data-pane]') ?? null;
}

/** Gives every pane exactly one row with tabindex 0. */
export function syncTabStops(root: ParentNode = document): void {
  for (const pane of root.querySelectorAll<HTMLElement>('[data-pane]')) {
    const items = navItems(pane);
    if (items.length === 0) continue;
    const kept = stops.get(pane);
    const stop = kept && items.includes(kept as HTMLElement) ? kept : items[0]!;
    for (const item of items) item.tabIndex = item === stop ? 0 : -1;
  }
}

/** Moves focus between the rows of the pane that holds focus; from the pane itself, to a row. */
export function moveRow(to: 'next' | 'prev' | 'first' | 'last', from = document.activeElement) {
  const pane = paneOf(from);
  if (!pane) return false;
  const items = navItems(pane);
  if (items.length === 0) return false;
  const at = from ? items.indexOf(from as HTMLElement) : -1;
  let next: number;
  if (to === 'first') next = 0;
  else if (to === 'last') next = items.length - 1;
  else if (at < 0) next = to === 'next' ? 0 : items.length - 1;
  else next = Math.min(items.length - 1, Math.max(0, at + (to === 'next' ? 1 : -1)));
  items[next]!.focus();
  return true;
}

/** Focuses a pane as a whole, so the next j or Down lands on its first row. */
export function focusPane(name: PaneName): boolean {
  const pane = document.querySelector<HTMLElement>(`[data-pane="${name}"]`);
  if (!pane) return false;
  pane.focus();
  return true;
}

/** Moves focus out of a terminal to the list's selected row, else its first row, else the pane. */
export function focusListRow(): boolean {
  const pane = document.querySelector<HTMLElement>('[data-pane="list"]');
  if (!pane) return false;
  const items = navItems(pane);
  const row = items.find((el) => el.getAttribute('aria-pressed') === 'true') ?? items[0];
  if (!row) return focusPane('list');
  row.focus();
  return true;
}

/** Finds, in the list pane, the element focus should end on; null while the view still loads. */
export type Landing = (pane: HTMLElement) => HTMLElement | null;

/** The back link of a detail column, so an opened item has the focus inside its view. */
export const detailBackLink: Landing = (pane) =>
  pane.querySelector<HTMLElement>('aside [data-testid="back-link"]');

/**
 * The row of task `taskId` in the plan `planId`; the plan itself once it is loaded without that
 * row.
 */
export const planTaskRow =
  (planId: string, taskId: string): Landing =>
  (pane) => {
    const plan = [...pane.querySelectorAll<HTMLElement>('section[aria-label]')].find(
      (el) => el.getAttribute('aria-label') === `Plan ${planId}`,
    );
    if (!plan) return null;
    const rows = [...plan.querySelectorAll<HTMLElement>('[data-row]')];
    return rows.find((el) => el.dataset.row === taskId) ?? plan;
  };

/**
 * Focuses the list pane at once, then the element `find` returns when the view has loaded it, and
 * brings that element into the window. It gives up as soon as the person focuses something else or
 * presses the pointer. Returns the cancel.
 */
export function landFocus(find: Landing): () => void {
  const pane = document.querySelector<HTMLElement>('[data-pane="list"]');
  if (!pane) return () => {};
  pane.focus();
  const observer = new MutationObserver(() => land());
  const stop = () => {
    observer.disconnect();
    document.removeEventListener('focusin', stop);
    document.removeEventListener('pointerdown', stop, true);
  };
  const land = () => {
    const target = find(pane);
    if (!target) return;
    stop();
    target.focus();
    target.scrollIntoView?.({ block: 'nearest' });
  };
  document.addEventListener('focusin', stop);
  document.addEventListener('pointerdown', stop, true);
  observer.observe(pane, { childList: true, subtree: true });
  land();
  return stop;
}

/** Installs the roving focus for the whole document. */
export function useRovingFocus(): void {
  useEffect(() => {
    syncTabStops();
    const mo = new MutationObserver(() => syncTabStops());
    mo.observe(document.body, { childList: true, subtree: true });
    const onFocus = (e: FocusEvent) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.hasAttribute('data-nav')) return;
      const pane = paneOf(el);
      if (pane) {
        stops.set(pane, el);
        syncTabStops(pane.parentElement ?? document);
      }
    };
    document.addEventListener('focusin', onFocus);
    return () => {
      mo.disconnect();
      document.removeEventListener('focusin', onFocus);
    };
  }, []);
}
