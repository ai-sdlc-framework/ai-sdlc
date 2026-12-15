---
id: AISDLC-1637
title: 'fix(desktop-app): the in-app terminal uses the app colour tokens (no pure black) and follows the app theme'
status: To Do
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - rfc-0066
priority: medium
dependencies:
  - AISDLC-1636
references:
  - desktop-app/src/views/xterm-term.ts
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/TerminalPane.module.css
  - desktop-app/src/design/tokens.css
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator said on 2026-12-15, looking at the Sessions view with a session attached (dark theme), "the background of the terminal is a darker black than the background is". Confirmed in code: `createXterm` in `xterm-term.ts` builds the `Terminal` with no `theme`, so xterm.js paints its default `#000000` background and its default foreground, cursor, selection and ANSI palette; the pane around it (`.term` in `TerminalPane.module.css`) uses `--color-bg` (`#0f1012` in dark, `#f6f6f8` in light). The requirement stands. 2. Deleted: xterm's built-in default colours. 3. Simplified: one function maps the app tokens to an xterm `ITheme`. 4. Accelerated: none. 5. Automated: a test that the theme's background equals the pane's `--color-bg`.

**Change.**

1. `createXterm` passes a `theme` read at runtime from the computed CSS custom properties of the host element (so `data-theme` overrides and the OS preference both apply): `background` = `--color-bg` (the same token as the surrounding `.term` area, so no seam), `foreground` = `--color-text`, `cursor` = `--color-text`, `cursorAccent` = `--color-bg`, `selectionBackground` = `--color-surface-selected`. Choose the 16 ANSI colours so they stay readable on both theme backgrounds (dark: xterm defaults are fine apart from black/bright black against `#0f1012`; light: a light-background palette), defined once next to the tokens rather than as literals in the view.
2. When the app theme changes (Theme button or OS switch), the open terminal updates `term.options.theme` without reattaching.
3. The terminal's area and the pane background are one colour edge to edge, including the area outside the character grid.

## Acceptance Criteria

- [ ] #1 A test asserts the theme's background, foreground and selection come from `--color-bg`, `--color-text` and `--color-surface-selected` for both `data-theme="dark"` and `data-theme="light"`, and that a theme change updates the open terminal's options.
- [ ] #2 No colour literal is added in `xterm-term.ts` or the view; the ANSI palette lives with the design tokens (the existing styling test passes).
- [ ] #3 The PR body shows screenshots of the Sessions view with a session attached at 1920x1080 in light and dark, next to the operator's 2026-12-15 screenshot, showing no visible edge between the terminal and the pane, and lists every remaining difference with its reason.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "in-app terminal size"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** the remark quoted above.
- **Records.** RFC-0066, AISDLC-1566 (in-app terminal), AISDLC-1635 (resize to the pane) and AISDLC-1636 (Close button), which change the same files; this task depends on 1636 so the three land in order.
