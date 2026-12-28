---
id: AISDLC-1811
title: 'feat(desktop-app): running sessions have a shortcut under Sessions in the menu'
status: Done
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
priority: high
dependencies: []
references:
  - desktop-app/src/App.tsx
  - desktop-app/src/nav.tsx
  - desktop-app/src/views/ControlViews.tsx
  - desktop-app/src/views/attached-terminal.tsx
  - desktop-app/DESIGN.md
---

## Description

**Problem.** To look at one agent the operator opens Sessions, finds the row and presses Attach. Moving between agents repeats this each time.

**Cause.** The menu in `desktop-app/src/App.tsx` lists fixed screens only. The sessions are read inside the Sessions screen, and `toggle` in `desktop-app/src/views/attached-terminal.tsx` closes a session that is already attached, so it cannot be used as a shortcut.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked for it, and switching between agents is the main use of the screen. 2. Deleted: no new service call. 3. Simplified: the menu and the Sessions screen share one read of `hierarchy.status`. 4. Accelerated: one click in place of three. 5. Automated: nothing.

- Under the Sessions entry, list one sub-entry per session of the selected project that is running. Planner and dispatch come first, then the executors.
- Each sub-entry shows a short name, the task id for an executor, and a state mark that is also given in words for a screen reader.
- A click opens the Sessions screen with that session attached. A second click on the same entry keeps it attached: add an `attach` action beside `toggle`.
- A session that ends leaves the submenu at the next update. The menu column scrolls when the list is long and the other entries stay reachable.
- The number shortcuts of the screens do not change. The sub-entries are also in Go to anything.

## Acceptance Criteria

- [x] #1 With one planner, one dispatch and two executors running, the submenu shows four entries in that order (test).
- [x] #2 A stopped session is not listed (test).
- [x] #3 A click shows the session attached, and a second click keeps it attached (test).
- [x] #4 The menu and the Sessions screen do not each start their own status poll (test).
- [x] #5 The sub-entries are reachable from the keyboard and from Go to anything (test).
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator feedback in the planner session, 2026-12-27, with screenshots.
- **Knowledge store.** `cli-context query` returned no entries for this topic on 2026-12-27.
- **Not in this task.** The history of past runs. That needs its own design.
- **Control.** Display and an existing attach action. It weakens no check.

## Final Summary

## Summary

The menu now lists each running session under Sessions (planner, dispatch, then executors); a click opens Sessions with that session attached, and a second click keeps it attached. Go to anything lists the running sessions too, and the menu and Sessions screen share one status read.

## Changes

- desktop-app/DESIGN.md
- desktop-app/src/App.module.css
- desktop-app/src/App.tsx
- desktop-app/src/keys/Palette.tsx
- desktop-app/src/keys/targets.ts
- desktop-app/src/session-shortcuts.test.tsx
- desktop-app/src/views/ControlViews.tsx
- desktop-app/src/views/attached-terminal.tsx
- desktop-app/src/views/control-views.test.tsx
- desktop-app/src/views/sessions.ts

## Design decisions

Draft PR. Behaviour change: the 10 s hierarchy.status read now runs on every screen of an open project, not only Sessions, because the menu needs the list; one test in control-views.test.tsx is updated for this. The full four-command run was made before the rebase onto origin/main; after it, the desktop-app build and tests were rerun and passed, and the pre-push patch coverage was 100%. The backlog task file's status change to In Progress is left uncommitted in the worktree for the pipeline to handle.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (239 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
