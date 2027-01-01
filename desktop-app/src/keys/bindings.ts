import { MENU_ENTRIES } from '../menu.js';

/**
 * Every keyboard binding of the app, in one table (AISDLC-1603). The handler, the shortcut sheet,
 * the inline hints and `aria-keyshortcuts` all read this table, so none of them can drift.
 *
 * - `single`: a bare key; it fires only when focus is not in a text field, a select, a
 *   contenteditable element or the session terminal, so those keep every letter they need.
 * - `cmd`: Cmd on macOS, Ctrl elsewhere; active everywhere, text fields included.
 *
 * Bare Escape goes back one step after a cross-item navigation (AISDLC-1607) and does nothing when
 * there is no step back; it never fires in a field, a dialog or a menu. Nothing binds Ctrl+letter or Alt+letter globally, so a terminal and tmux keep them.
 * Cmd+K opens the "go to anything" palette (AISDLC-1604).
 */
export type Scope = 'single' | 'cmd';
export type Group = 'Navigate' | 'Views' | 'Projects' | 'Window';
export const GROUPS: readonly Group[] = ['Navigate', 'Views', 'Projects', 'Window'];

export type Action =
  | { kind: 'row'; to: 'next' | 'prev' | 'first' | 'last' }
  | { kind: 'view'; index: number }
  | { kind: 'project'; index: number }
  | { kind: 'next-waiting' }
  | { kind: 'help' }
  | { kind: 'palette' }
  | { kind: 'rail' }
  | { kind: 'back' }
  | { kind: 'zoom'; to: 'in' | 'out' | 'reset' }
  | { kind: 'leave-terminal' }
  /** Sends the focused answer form; the form handles it, the app's own handler does nothing. */
  | { kind: 'submit' };

export interface Binding {
  id: string;
  /** The `KeyboardEvent.key` value. */
  key: string;
  scope: Scope;
  group: Group;
  label: string;
  action: Action;
}

/** The most menu entries a bare digit opens. */
export const MAX_VIEW_KEYS = 10;

/** The most projects reachable by Cmd+digit. */
export const MAX_PROJECT_KEYS = 9;

const nav = (id: string, key: string, label: string, to: 'next' | 'prev' | 'first' | 'last') =>
  ({ id, key, scope: 'single', group: 'Navigate', label, action: { kind: 'row', to } }) as Binding;

export const BINDINGS: readonly Binding[] = [
  nav('row-next-j', 'j', 'Next row', 'next'),
  nav('row-prev-k', 'k', 'Previous row', 'prev'),
  nav('row-next-down', 'ArrowDown', 'Next row', 'next'),
  nav('row-prev-up', 'ArrowUp', 'Previous row', 'prev'),
  nav('row-first', 'Home', 'First row', 'first'),
  nav('row-last', 'End', 'Last row', 'last'),
  {
    id: 'next-waiting',
    key: 'n',
    scope: 'single',
    group: 'Navigate',
    label: 'Next waiting item, across projects',
    action: { kind: 'next-waiting' },
  },
  {
    id: 'help',
    key: '?',
    scope: 'single',
    group: 'Navigate',
    label: 'Show the shortcuts',
    action: { kind: 'help' },
  },
  {
    id: 'palette',
    key: 'k',
    scope: 'cmd',
    group: 'Navigate',
    label: 'Go to anything',
    action: { kind: 'palette' },
  },
  {
    id: 'rail',
    key: 'b',
    scope: 'cmd',
    group: 'Navigate',
    label: 'Show or hide the project names',
    action: { kind: 'rail' },
  },
  {
    id: 'back',
    key: 'Escape',
    scope: 'single',
    group: 'Navigate',
    label: 'Back to the previous view',
    action: { kind: 'back' },
  },
  // Keys 1 to 9, then 0 for the tenth entry (DEC-0788); a later entry has none.
  ...MENU_ENTRIES.slice(0, MAX_VIEW_KEYS).map((entry, index): Binding => ({
    id: `view-${index + 1}`,
    key: String((index + 1) % 10),
    scope: 'single',
    group: 'Views',
    label: `Open ${entry}`,
    action: { kind: 'view', index },
  })),
  ...Array.from({ length: MAX_PROJECT_KEYS }, (_, index): Binding => ({
    id: `project-${index + 1}`,
    key: String(index + 1),
    scope: 'cmd',
    group: 'Projects',
    label: `Open project ${index + 1}`,
    action: { kind: 'project', index },
  })),
  ...(
    [
      ['in', '=', 'Zoom in'],
      ['out', '-', 'Zoom out'],
      ['reset', '0', 'Actual size'],
    ] as const
  ).map(([to, key, label]): Binding => ({
    id: `zoom-${to}`,
    key,
    scope: 'cmd',
    group: 'Window',
    label,
    action: { kind: 'zoom', to },
  })),
  {
    id: 'submit',
    key: 'Enter',
    scope: 'cmd',
    group: 'Window',
    label: 'Send the answer being written',
    action: { kind: 'submit' },
  },
  {
    id: 'leave-terminal',
    key: 'Escape',
    scope: 'cmd',
    group: 'Window',
    label: 'Leave the session terminal',
    action: { kind: 'leave-terminal' },
  },
];

export const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform ?? '');

const KEY_NAMES: Record<string, string> = {
  ArrowDown: 'Down',
  ArrowUp: 'Up',
  Escape: 'Esc',
  Enter: '↵',
};

/** The key as shown to a person: "j", "Down", "⌘1" or "Ctrl+1". */
export function keyLabel(b: Binding, mac = isMac()): string {
  const name = KEY_NAMES[b.key] ?? b.key;
  if (b.scope === 'single') return name;
  return mac ? `⌘${name}` : `Ctrl+${name}`;
}

/** The value of `aria-keyshortcuts` for a binding. */
export function ariaKeys(b: Binding, mac = isMac()): string {
  if (b.scope === 'single') return b.key;
  return `${mac ? 'Meta' : 'Control'}+${b.key}`;
}

export const bindingById = (id: string): Binding => {
  const b = BINDINGS.find((x) => x.id === id);
  if (!b) throw new Error(`No binding ${id}`);
  return b;
};

/** The binding of the view with this index, for the hint on its menu entry; none past the tenth. */
export const viewBinding = (index: number): Binding | undefined =>
  BINDINGS.find((b) => b.action.kind === 'view' && b.action.index === index);
/** The binding of the project at this position, or undefined past the ninth. */
export const projectBinding = (index: number): Binding | undefined =>
  BINDINGS.find((b) => b.action.kind === 'project' && b.action.index === index);

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** The binding a key event triggers, ignoring where focus is. */
export function matchBinding(e: KeyLike, mac = isMac()): Binding | undefined {
  const cmd = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (cmd) {
    if (e.altKey) return undefined;
    const key = e.key === '+' ? '=' : e.key;
    return BINDINGS.find((b) => b.scope === 'cmd' && b.key === key);
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  return BINDINGS.find((b) => b.scope === 'single' && b.key === e.key);
}

/** True where a bare key belongs to the page element: fields, selects, editors, the terminal. */
export function keepsSingleKeys(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))
    return true;
  if ((target as HTMLElement).isContentEditable) return true;
  return target.closest('[data-terminal]') !== null;
}

/** Keys a focused scroll region needs for itself (it is a tab stop so the keyboard can scroll it). */
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End']);

/** True when a scroll key is pressed on a keyboard-scrollable region, which must scroll, not move rows. */
export function yieldsToScrollRegion(key: string, target: EventTarget | null): boolean {
  if (!SCROLL_KEYS.has(key) || !(target instanceof Element)) return false;
  return target.closest('[role="region"][tabindex="0"]') !== null;
}

/** The first pair of bindings sharing a key within one scope, or null. Used by a test. */
export function duplicateKey(table: readonly Binding[] = BINDINGS): [Binding, Binding] | null {
  for (let i = 0; i < table.length; i++)
    for (let j = i + 1; j < table.length; j++)
      if (table[i]!.scope === table[j]!.scope && table[i]!.key === table[j]!.key)
        return [table[i]!, table[j]!];
  return null;
}
