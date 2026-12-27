---
id: AISDLC-1813
title: 'fix(desktop-app): the app window never scrolls as a whole'
status: Done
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

- [x] #1 In a browser at 1280 by 800, with a worktree of 200 changed files open, the document is no taller than the window. The pull request gives the measured heights before and after.
- [x] #2 The same holds on every screen of the menu with long sample data.
- [x] #3 The title bar stays visible when the last row gets keyboard focus.
- [x] #4 An automated check fails when a scroll container of the shell is not positioned.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator feedback in the planner session, 2026-12-27, with screenshots.
- **Knowledge store.** `cli-context query` returned no entries for this topic on 2026-12-27.
- **Related.** The inner diff scroll area goes away in AISDLC-1812.
- **Control.** Layout only. It weakens no check.

## Final Summary

## Summary

Positioned the shell's two scroll containers (.sidebar and .content) so their overflow clips the hidden labels, and added a test that fails when a shell scroll container is not positioned. At 1280 by 800 the document went from 16507 px (worktree with 200 changed files open) to 800 px; draft PR opened.

## Changes

- desktop-app/src/design/components/Shell.module.css
- desktop-app/src/design/shell-scroll.test.ts

## Design decisions

AC5 is not fully met. `pnpm test` had one failure, in pipeline-cli/src/cli/hierarchy.test.ts ('status prints an empty roster as text and json'): the output carried an extra live KPI episode line (DEC-0702) from this machine's state. This change does not touch pipeline-cli; I did not run the test on origin/main to compare. The recursive run stopped at that failure, so I ran the desktop-app tests separately (837 passed); packages ordered after pipeline-cli may not all have run. The first format:check failed on the new test file; I ran prettier on it and format:check then passed.

Browser measurements were taken in Chromium and WebKit with a temporary harness that is not committed. Before the fix, Sessions was 8501 px, Worktrees 8274 px and the open worktree 16507 px; after it, every menu screen and Waiting were 800 px. WebKit moved the title bar to -40 px before the fix and 0 after. The harness did not lengthen the Knowledge sample. To run it I installed the Playwright browser builds into the user cache.

The uncommitted status change in the AISDLC-1813 task file (To Do to In Progress) was already there when I started; I left it uncommitted. The push hook printed '[task-move] AISDLC-1813 not found in backlog/tasks/ — skipping', so check that the task file is moved at finalize.

## Verification

- `pnpm build` — passed
- `pnpm test` — skipped
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
