---
id: AISDLC-1898
title: 'fix(desktop-app): opening a task and going back keeps the focus and the place'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - desktop-app
  - accessibility
  - bug
dependencies: []
references:
  - desktop-app/src/App.tsx
  - desktop-app/src/keys/panes.ts
  - desktop-app/src/views/RfcsView.tsx
  - desktop-app/src/views/IssuesView.tsx
priority: medium
dispatchable: true
---

## Description

**Problem.** A keyboard user loses their place when they open a task from a plan. Both agent runs of AISDLC-1856 (PR #4427) reported the lost scroll position; each focus fault was reported by one run. None was reproduced by the planner.

1. After opening a task from a plan with Enter, no element has the focus. The same holds after Escape goes back.
2. Going back opens the plan at the top and not at the task list. In the code, the back step (`goBack` in `App.tsx`) restores the project, the view and the item, and holds no scroll position or focused row.
3. Choosing a project in the sidebar with Enter leaves no element focused.

## Context

`cli-context query "desktop app layout"` returned no knowledge entries. Related: AISDLC-1856. `RfcsView.tsx` already keeps scroll position and focus when the full plan is opened and closed; the back step does not.

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: going back is useful only when it returns to where the person was; the top of a long plan is not that place.
2. Deleted: nothing.
3. Simplified: the back step carries the place, in the way the plan reader already does; no second mechanism.
4. Accelerated: the next task of a plan can be opened with one key after going back.
5. Automated last: end-to-end tests by keyboard.

## Acceptance Criteria

- [x] AC-1: after a task is opened from a plan with Enter, the focus is on an element inside the task view (test).
- [x] AC-2: after Escape or the back link, the row of that task in the plan has the focus and is inside the window (end-to-end test that fails on the current code).
- [x] AC-3: when that row no longer exists, the focus goes to the plan and there is no error (test).
- [x] AC-4: after a project is chosen with Enter in the sidebar, a visible element has the focus (test).

## Final Summary

## Summary

Keyboard focus is now kept when a task is opened from a plan, when going back, and when choosing in the sidebar. Going back to a plan focuses the task's row and brings it into the window, or focuses the plan if the row is gone. Draft PR #4479 is open.

## Changes

- desktop-app/src/App.tsx
- desktop-app/src/keys/panes.ts
- desktop-app/src/nav.tsx
- desktop-app/src/views/RfcsView.tsx
- desktop-app/src/focus-landing.test.tsx
- desktop-app/e2e/plans.e2e.test.ts

## Design decisions

cli-verify and the pre-push patch-coverage gate passed (63/63 changed lines). These ran before the rebase onto the one new main commit (AISDLC-1965, plugin only), except the pre-push gate, which ran after it. The plans e2e file passes (7/7); both new e2e tests fail with the source change reverted. To run it I installed Playwright WebKit v2413 into the local Playwright cache. The backlog task file for AISDLC-1898 has an uncommitted status change to In Progress that was there before I started; I left it unstaged for finalize. A back step to a view other than Plans now focuses the content pane, not a specific row.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (371 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
