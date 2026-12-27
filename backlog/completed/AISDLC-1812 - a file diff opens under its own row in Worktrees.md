---
id: AISDLC-1812
title: 'fix(desktop-app): a file diff opens under its own row in Worktrees'
status: Done
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
priority: high
dependencies: []
references:
  - desktop-app/src/views/ControlViews.tsx
  - pipeline-cli/src/worktrees/index.ts
  - control-contract/src/calls.ts
---

## Description

**Problem.** Clicking a changed file in Worktrees shows its diff below the whole file list. With a long list the operator sees nothing happen. The list also stops at 200 files (seen: 200 of 552) and there is no way to see the others.

**Cause.** `Changes` in `desktop-app/src/views/ControlViews.tsx` renders `FileDiffView` once, after the list. It also asks for the summary without `maxFiles`, so the default of 200 in `pipeline-cli/src/worktrees/index.ts` applies.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a diff belongs to its row. 2. Deleted: the separate diff area at the bottom. 3. Simplified: use the `detail` slot that `ListRow` already has. 4. Accelerated: nothing. 5. Automated: nothing.

- Render the diff in the `detail` slot of the clicked row. A second click, or Escape, closes it.
- Use `aria-expanded` on the button in place of `aria-pressed`.
- When the list is cut, offer a button that loads more files, up to the maximum of 1000 that the contract accepts. Past that, keep the notice with both numbers.
- The diff grows with its content up to the size limit of the call and does not add a vertical scroll area of its own.

## Acceptance Criteria

- [x] #1 The diff is rendered inside the row of the clicked file (test).
- [x] #2 A second click and Escape close it, and focus stays on the row (test).
- [x] #3 With 552 changed files the operator can reach all of them (test).
- [x] #4 With more than 1000 files the notice states how many are shown and how many exist (test).
- [x] #5 The open diff has no vertical scroll area of its own, checked in a browser.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator feedback in the planner session, 2026-12-27, with screenshots.
- **Knowledge store.** `cli-context query` returned no entries for this topic on 2026-12-27.
- **Control.** Read-only display. It weakens no check.

## Final Summary

## Summary

In Worktrees, a changed file's diff now opens inside that file's row and closes on a second click or Escape, with focus kept on the row. The summary asks for up to 1000 files, and the diff block no longer has a height cap. Draft PR opened.

## Changes

- desktop-app/src/design/components/List.tsx
- desktop-app/src/views/ControlViews.tsx
- desktop-app/src/views/ControlViews.module.css
- desktop-app/src/views/control-views.test.tsx

## Design decisions

AC5 was checked in Chromium on the design gallery with a temporary 200-line sample diff, which was reverted afterwards: max-height was none, scrollHeight equalled clientHeight, and the diff sat inside its row. WebKit was not checked because the installed Playwright WebKit build does not match the package version. `ListRow` gained a `keepFocus` prop so that opening a diff leaves focus on the file's button. One change is left uncommitted in the worktree: the backlog file for AISDLC-1812 shows status `In Progress`. It was not my edit, so I did not stage it.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (385 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
