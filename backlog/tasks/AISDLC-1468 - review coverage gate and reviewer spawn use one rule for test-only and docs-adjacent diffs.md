---
id: AISDLC-1468
title: "Review coverage gate and reviewer spawn use one rule: a test-only or docs-adjacent diff spawns correctness only but the gate demands security"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - review
  - bug
dependencies: []
references:
  - pipeline-cli/src/steps/reviewer-set.ts
  - pipeline-cli/src/attestation/review-coverage.ts
  - pipeline-cli/src/steps/07-build-review-prompts.ts
  - pipeline-cli/src/next-step/review-prepare.ts
  - pipeline-cli/src/next-step/review-finalize.ts
  - pipeline-cli/src/steps/08-aggregate-verdicts.ts
---

## Description

Reported by the ai-sdlc-enterprise planner (2026-11-28, pipeline-cli 0.47.0). `ai-sdlc-pipeline next-step` lists only `correctness-reviewer` to spawn and writes no prompt for any other reviewer. The review-coverage gate then marks every round CHANGES_REQUESTED with "missing security-reviewer", so the task never reaches a PR on its own. This hit ENT-1 (PR #119), ENT-8 (PR #124) and ENT-46 in ai-sdlc-enterprise. Each needed the missing reviewers run by hand.

Cause, confirmed on main (these files are unchanged since tag `pipeline-cli-v0.47.0`):
- Spawn side: `07-build-review-prompts.ts` (~299-306) calls `reduceForReviewScope` (`steps/reviewer-set.ts` ~584-613). For a test-only or docs-adjacent diff with no trust-chain path, and no `securityReview: always` on the base, that returns `CORRECTNESS_ONLY_REVIEWER_SET`. `selectForReview` (`next-step/review-prepare.ts` ~142-150) only filters prompts that were already built, so it cannot add the missing one. Prompt files are written only for the selected reviewers (~448-453).
- Gate side: `computeRequiredReviewers` (`attestation/review-coverage.ts` ~32-42) calls itself "the single rule" but uses `classifyReviewerSet`. That returns `CODE_TEST_MERGED_REVIEWER_SET` (correctness + security) for every non-trust-chain diff and never applies the scope reduction. `08-aggregate-verdicts.ts` (~115) and `enforceReviewerCoverage` (`review-finalize.ts` ~599-607) enforce it against the current round's verdicts.
- Result: two functions decide "who reviews" for the same diff and disagree, so the pipeline deadlocks. The reporter said it happens "on later rounds"; the code shows the same mismatch in any round for these diffs. The implementer should confirm round 1 against the ENT-1 / ENT-8 run logs.

**Five-step review (requirements first).**
1. Question: the requirement is "the reviewers the pipeline spawns are exactly the reviewers the gate requires, for the same diff". Which set is right for a test-only or docs-adjacent diff is policy. The narrowing in `reduceForReviewScope` already exists, and its docstring says the CI verifier re-derives the same classification and accepts the narrowed set.
2. Delete: the second rule. Only one function computes the reviewer set for a diff.
3. Simplify: `computeRequiredReviewers` and the spawn path call one shared function that includes the scope reduction and the base `securityReview: always` read. Keep the current behaviour of the CI verifier (`review-scope-core.mjs`).
4. Accelerate: none.
5. Automate: a property-style test that, for a table of diffs (trust-chain, code, test-only, docs-adjacent, mixed), checks that the spawned reviewer set equals the required set.

**Authority check (hard precondition).** Before you make the gate accept the narrowed set, find the decision record or task that introduced `reduceForReviewScope` (git log / blame on `reviewer-set.ts`) and cite it in the PR body. If no recorded decision authorizes correctness-only review for these diffs, do NOT widen what the gate accepts. Instead, make the spawn side build every reviewer the gate requires (tightening, class a), and say so in the PR body.

## Acceptance Criteria
- [ ] #1 One function computes the reviewer set for a diff; both `07-build-review-prompts` / `review-prepare` and `computeRequiredReviewers` use it.
- [ ] #2 Vitest table test: for trust-chain, code, test-only, docs-adjacent and mixed diffs (with and without `securityReview: always` on the base), the spawned set equals the required set.
- [ ] #3 Regression test reproducing the enterprise case: a test-only diff goes through prepare → aggregate with only the spawned reviewers approving and is not marked CHANGES_REQUESTED for a missing reviewer.
- [ ] #4 PR body cites the decision or task behind the scope reduction, or states that the spawn side was widened instead (see Authority check).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
