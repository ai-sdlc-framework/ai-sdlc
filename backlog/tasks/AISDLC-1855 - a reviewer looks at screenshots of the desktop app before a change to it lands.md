---
id: AISDLC-1855
title: 'feat(pipeline-cli): a reviewer looks at screenshots of the desktop app before a change to it lands'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - desktop-app
  - review
priority: medium
dependencies:
  - AISDLC-1854
references:
  - pipeline-cli/src/steps/07-build-review-prompts.ts
  - ai-sdlc-plugin/agents/correctness-reviewer.md
  - desktop-app/e2e/typing.e2e.test.ts
---

## Description

**Problem.** Reviewers read the diff of a desktop app change and never see the result. A rule in a test finds content outside its box, but not a view that is hard to read, such as text that wraps at 40 percent of the window (AISDLC-1853).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: someone other than the operator must look at the screen before a change lands. It stands. 2. Deleted: a separate visual reviewer; the correctness reviewer can already open images. 3. Simplified: the screenshots of AISDLC-1854 are used, with no second capture. 4. Accelerated: only a change under `desktop-app/src` has this step, and only the views it can affect are opened. 5. Automated last: it is part of the existing review.

- For a diff that touches `desktop-app/src`, make the screenshots in the task worktree before the review and give their paths to the correctness reviewer. A change to shared design files gives all views; a change to one view gives that view.
- Ask the reviewer to open them and to report text that is cut, overlaps, wraps too early or leaves its box, and controls that cannot be reached. Each finding names the screenshot.
- When the screenshots cannot be made, the review goes on and the verdict says that no screenshot was seen.

## Acceptance Criteria

- [ ] #1 A test shows that the review prompt of a desktop app diff holds the screenshot paths, and that the prompt of any other diff is unchanged.
- [ ] #2 A test shows that a change to a shared design file gives all views and a change to one view gives only that view.
- [ ] #3 A trial on the app from before AISDLC-1853 is recorded in the PR body: which of the two visible faults (rows outside the box, early wrapping) the reviewer reported.
- [ ] #4 A failed capture is stated in the verdict and does not stop the review (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-28 for agents to find these faults by end-to-end testing.
