---
id: AISDLC-1898
title: 'fix(desktop-app): opening a task and going back keeps the focus and the place'
status: In Progress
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

- [ ] AC-1: after a task is opened from a plan with Enter, the focus is on an element inside the task view (test).
- [ ] AC-2: after Escape or the back link, the row of that task in the plan has the focus and is inside the window (end-to-end test that fails on the current code).
- [ ] AC-3: when that row no longer exists, the focus goes to the plan and there is no error (test).
- [ ] AC-4: after a project is chosen with Enter in the sidebar, a visible element has the focus (test).
