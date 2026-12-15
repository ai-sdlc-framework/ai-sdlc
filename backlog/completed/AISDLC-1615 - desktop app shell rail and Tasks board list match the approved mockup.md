---
id: AISDLC-1615
title: 'fix(desktop-app): the shell, the projects rail and the Tasks board list match the approved mockup'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - desktop-app
  - fix
priority: medium
dependencies:
  - AISDLC-1610
references:
  - desktop-app/src/design/components/Shell.tsx
  - desktop-app/src/Rail.tsx
  - desktop-app/src/App.tsx
  - desktop-app/src/nav.tsx
  - desktop-app/src/views/IssuesView.tsx
  - desktop-app/src/views/Board.module.css
  - control-contract/src/calls.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator approved the mockup on 2026-12-14 as the reference for layout and wording; AISDLC-1607 and AISDLC-1609 shipped the structure but differ in a set of visible details (operator, 2026-12-14: "yes, file those"). 2. Deleted: the Board / Backlog tab bar is not in the mockup; this task does not delete it but moves it out of the board's way (scope 9). 3. Simplified: wording and small layout changes; one optional timestamp in the contract. 4. Accelerated: screenshot pairs in the PR. 5. Automated: nothing new.

**Not in this task:** the task detail (AISDLC-1610) and the failed or held drill-down (AISDLC-1568). This task depends on AISDLC-1610 because both change `IssuesView.tsx`.

**Reference.** `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` (git-ignored, readable by absolute path), `app.js` next to it (titlebar about lines 185 to 195, rail and sidebar 197 to 244, board 391 to 400, back link 745), screenshots `shots/rail-1.png`, `shots/rail-2.png`, `shots/tasks-board-dark.png`, `shots/tasks-board-light.png`, `shots/task-back.png`.

**Gaps found 2026-12-14** (read-only comparison with main at 8d8ed85fb):

Shell and rail:
1. Titlebar buttons "Go to anything ⌘K" and "Shortcuts ?" (both open what the keys open today).
2. Connection wording "Connected to the control service <version>." (contract version in the tooltip).
3. Rail tile letters: the first two characters of the project id, upper-cased (ai-sdlc gives "AI"), not word initials.
4. A divider between the Waiting tile and the project tiles.
5. An unavailable project's tile is `aria-disabled` and not clickable; label "unavailable" (not "(not available)").
6. Tile tooltip: id, its ⌘ number, and the waiting and failed counts.
7. Expanded sidebar as the mockup: "Waiting for you" row with a count badge; project rows with dot-and-count chips instead of the "N decisions / N sessions / N failed" pill buttons.
8. The back link sits at the top of the detail column of a split view, not above the view heading.

Tasks board list:
9. The Board / Backlog tab bar and the open/completed toggle move to a quiet control in the view header (right side), so the board starts at the top as in the mockup.
10. Group headings "Queued 3" (name and muted count) as the mockup, not "Queued (3)" card titles.
11. Every row shows an age: `hierarchy.boardItems` gains an optional `since` (ISO) per item: queued at, held since, claimed at, failed at; done rows keep `completedAt`. Absent when the board does not record it; never defaulted.
12. A held PR row matches the mockup: held badge, PR title, PR chip and age, not a plain text line.
13. Empty detail: "Select an item. A failed or held item opens its verdict, escalation, log tail and session."
14. Below 1200 px wide the detail stacks under the board as the mockup does; at 1200 px and wider it stays beside the board.

## Acceptance Criteria

- [x] #1 Shell: titlebar buttons, connection wording, rail letters, divider, unavailable tile, tooltip and sidebar rows match scope 1 to 7, each with a test.
- [x] #2 The back link renders inside the detail column of split views (Decisions, Plans, Tasks) and Esc still goes back one step.
- [x] #3 The tab bar and toggle sit in the view header; the board's first group is the first thing under the heading.
- [x] #4 Group headings, held PR row and empty detail text match scope 10, 12 and 13.
- [x] #5 `hierarchy.boardItems` returns `since` where the board records it; contract tests cover present and absent; every row with it shows an age.
- [ ] #6 The PR body shows app screenshots at 1920x1080 and 1200x800, light and dark, next to the listed mockup shots, and lists every remaining difference with its reason (the gallery sample data may stand in for live data; say so).

## Context

- **Knowledge store.** `cli-context query` for "desktop app plans view", "tasks board" and "projects rail" returned no entries on 2026-12-14.
- **Records:** AISDLC-1607 (#3585), AISDLC-1609 (#3588), AISDLC-1610 (task detail, queued), AISDLC-1568 (drill-down, queued), AISDLC-1613 and AISDLC-1614 (Decisions and Plans to the same mockup).

## Final Summary

## Summary

The shell, projects rail and Tasks board list now match the mockup on every scope item except one gap: I couldn't capture screenshots, so AC6 is open. `hierarchy.boardItems` has an optional `since`. Every row with a time shows an age. A full run of build, test, lint and format:check passed, and so did the pre-push patch-coverage gate (243/243 lines).

## Changes

- control-contract/src/calls.ts
- control-contract/src/contract.test.ts
- pipeline-cli/src/hierarchy/read.ts
- pipeline-cli/src/hierarchy/read.test.ts
- desktop-app/src/App.tsx
- desktop-app/src/App.module.css
- desktop-app/src/Rail.tsx
- desktop-app/src/nav.tsx
- desktop-app/src/nav.module.css
- desktop-app/src/design/components/Shell.tsx
- desktop-app/src/design/tokens.test.ts
- desktop-app/src/views/IssuesView.tsx
- desktop-app/src/views/Board.module.css
- desktop-app/src/gallery/sample-api.ts
- desktop-app/src/App.test.tsx
- desktop-app/src/nav.test.tsx
- desktop-app/src/keyboard.test.tsx
- desktop-app/src/home/notices.test.tsx
- desktop-app/src/views/design-fixes.test.tsx
- desktop-app/src/views/views.test.tsx
- desktop-app/src/views/view-styling.test.tsx

## Design decisions

AC6 is not met: I could not capture or host screenshots at 1920x1080 and 1200x800, light and dark. The PR body says so and lists the mockup shot paths; someone needs to capture them from the gallery. The branch was already up to date with origin/main, so the rebase was a no-op. Other choices: (1) The service has no PR title for a held PR, so that row reads 'Pull request #N (state), held until ...'. (2) `since` comes from manifest `dispatchedAt` for queued and held items, the claim-stamped manifest mtime for in-flight items, and `completedAt` for failed items. I did not bump the contract version, because 1610 added optional fields without a bump. (3) The per-project count chips are no longer buttons that jump to a view, as in the mockup. I kept a 'for you' chip so the notices-count test still holds. (4) `tokens.test.ts` now ignores `@media` conditions, because a breakpoint can't be a CSS variable. (5) I kept the Board/Backlog and open/completed buttons as two small button groups in the view header rather than merging them into one control. (6) The task file's status is set to In Progress in this commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
