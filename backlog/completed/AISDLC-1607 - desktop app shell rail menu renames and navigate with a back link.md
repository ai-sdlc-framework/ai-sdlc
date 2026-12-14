---
id: AISDLC-1607
title: 'feat(desktop-app): projects rail, Plans and Tasks menu names, cross-item navigation with a back link'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - rfc-0066
  - desktop-app
dependencies: []
references:
  - desktop-app/src/App.tsx
  - desktop-app/src/menu.ts
  - desktop-app/src/views/index.tsx
  - desktop-app/src/keys/bindings.ts
  - desktop-app/src/keys/targets.ts
  - desktop-app/src/gallery/sample-api.ts
  - desktop-app/DESIGN.md
priority: high
dispatchable: true
---

## Description

**Five-step review (requirements first).** *Question:* inside a project the full projects list takes width the board and detail need, the menu names "RFCs and features" and "Issues" do not say what the operator does there, and a reference to another item (a task in a plan, a dependency) either does nothing or is a plain text line. *Delete:* no router library, no history beyond one back step. *Simplify:* one navigation helper that every view calls. *Accelerate / Automate:* the rail toggle and Esc-back go in the AISDLC-1603 binding table, so the `?` sheet and the app menu list them.

**Scope (mockup walkthrough changes 1, 5 (names only), 6 and 7).**

1. **Projects rail.** Inside a project the projects list collapses to a rail about 56px wide: a two-letter tile per project with its status dot, and on top a tile with the Waiting count in the waiting colour. `»` at the bottom or Cmd+B (binding table) shows the names; `«` Collapse hides them. On the Waiting home the full projects list shows and there is no project menu column.
2. **Menu names and order:** Decisions, Plans, Tasks, Knowledge, Memories, Sessions, Worktrees, Settings. "RFCs and features" becomes **Plans**, "Issues" becomes **Tasks**; Knowledge keeps its name. The view contents are unchanged by this task (AISDLC-1608 and AISDLC-1609 change them); bare keys 1-8 and the palette follow the new names.
3. **Navigate rule.** A reference to another item opens that item in its own view, with a back link at the top of the detail: `← <id> <title>` and an `Esc` hint. Clicking it or pressing Esc returns to the previous view with the same item open and the same row focused. Choosing a menu entry or project drops the back link. One back step only. Export the helper so later views use it (the palette's `goTo` may share it). Inline expanding is kept only for parts of the current item.
4. **Primary action rightmost.** In every form, dialog and card with actions, the primary button is the rightmost; Cancel sits left of it. Fix the existing dialogs (hold, restart, stop) and write the rule in DESIGN.md.

## Acceptance Criteria

- [x] #1 Inside a project the projects list renders as the rail (render test with the gallery sample data); Cmd+B and the `»`/`«` buttons toggle names; the binding appears in the `?` sheet and app menu from the binding table.
- [x] #2 The menu reads Decisions, Plans, Tasks, Knowledge, Memories, Sessions, Worktrees, Settings in that order; keys 1-8 open them in that order (test).
- [x] #3 The navigation helper opens an item in another view with the back link; Esc and the link return to the previous view, item and focused row; a menu or project change drops it (tests).
- [x] #4 Every dialog with actions has its primary button rightmost (test enumerating the app's dialogs); DESIGN.md states the rule.
- [x] #5 No new control-service call and no change to the contract package.
- [ ] #6 Screenshots of the rail, collapsed and expanded, in both themes are in the PR body.

## Context

- **Approved mockup (operator, 2026-12-14).** The operator walked through the mockup with the planner on 2026-12-13/14 and approved it: "Consider this mockup approved and implement those changes." Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` in a browser (sources `app.js`, `app.css`; screenshots in `shots/`). It is the reference for layout, wording and behaviour; where the mockup and this task differ, this task wins. Its data is sample data.
- **Knowledge store.** `cli-context query` for "desktop app navigation task detail board" returned no entries on 2026-12-14.
- **Source.** RFC-0066 section "3. The desktop app"; PRODUCT.md and DESIGN.md in `desktop-app/`; AISDLC-1603 (binding table, zoom, layout rules) and AISDLC-1604 (palette, `goTo`).
- **Plan.** Walkthrough changes 1-11, filed as AISDLC-1607 to AISDLC-1610 plus updates to AISDLC-1565 and AISDLC-1568.

## Final Summary

## Summary

Added the projects rail, renamed the menu entries to Plans and Tasks, added the `useNavigate()` helper with a one-step back link (Esc or click), and wrote the primary-rightmost rule in DESIGN.md. `pnpm build`, `pnpm test` (322 passed), `pnpm lint` and `pnpm format:check` all pass in the worktree. AC6 is not met: the PR body has no screenshots, and no view calls `useNavigate()` yet.

## Changes

- desktop-app/src/App.tsx
- desktop-app/src/nav.tsx
- desktop-app/src/nav.module.css
- desktop-app/src/Rail.tsx
- desktop-app/src/menu.ts
- desktop-app/src/keys/bindings.ts
- desktop-app/src/keys/targets.ts
- desktop-app/src/views/index.tsx
- desktop-app/src/design/tokens.css
- desktop-app/DESIGN.md
- desktop-app/src/nav.test.tsx
- desktop-app/src/design/dialog-actions.test.tsx

## Design decisions

AC6 is not met: I could not capture screenshots here, so the PR body has none. No existing view has a cross-item reference, so no view calls `useNavigate()`. App tests cover it with a stand-in view. The app has no hold, restart or stop dialogs, so the dialog test only covers the `Dialog` and `ShortcutSheet` components. Esc goes back through a capture-phase listener so it fires before an open detail closes; a field, dialog or menu keeps its own Esc. Existing tests that assumed the full projects list inside a project now expand the rail first. I did not touch the Tauri native menu, so Cmd+B reaches the app only through the page key handler. I also committed the backlog task file's claim change (status To Do to In Progress), which was already modified in the worktree.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (at process.processTicksAndRejections (node:internal/process/task_queues:103:5))
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: AC6 rail screenshots need a real browser and both themes, which the agent environment cannot capture; the operator can attach them to PR 3585
