---
id: AISDLC-1471
title: "Review coverage gate reuses the changed-path list step 7 computed instead of re-running git diff"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - review
  - bug
dependencies: []
references:
  - pipeline-cli/src/next-step/review-finalize.ts
  - pipeline-cli/src/steps/07-build-review-prompts.ts
  - pipeline-cli/src/steps/reviewer-set.ts
  - pipeline-cli/src/attestation/review-coverage.ts
  - pipeline-cli/attestation-core/review-scope-core.mjs
---

## Description

Reported by the ai-sdlc-enterprise planner (plugin 0.47.0, 2026-11-29): enterprise task ENT-2, PR #161, verdict iterate-needed at 01:57:35Z. Step 7 ran correctness-reviewer + security-reviewer for 2 rounds; both approved; the coverage gate then required code-reviewer + test-reviewer + security-reviewer and refused. No review-config.yaml, no AI_SDLC_REVIEWER_SET. Every task routed to the two-reviewer set can stall the same way.

Different from AISDLC-1468 (rule disagreement for test-only and docs-adjacent diffs). Here both sides use the same rule (`classifyReviewerSet` -> `requiredReviewerKind`), but feed it different path lists. Confirmed on main (unchanged since ai-sdlc-plugin-v0.47.0):
- Step 7 (`07-build-review-prompts.ts` ~118-122, ~192-211) runs `git -c core.quotePath=false diff --name-only -z --no-renames refs/remotes/origin/<target>...HEAD` in `opts.worktreePath` (AISDLC-638.1 fully qualified the ref).
- The gate draft (`attachVerdictRecordDraft`, `review-finalize.ts` ~534-552) re-runs `git diff --name-only origin/<target>...HEAD` in `state.worktreePath`: short ref (a local `origin/main` branch or tag shadows it), no `-z`/`--no-renames`/quotePath, a possibly stale working directory, and HEAD at finalize time. A failed diff becomes `null` -> `diff-unavailable` -> three reviewers; an empty one -> `no-changed-files` -> three. Also reached from `next-step.ts` ~669, `workflow/execute-host.ts` ~376, `ship.ts` ~515.
- The gate's match (`evaluateCoverage` `review-coverage.ts` ~66-76, `enforceReviewerCoverage` `review-finalize.ts` ~583-622) is by name only; the `requiredReviewerKind` reason is not carried into `coverage`, so the operator cannot see why three were required.

Which trigger fired on ENT-2 is not known from here (no run logs); the fix removes all three.

**Five-step review (requirements first).**
1. Question: the requirement is "the gate checks the reviewers that the reviewed diff requires". The reviewed diff is the one step 7 computed; recomputing it is not required.
2. Delete: the second `git diff` in `attachVerdictRecordDraft`.
3. Simplify: persist step 7's changed-path list (and the head sha it was computed at) in pipeline state; the gate reads it. If HEAD moved since step 7, recompute with step 7's own helper (same fully qualified ref, flags, worktree), never a second implementation. Carry the `requiredReviewerKind` reason into the coverage result and the refusal message.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [ ] #1 The gate's required set comes from the same changed-path list step 7 used (persisted with its head sha); when HEAD changed, it recomputes through step 7's helper. No second `git diff` implementation remains in `review-finalize.ts`; callers in `next-step.ts`, `execute-host.ts`, `ship.ts` go through it.
- [ ] #2 Vitest: a worktree where a local branch named `origin/main` exists, and one where `state.worktreePath` is stale, both yield the same required set at the gate as at step 7 (two-reviewer for an ordinary code diff); the ENT-2 shape (two approvals from correctness + security, code diff) passes coverage.
- [ ] #3 A coverage refusal names the classifier reason (`diff-unavailable`, `no-changed-files`, `trust-chain-path`, ...) and the paths it used.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
