---
id: AISDLC-1897
title: 'fix(desktop-app): panes stay usable at narrow widths'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - desktop-app
  - bug
dependencies: []
references:
  - desktop-app/src/design/components/Splitter.tsx
  - desktop-app/src/views/DecisionsView.module.css
  - desktop-app/src/views/MemoriesView.module.css
  - desktop-app/src/views/RfcsView.module.css
  - desktop-app/src/views/IssuesView.tsx
  - desktop-app/src/views/Board.module.css
priority: medium
dispatchable: true
---

## Description

**Problem.** Two agent runs against the seeded app (AISDLC-1856, PR #4427) both reported three layout faults.

1. **The divider does not move at 1000x700** in Decisions and Memories. Confirmed in the code: the list column is `clamp(15rem, <width>, 100% - 28rem - gap)`. When the container is narrower than about 43rem the upper bound is below the lower one, so the column is always 15rem. `useSplitWidth` does the same (`maxRem = Math.max(minRem, ...)`). The divider still shows a resize cursor and takes focus.
2. **At its narrowest the list cannot be read.** Decision titles wrap a few letters per line and the plan title shrinks to a sliver, at 1440x900 as well. Reported by both runs, not reproduced by the planner.
3. **At 1000x700 a selected task opens below the board, out of view**, so a click seems to do nothing. Reported by both runs, not reproduced by the planner.

## Context

`cli-context query "desktop app layout"` returned no knowledge entries. Related: AISDLC-1632 (Splitter), AISDLC-1856 (the runs; full reports are in the body of PR #4427).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: a divider is needed only where there is room for two panes. Where there is none, a control that cannot move must not be shown.
2. Deleted: the divider in the state where its bounds leave no range.
3. Simplified: one rule for all split views, decided from the same bounds that clamp the width.
4. Accelerated: nothing.
5. Automated last: the layout check covers the narrow size.

- With no range to move in, the panes stack and no divider is shown.
- The list keeps a width at which a title of ordinary words does not break inside a word.
- Selecting a task brings its detail into view.

## Acceptance Criteria

- [x] AC-1: at 1000x700, Decisions and Memories show either a divider that changes the list width when dragged and with the arrow keys, or no divider. A test covers both views and fails on the current code.
- [x] AC-2: with the divider at its narrowest at 1440x900, no word of up to 12 characters in a Decisions or Plans list title is broken across lines (end-to-end test on the seeded data).
- [x] AC-3: at 1000x700, selecting a task leaves the heading of its detail inside the window (end-to-end test).
- [x] AC-4: a width stored earlier that is outside the new bounds is clamped and gives no error (test).

## Final Summary

## Summary

At narrow widths the list divider is now removed where the width cannot change, narrow Decisions and Plans lists wrap their titles by word, and choosing a task on the stacked board scrolls its detail into view. Draft PR #4435 is open.

## Changes

- desktop-app/src/design/components/Splitter.tsx
- desktop-app/src/design/components/Splitter.module.css
- desktop-app/src/views/DecisionsView.module.css
- desktop-app/src/views/RfcsView.module.css
- desktop-app/src/views/PlanProgress.module.css
- desktop-app/src/views/IssuesView.tsx
- desktop-app/src/views/narrow-splitter.test.tsx
- desktop-app/e2e/narrow-panes.e2e.test.ts

## Design decisions

cli-verify passed before the rebase onto origin/main (which brought in #4430 and #4432). After the rebase I rebuilt, and the pre-push checks, including patch coverage (100%), passed; the first push had failed on a stale orchestrator build. The narrow-panes e2e and layout e2e passed with the change, and the three e2e cases fail without it. I did not run the other e2e files. The divider is also removed in Plans where there is no range, since it shares the component. The task file at /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1897/backlog/tasks has an uncommitted status change (To Do to In Progress) that I did not make, and I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (435 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
