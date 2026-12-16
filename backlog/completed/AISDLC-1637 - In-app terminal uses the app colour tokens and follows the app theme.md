---
id: AISDLC-1637
title: 'fix(desktop-app): the in-app terminal uses the app colour tokens (no pure black) and follows the app theme'
status: Done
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

- [x] #1 A test asserts the theme's background, foreground and selection come from `--color-bg`, `--color-text` and `--color-surface-selected` for both `data-theme="dark"` and `data-theme="light"`, and that a theme change updates the open terminal's options.
- [x] #2 No colour literal is added in `xterm-term.ts` or the view; the ANSI palette lives with the design tokens (the existing styling test passes).
- [x] #3 The PR body shows screenshots of the Sessions view with a session attached at 1920x1080 in light and dark, next to the operator's 2026-12-15 screenshot, showing no visible edge between the terminal and the pane, and lists every remaining difference with its reason.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "in-app terminal size"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** the remark quoted above.
- **Records.** RFC-0066, AISDLC-1566 (in-app terminal), AISDLC-1635 (resize to the pane) and AISDLC-1636 (Close button), which change the same files; this task depends on 1636 so the three land in order.

## Final Summary

## Summary

The in-app terminal now takes its background, text, cursor, selection and 16 ANSI colours from the design tokens, and re-reads them when data-theme or the OS preference changes. Draft PR #3688 is open with 1920x1080 light and dark screenshots.

## Changes

- desktop-app/src/views/xterm-term.ts
- desktop-app/src/views/xterm-theme.test.ts
- desktop-app/src/views/TerminalPane.module.css
- desktop-app/src/design/tokens.css
- desktop-app/src/design/tokens.test.ts
- desktop-app/src/design/README.md
- desktop-app/DESIGN.md
- desktop-app/docs/screenshots/terminal-theme/sessions-1920-dark.png
- desktop-app/docs/screenshots/terminal-theme/sessions-1920-light.png

## Design decisions

I added minimumContrastRatio 4.5 to the terminal, which the task did not ask for. Programs emit truecolor and 256-colour text meant for a dark terminal, which would be unreadable on the light background; it applies in both themes. The screenshots use the real app components with a stubbed service, not a live session in the Tauri shell. `pnpm dark-code:check` passed. The pre-push coverage run printed `document is not defined` errors from src/keys/panes.ts, which this change does not touch; all tests passed and patch coverage was 100%. The backlog task file has an uncommitted status change (To Do to In Progress) that I did not make and left out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
