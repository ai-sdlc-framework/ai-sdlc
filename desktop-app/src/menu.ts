/** The per-project menu of RFC-0066 section 3, in order. The views are AISDLC-1563 and AISDLC-1564.
 *  Resources (AISDLC-1737) shows the whole machine and is last, so the earlier keys stay. */
export const MENU_ENTRIES = [
  'Decisions',
  'Plans',
  'Tasks',
  'Knowledge',
  'Memories',
  'Sessions',
  'Worktrees',
  'Settings',
  'Resources',
] as const;

export type MenuEntry = (typeof MENU_ENTRIES)[number];
