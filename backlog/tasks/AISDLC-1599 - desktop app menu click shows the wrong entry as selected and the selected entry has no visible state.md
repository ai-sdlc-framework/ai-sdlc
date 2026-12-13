---
id: AISDLC-1599
title: 'fix(desktop-app): a menu click shows the wrong entry as selected and the selected entry has no visible state'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - desktop-app
  - bug
dependencies: []
references:
  - desktop-app/src/App.tsx
  - desktop-app/src/menu.ts
  - desktop-app/src/App.test.tsx
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
priority: high
---

## Description

**Five-step review (requirements first).**

1. *Question the requirement.* The operator must see at a glance which menu entry of a project is open. That requirement stands (RFC-0066 section 3, "a left-hand menu").
2. *Delete.* No new state: the selected entry is already held in `Frame` (`desktop-app/src/App.tsx`) and exposed as `aria-current`. Only its presentation is missing.
3. *Simplify.* Style the existing `aria-current` state. Do not add a second source of truth.
4. *Accelerate.* A component test pins the behaviour, so a regression shows up in CI rather than in an operator's hands.
5. *Automate.* The test runs in the existing Vitest suite.

**Observed by the operator, 2026-12-13, in the Tauri dev build (`pnpm --filter @ai-sdlc/desktop-app tauri:dev`, macOS WebKit).** With project `ai-sdlc` open, clicking a menu entry shows the right view (the screenshot shows the Decisions heading and list after clicking Decisions), but the "RFCs and features" entry looks highlighted, not the clicked one. The operator reports the same for every entry: "any button I press just highlights that tab". In the screenshot the menu is narrow, "RFCs and features" wraps onto two lines, and its button is drawn as a larger grey box. The real selected entry (`aria-current="true"`) has no style at all, because the app ships no stylesheet. The only other visual cue is the WebKit focus ring on the last clicked button.

**Scope.**

- Reproduce first: a failing test in `desktop-app/src/App.test.tsx` that opens a project, clicks each menu entry in turn and asserts that exactly that entry has `aria-current="page"` (not a boolean `true`) and the section heading names it.
- A visible selected state for the menu entry with `aria-current="page"`, distinct from hover and keyboard focus (`:focus-visible` only, so a mouse click leaves no ring).
- The menu has a fixed width, so no label wraps; the content pane takes the remaining width.
- Keep it minimal: a small stylesheet imported by `main.tsx`. AISDLC-1600 replaces it with the design system, so do not build tokens or components here.
- If the test shows that a click opens the wrong view (not only the wrong highlight), fix that root cause and say so in the PR.

## Acceptance Criteria

- [ ] #1 A test clicks every entry of `MENU_ENTRIES` and asserts that only that entry has `aria-current="page"` and that the section heading equals it; the test fails on main before the fix (state the failure in the PR).
- [ ] #2 The selected entry has a visible style keyed on `[aria-current="page"]`; hover and `:focus-visible` styles differ from it; no focus ring after a mouse click.
- [ ] #3 The menu column has a fixed width, and no entry label wraps at the window's minimum width.
- [ ] #4 The project list buttons use `aria-pressed` with the same visible selected style.
- [ ] #5 The content-security policy in `desktop-app/index.html` is unchanged; the stylesheet is bundled (no external URL).
- [ ] #6 `pnpm --filter @ai-sdlc/desktop-app build` and `test` pass.

## Context

- **Knowledge store.** `cli-context query "desktop app design"` returned no entries on 2026-12-13.
- **Source.** Operator report and screenshot in the planner session, 2026-12-13 ~11:45 local, after the first local run of the app (AISDLC-1562/1563/1564 landed).
- **Sequencing.** Lands before AISDLC-1600 (design system), which touches the same files.
