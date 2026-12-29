---
id: AISDLC-1855
title: 'feat(pipeline-cli): a reviewer looks at screenshots of the desktop app before a change to it lands'
status: Done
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

- [x] #1 A test shows that the review prompt of a desktop app diff holds the screenshot paths, and that the prompt of any other diff is unchanged.
- [x] #2 A test shows that a change to a shared design file gives all views and a change to one view gives only that view.
- [x] #3 A trial on the app from before AISDLC-1853 is recorded in the PR body: which of the two visible faults (rows outside the box, early wrapping) the reviewer reported.
- [x] #4 A failed capture is stated in the verdict and does not stop the review (test).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-28 for agents to find these faults by end-to-end testing.

## Final Summary

## Summary

Step 7 now captures screenshots of the desktop app views a change affects and names them in the code-reviewer and correctness-reviewer prompts. A failed capture is stated in the prompt and the verdict's harness note without stopping the review. In the trial on the app from before AISDLC-1853, the reviewer reported both faults: rows outside their box as major, early wrapping as minor.

## Changes

- ai-sdlc-plugin/agents/code-reviewer.md
- ai-sdlc-plugin/agents/correctness-reviewer.md
- desktop-app/README.md
- desktop-app/e2e/layout.e2e.test.ts
- pipeline-cli/src/next-step/review-prepare.ts
- pipeline-cli/src/steps/07-build-review-prompts.ts
- pipeline-cli/src/steps/09-iterate.ts
- pipeline-cli/src/steps/review-screenshots.ts
- pipeline-cli/src/steps/review-screenshots.test.ts
- pipeline-cli/src/types.ts

## Design decisions

Draft PR 4423 is open. cli-verify passed before the final rebase; its tests are affected-only (16270 passed), not a full `pnpm test`. The WebKit end-to-end tests passed 14 of 14, also before the rebase. The first push was blocked by a 30s timeout in pipeline-cli/src/cli/orchestrator.test.ts, which this diff does not touch; that file passed alone (30 of 30, 3.5s) and the second push passed with hooks on. The trial was one sonnet run with no control run on the fixed app, and it rated the wrapping fault only minor, noting it may be deliberate. Limits: capture runs the worktree's code, so only for sourceKind backlog (rework-pr and resume-from-draft pass none and will state 'not captured'); it runs inside Step 7 with an 8 minute limit and takes no verify slot; screenshots show the window only; cli-staged-review prompts are unchanged; codex reviewers reading the images is untested. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1855/backlog/tasks/ has an uncommitted status change to In Progress that was there before I started; I left it out of the commit.

## Verification

- `pnpm build` — passed (6141 passed)
- `pnpm test` — passed (908 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
