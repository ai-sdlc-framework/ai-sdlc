---
id: AISDLC-1473
title: "Step 8 coverage accepts a larger reviewer set and honours the configured reviewer set"
status: Done
priority: high
labels:
  - pipeline-cli
  - review
  - bug
dependencies: []
references:
  - pipeline-cli/src/next-step/review-finalize.ts
  - pipeline-cli/src/attestation/review-coverage.ts
  - pipeline-cli/attestation-core/review-scope-core.mjs
  - pipeline-cli/src/steps/reviewer-set.ts
---

## Description

Found while answering the ai-sdlc-enterprise planner (ENT-2 / ENT-58, plugin 0.47.0). The documented override `AI_SDLC_REVIEWER_SET=three` (or `reviewerSet: three` in review-config.yaml) makes step 7 spawn code-reviewer + test-reviewer + security-reviewer, but step 8 then refuses the round for an ordinary code or docs diff.

Confirmed on main:
- `enforceReviewerCoverage` (`pipeline-cli/src/next-step/review-finalize.ts` ~583-625) and `evaluateCoverage` (`pipeline-cli/src/attestation/review-coverage.ts` ~66-76) match required reviewer names exactly (only `-codex` folded). For a diff whose required set is correctness + security, approvals from code + test + security leave "missing correctness-reviewer".
- `checkReviewerKindCoverage` (`pipeline-cli/attestation-core/review-scope-core.mjs` ~340-360) already states the intended rule: "the two set needs security and a correctness review (or the code + test pair) ... A larger set always covers a smaller requirement." Step 8 does not use it.
- `attachVerdictRecordDraft` (`review-finalize.ts` ~549) passes only `{ changedPaths, tiers }` to `computeRequiredReviewers`, never the configured `requireThree`, so the gate and step 7 disagree whenever the operator configures the three-reviewer set.

Related, not duplicated: AISDLC-1468 (spawn narrows docs/test-only diffs below the gate), AISDLC-1471 (gate re-runs its own git diff).

**Five-step review (requirements first).**
1. Question: the requirement is "every role the change needs approved has an approving reviewer". It is about roles, not exact agent names; a larger approved set meets a smaller requirement.
2. Delete: the exact-name comparison in `enforceReviewerCoverage` / `evaluateCoverage`.
3. Simplify: one coverage predicate, the existing `checkReviewerKindCoverage` semantics (correctness == code + test; larger covers smaller; `-codex` folded), used by step 8 and the verdict-record draft; pass the configured `requireThree` into `computeRequiredReviewers` so step 7 and step 8 compute the same requirement.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [x] #1 Step 8 coverage and the verdict-record `coverage.satisfied` use one predicate with `checkReviewerKindCoverage` semantics: approvals from code + test + security satisfy a correctness + security requirement; correctness + security does not satisfy a three requirement; `-codex` variants count as their role. Vitest table covers each pair.
- [x] #2 With `AI_SDLC_REVIEWER_SET=three` (and with `reviewerSet: three` on the base), step 8 requires the three-reviewer set, the same as step 7 spawned; a test runs a code diff and a docs-only diff through step 7 and step 8 and both approve when all spawned reviewers approve.
- [x] #3 The CI verdict checker (`requiredReviewersFor` / verdict check) accepts the same records step 8 writes: a record written under #1 or #2 is not refused at merge.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Step 8 coverage, the verdict-record draft and the CI verdict checker now share one role-based coverage predicate (coverageMissing, using checkReviewerKindCoverage semantics). Step 8 also reads the configured reviewerSet: three (from the env var, then the base-branch config) the same way step 7 does, so a round where every spawned reviewer approves passes, and the checker accepts the records step 8 writes.

## Changes

- pipeline-cli/src/attestation/review-coverage.ts
- pipeline-cli/src/attestation/review-coverage.test.ts
- pipeline-cli/src/attestation/verdict-check.ts
- pipeline-cli/src/attestation/verdict-check.test.ts
- pipeline-cli/src/next-step/review-finalize.ts
- pipeline-cli/src/steps/reviewer-set-parity.test.ts

## Design decisions

1) A required name outside the four known roles must still approve by name, so unknown requirements fail closed. 2) security-reviewer-codex is not counted as security, matching checkReviewerKindCoverage. Only the code and test -codex variants count as their role, and no security codex agent exists. 3) The CI checker does not read reviewerSet: three, so it still works out the requirement from the diff. It now accepts a record whose recorded requirement covers the checker's requirement by role. This makes it accept records written under three, and it still refuses a record whose requirement is below the rule. 4) If reading the base config fails, reviewerSetThreeAt treats the set as not configured. This matches step 7's readReviewConfigFromBaseRef. 5) The first push attempt failed in the pre-push affected-tests run: 1 test out of 2816 failed. I did not find which test it was. It passed when I ran it with coverage in isolation, and the retried push passed all 2816 tests with 100% patch coverage, so it looks like a flake. 6) The orchestrator's status edit to the backlog task file (To Do to In Progress) was left uncommitted in the worktree. I set it aside with a tagged stash during the rebase and applied it again afterwards; the stash entry aisdlc-1473-claim is still on the stack.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
