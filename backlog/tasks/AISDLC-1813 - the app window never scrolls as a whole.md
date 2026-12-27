---
id: AISDLC-1813
title: 'fix(desktop-app): the app window never scrolls as a whole'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
priority: high
dependencies: []
references:
  - desktop-app/src/design/components/Shell.module.css
  - desktop-app/src/design/base.css
  - desktop-app/src/design/components/Shell.tsx
---

## Description

**Problem.** On a long screen, seen in Worktrees, the whole app scrolls: the title bar leaves the window and an empty area shows at the bottom. Three scrollbars are visible side by side.

**Cause.** Read from the styles, not yet confirmed in a browser: `.visually-hidden` in `desktop-app/src/design/base.css` is `position: absolute`, and `.content` and `.sidebar` in `Shell.module.css` scroll but are not positioned. Their `overflow` therefore does not clip the hidden labels, which make the document taller than the window.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: only the content area and the side columns have a reason to scroll. 2. Deleted: the document scroll. 3. Simplified: position the scroll containers, which fixes every screen at once. 4. Accelerated: nothing. 5. Automated: a browser check, because the unit test environment has no layout.

- First reproduce the fault in a browser with a long Worktrees list and confirm the cause. If it is a different one, fix that and say so in the pull request.
- Make `.content` and `.sidebar` the containing block for their hidden labels (`position: relative`).
- Do not hide the fault with `overflow: hidden` on the document alone, because focus can still scroll such a page.

## Acceptance Criteria

- [ ] #1 In a browser at 1280 by 800, with a worktree of 200 changed files open, the document is no taller than the window. The pull request gives the measured heights before and after.
- [ ] #2 The same holds on every screen of the menu with long sample data.
- [ ] #3 The title bar stays visible when the last row gets keyboard focus.
- [ ] #4 An automated check fails when a scroll container of the shell is not positioned.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator feedback in the planner session, 2026-12-27, with screenshots.
- **Knowledge store.** `cli-context query` returned no entries for this topic on 2026-12-27.
- **Related.** The inner diff scroll area goes away in AISDLC-1812.
- **Control.** Layout only. It weakens no check.
