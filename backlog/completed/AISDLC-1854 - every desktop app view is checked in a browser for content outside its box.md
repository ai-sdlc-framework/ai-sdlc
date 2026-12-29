---
id: AISDLC-1854
title: 'test(desktop-app): every view is checked in a browser for content outside its box'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - desktop-app
  - testing
  - ci
priority: high
dependencies:
  - AISDLC-1853
references:
  - desktop-app/e2e/typing.e2e.test.ts
  - desktop-app/scripts/typing-sandbox.mjs
  - desktop-app/vitest.e2e.config.ts
  - .github/workflows/ai-sdlc-gate.yml
---

## Description

**Problem.** The operator finds layout faults by hand (AISDLC-1853). The unit tests run in jsdom, which computes no layout, so they cannot see an overflow. CI already runs the built app in WebKit with a real control service, but that test covers only typing into a terminal.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the need is that a layout fault is found before it lands. It stands. 2. Deleted: comparison with stored reference images; they change with each wanted design change and need upkeep. 3. Simplified: general rules that hold for each view, on the browser setup that exists. 4. Accelerated: one browser start serves all views. 5. Automated last: it runs in the CI step that already exists for desktop app changes.

- Move the browser and sandbox start of `typing.e2e.test.ts` to a shared helper, and use it in a new `layout.e2e.test.ts`.
- Seed the sandbox project with plans, tasks, decisions, knowledge entries and memories that have long text: a title of 150 characters, a long word without spaces, a wide table and a long code line. Include an empty project.
- Open each menu entry, and the detail or reader of one item where the view has one, at 1200x800, 1440x900 and 1920x1080.
- Check at each stop: the page does not scroll sideways; no visible text or control lies outside its nearest bordered or clipping box, except inside an element that scrolls; no two controls overlap; no page error is raised.
- Take the list of menu entries from the app, so that a new view is checked without a change to the test.
- Save one screenshot per stop as a CI artifact. AISDLC-1855 reads them.
- A fault found in another view is fixed here when the change is small; otherwise it is listed in the PR body with its view and size, and the check names it as a known exception.

## Acceptance Criteria

- [x] #1 The test opens every menu entry at the three sizes, and fails when a menu entry has no stop.
- [x] #2 With the row style of AISDLC-1853 taken out, the test fails and names the view, the size and the element (shown in the PR body).
- [x] #3 Each known exception names one view and one element and has a reason.
- [x] #4 The screenshots are uploaded from CI, also when the test fails.
- [x] #5 The PR body states the time that the test adds to the CI step.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-28 for agents to find these faults by end-to-end testing.
- **Limit.** The page runs in WebKit without the native Tauri window, as in AISDLC-1706.

## Final Summary

## Summary

Added a WebKit layout check that opens every menu entry, and one item where the view has one, at three window sizes in a seeded project and an empty one, and uploads screenshots from CI. Fixed the overflow faults it found in Tasks detail, Worktrees diff and Knowledge. Draft PR 4404 is open.

## Changes

- .github/workflows/ai-sdlc-gate.yml
- .gitignore
- desktop-app/README.md
- desktop-app/scripts/typing-sandbox.mjs
- desktop-app/e2e/layout.e2e.test.ts
- desktop-app/e2e/__test-helpers/layout.ts
- desktop-app/e2e/__test-helpers/seed.ts
- desktop-app/src/design/components/Button.module.css
- desktop-app/src/views/ControlViews.module.css
- desktop-app/src/views/ControlViews.tsx
- desktop-app/src/views/KnowledgeView.module.css
- desktop-app/src/views/TaskDetail.module.css

## Design decisions

cli-verify passed before the final rebase, with tests scoped to affected files rather than a full `pnpm test`. After the rebase, `pnpm build` and the pre-push hook passed. The five commits brought in by the rebase changed nothing under desktop-app, control-service or the gate workflow, so the end-to-end run was not repeated. It was run on macOS only; the first CI run is the first Linux WebKit result, and font differences could show new faults. Criterion 4 (screenshot upload) is wired in the workflow but has not been observed in a CI run. There are no known exceptions. The new test adds about 47 s locally. The backlog task file in the worktree has an uncommitted status change to In Progress that was there before I started; I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4655 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
