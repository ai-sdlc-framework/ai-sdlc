/** The per-project menu of RFC-0066 section 3, in order. The views are AISDLC-1563 and AISDLC-1564.
 *  Runs (RFC-0072) is after Sessions, and Extensions (AISDLC-1910, RFC-0073) is after Worktrees.
 *  Resources (AISDLC-1737) shows the whole machine and is last. Only the first ten entries have a
 *  number key, and the tenth opens with the key 0. */
export const MENU_ENTRIES = [
  'Decisions',
  'Plans',
  'Tasks',
  'Knowledge',
  'Memories',
  'Sessions',
  'Runs',
  'Worktrees',
  'Extensions',
  'Settings',
  'Resources',
] as const;

export type MenuEntry = (typeof MENU_ENTRIES)[number];
