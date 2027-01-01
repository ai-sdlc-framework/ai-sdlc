/** The per-project menu of RFC-0066 section 3, in order. The views are AISDLC-1563 and AISDLC-1564.
 *  Extensions (AISDLC-1910, RFC-0073) sits between Worktrees and Settings. Resources (AISDLC-1737)
 *  shows the whole machine and is last. */
export const MENU_ENTRIES = [
  'Decisions',
  'Plans',
  'Tasks',
  'Knowledge',
  'Memories',
  'Sessions',
  'Worktrees',
  'Extensions',
  'Settings',
  'Resources',
] as const;

export type MenuEntry = (typeof MENU_ENTRIES)[number];
