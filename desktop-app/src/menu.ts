/** The per-project menu of RFC-0066 section 3, in order. The views are AISDLC-1563 and AISDLC-1564. */
export const MENU_ENTRIES = [
  'Decisions',
  'RFCs and features',
  'Issues',
  'Knowledge',
  'Memories',
  'Sessions',
  'Worktrees',
  'Settings',
] as const;

export type MenuEntry = (typeof MENU_ENTRIES)[number];
