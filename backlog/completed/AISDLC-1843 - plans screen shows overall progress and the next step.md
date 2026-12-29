---
id: AISDLC-1843
title: 'feat(desktop-app): the Plans screen shows overall progress and the next step'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - desktop-app
priority: high
dependencies:
  - AISDLC-1842
references:
  - desktop-app/DESIGN.md
  - desktop-app/src/views/RfcsView.tsx
  - control-contract/src/calls.ts
---

## Description

**Problem.** The Plans screen lists plans with a stage badge. It does not show how far all plans are together, how far one plan is without opening it, or what comes next.

**Cause.** The screen has no progress element, and the list call had no counts to show (AISDLC-1842).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one bar for all plans, one per plan and one named next step answer the request. 2. Deleted: the stage badge in the row, which the next step line replaces. 3. Simplified: the client shows the fields of the service and derives nothing. 4. Accelerated: no extra call per plan. 5. Automated: nothing.

- Above the list, show how many plans are implemented and one bar split by stage. Each legend entry shows its count and filters the list.
- Under the bar, show the next step of `nextPlanId`. A click opens that plan.
- In each row, show a small bar with landed and total tasks, and the next step under the title. A plan without tasks says so and has no bar.
- In the detail, show the bar and the next step above the open questions.
- Never use color alone: each bar has its numbers as text and a name for screen readers.

## Acceptance Criteria

- [x] #1 The operator has approved the mockup, and the approval is recorded.
- [x] #2 The bar and legend show the stage counts of the service, without retired plans (test).
- [x] #3 A legend entry filters the list and a second click clears the filter (test).
- [x] #4 The next step opens its plan (test).
- [x] #5 A plan without tasks shows no bar and no percentage (test).
- [x] #6 The screen works with the keyboard, and each bar has a text value for screen readers (test).
- [x] #7 The figures change after a task lands, without a restart of the app (test).
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-28 for progress of all plans at a glance with the next step.
- **Design.** The planner drew the mockup on 2026-12-28 and the operator approved it the same day ("Mock up approved", in the planner session). Build the Plans view as drawn. The mockup is not committed: it is `mockup.html`, with `plans-light.png` and `plans-dark.png` beside it, in the artifacts folder `_drafts/desktop-plans-extensions-2026-12-28` of the main checkout. The Extensions view in the same file is not part of this task or of this approval.
- **Overlap.** AISDLC-1816.1 changes the same view file; the board orders the two.
- **Knowledge store.** `cli-context query` returned no entries for plan progress on 2026-12-28.

## Final Summary

## Summary

Fixed the reviewer's finding: the hatch pattern now sets width="8" and height="8" as attributes, so the 'Built, not closed' bar segment and legend dot can paint. The unused .hatch CSS rule is removed and a test covers the tile size and the fill reference.

## Changes

- desktop-app/src/views/PlanProgress.tsx
- desktop-app/src/views/PlanProgress.module.css
- desktop-app/src/views/plan-progress.test.tsx

## Design decisions

Rebased onto origin/main and pushed with --force-with-lease to the existing draft PR #4351. cli-verify passed on the fix before the commit and rebase, with tests scoped to the affected files rather than the whole suite. The pre-push patch-coverage gate passed (169/169 lines). I did not check the hatch visually in a browser; the new test only checks the pattern attributes and the fill reference. In the worktree, the backlog task file (status changed to In Progress) and .ai-sdlc/reviews/aisdlc-1843.jsonl were already there as uncommitted changes, and I left them out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (209 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
