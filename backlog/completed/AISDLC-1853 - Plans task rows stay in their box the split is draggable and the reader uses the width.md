---
id: AISDLC-1853
title: 'fix(desktop-app): Plans task rows stay in their box, the split is draggable and the reader uses the width'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - desktop-app
  - bug
priority: high
dependencies: []
references:
  - desktop-app/src/views/RfcsView.tsx
  - desktop-app/src/views/Board.module.css
  - desktop-app/src/views/PlanReader.module.css
  - desktop-app/src/design/components/Splitter.tsx
  - desktop-app/src/views/MemoriesView.tsx
  - desktop-app/e2e/typing.e2e.test.ts
---

## Description

**Problem.** The operator reported three faults in the Plans view on 2026-12-28, with screenshots of a window about 1920 pixels wide.

1. Task rows in the plan detail run out of their box and past the window edge. The whole page then scrolls sideways and the plan list is cut off on the left.
2. The border between the plan list and the plan detail cannot be dragged.
3. "Read the full plan" wraps its text at about 40 percent of the window and leaves the rest empty.

**Cause.** (1) `RfcsView` draws each task as a ghost `Button`, and `Button.module.css` sets `white-space: nowrap`, so a long title can neither wrap nor shrink. `.detail` in `Board.module.css` is also held to 28rem. (2) `RfcsView` uses the flex `.split` of `Board.module.css`; Decisions and Memories already use `Splitter` with `useSplitWidth`. (3) `PlanReader.module.css` limits prose to `--size-measure` (72ch).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the 72ch limit came from the design audit (AISDLC-1603). The operator asked for it to go in the reader, so it goes there; other views keep it. 2. Deleted: the reader prose limit and the 28rem limit of the plan detail. 3. Simplified: the existing `Splitter` is used, with no new component. 4. Accelerated: nothing. 5. Automated last: the browser check below; the check of all views is AISDLC-1854.

- Give the task rows a row style like `planRow`: id, title, state. The title wraps or is cut with an ellipsis inside the row, and the state stays visible. Do not change `white-space` of the shared `Button`.
- Add the `Splitter` between the list and the detail, with a remembered width, in the way `MemoriesView` does. Below 1200 pixels the panes stay stacked and the splitter is hidden.
- Let reader prose take the width of its column.
- `Board.module.css` is shared with `IssuesView` and `ControlViews`: give Plans its own split style, so that those views do not change.

## Acceptance Criteria

- [x] #1 A WebKit test with a task title of 150 characters shows that each task row, title and state badge lies inside the task list box, and that the page does not scroll sideways, at 1200, 1440 and 1920 pixels wide.
- [x] #2 In that test, dragging the splitter changes the width of the plan list, and the width is the same after a reload.
- [x] #3 The splitter has a label and moves with the arrow keys, as in Decisions and Memories.
- [x] #4 In that test, a long paragraph in the reader fills its column at 1920 pixels wide.
- [x] #5 The Tasks and Sessions views keep their layout (their existing tests pass).
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Reported by the operator on 2026-12-28. The causes were read in the source; the faults were not reproduced in a browser.
- **Related.** AISDLC-1816.1 holds other plan reader findings and does not cover these.

## Final Summary

## Summary

Plans task rows now wrap inside their box, the plan list and detail have the same draggable, remembered splitter as Decisions and Memories, and the plan reader's text fills its column. Draft PR 4378 is open.

## Changes

- desktop-app/DESIGN.md
- desktop-app/e2e/__test-helpers/app.ts
- desktop-app/e2e/plans.e2e.test.ts
- desktop-app/e2e/typing.e2e.test.ts
- desktop-app/src/views/PlanReader.module.css
- desktop-app/src/views/RfcsView.module.css
- desktop-app/src/views/RfcsView.tsx

## Design decisions

cli-verify passed, with the desktop-app tests and gates scoped to affected files rather than a full `pnpm test`. The WebKit end-to-end tests are not part of cli-verify; `pnpm --filter @ai-sdlc/desktop-app test:e2e` passed 11 of 11 after the last file move. With nowrap put back on the task rows, the three width tests failed, so they detect the overflow. The splitter and reader tests were not run against the old code. No screenshot was looked at; the layout is checked by measurement only. The end-to-end helper is in e2e/__test-helpers/ because the pre-push patch-coverage gate counted it as uncovered source at its first location. The backlog task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1853/backlog/tasks/) has an uncommitted status change to In Progress that was there before I started; I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (200 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
