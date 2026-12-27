---
id: AISDLC-1761
title: 'fix(pipeline-cli): a fixes-pr chain continues after a verdict that has no fixesPr'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - dispatch
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/dispatch/complete.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** AISDLC-1717 lets a queued task follow another task on the same target PR before that PR merges. The rule compares the follower's `fixesPr` with the `fixesPr` in the done verdict. `writeVerdict` adds that field only when it writes the verdict, so a verdict written by an older version never has it, and the follower is held until the target PR itself merges.

**Seen.** Reported by an adopter on 0.56.1 (2026-12-25) and checked on their board:

- The done verdict was written on 0.56.0. Its outcome is `success`, it has a `prNumber`, and it has no `fixesPr`.
- The manifest kept beside it in `done/` does have `fixesPr` and `prHeadRef`.
- The follower has the same `fixesPr` and is held with `waiting for <task> to land`.

**Why the manifest alone is not enough.** The old version delivered on a separate PR stacked on the target branch, so `prNumber` differs from `fixesPr`. That stacked PR is still open. Releasing the follower because the manifest names the target PR would start it on a branch without the earlier task's work.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a follower needs the earlier work on the target branch, not a field in a file. That is the condition to test. 2. Deleted: a new backfill command, and any hand edit of a verdict. 3. Simplified: the eligibility rule in `checkEligibility` does not change; only the missing field is filled in. 4. Accelerated: the follower starts on the pass after the work reaches the target branch, not when the target PR merges. 5. Automated: reconcile does it with facts it can check.

In a reconcile pass, take each `done/` verdict with outcome `success`, no `landed` and no `fixesPr`, whose done manifest has `fixesPr`. Write the manifest's `fixesPr` to the verdict with `patchDoneVerdict` when one of these holds:

- the verdict's `prNumber` equals the manifest's `fixesPr`; or
- the PR in `prNumber` is merged and its base branch is the manifest's `prHeadRef`.

Otherwise leave the verdict as it is, and the follower stays held. A missing `prNumber`, a missing or unreadable manifest, or a failed GitHub read also leaves it as it is. Read GitHub only for verdicts that match, so a board without such a verdict makes no extra call.

A stacked PR merged into the target branch is not landed on `main`: this change must not set `landed` or complete the task.

Out of scope: merging a stacked PR (the merge gate still refuses a base other than `main`), and changes to the rule from AISDLC-1717.

## Acceptance Criteria

- [x] #1 A verdict without `fixesPr` whose `prNumber` equals the manifest's `fixesPr` gets the field in one reconcile pass, and a follower with the same `fixesPr` becomes eligible (test).
- [x] #2 A verdict whose stacked PR is merged into the manifest's `prHeadRef` gets the field, and the follower becomes eligible while the target PR is still open (test).
- [x] #3 The follower stays held while the stacked PR is open, closed without a merge, or merged into another branch (a test for each).
- [x] #4 A missing `prNumber`, a missing or unreadable manifest, or a failed GitHub read leaves the verdict unchanged and does not fail the pass (tests).
- [x] #5 The backfill sets no `landed` value and does not complete the task (test).
- [x] #6 A board with no matching verdict makes no extra GitHub call, and a second pass changes nothing (test).
- [x] #7 `docs/operations/cli-hierarchy.md` describes the backfill next to the chain rule.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Related.** AISDLC-1717 added the chain rule and the `fixesPr` field on verdicts.
- **Knowledge store.** `cli-context query "stacked pull request fixesPr delivered task releases follower"` returned no entries on 2026-12-25.

## Final Summary

## Summary

Fixed the round 1 finding from both reviewers: the backfill's GitHub cache key now includes the PR number, so each stacked PR is read separately. Added a test with one merged and one open stacked PR in the same pass, in both orders.

## Changes

- pipeline-cli/src/hierarchy/backfill-fixes-pr.ts
- pipeline-cli/src/hierarchy/backfill-fixes-pr.test.ts
- pipeline-cli/src/hierarchy/backfill-fixes-pr.test.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/dispatch/board.ts
- docs/operations/cli-hierarchy.md

## Design decisions

Resumed round: committed and not pushed, so the orchestrator must push. The branch was rebased onto origin/main, which changed the first commit's SHA to 106efc94b, so the push needs --force-with-lease. Two items in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1761 are left uncommitted because this round did not create them: the task file's status change to In Progress and the untracked .ai-sdlc/reviews/aisdlc-1761.jsonl.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29184 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
