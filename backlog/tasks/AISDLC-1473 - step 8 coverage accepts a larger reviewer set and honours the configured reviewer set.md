---
id: AISDLC-1473
title: "Step 8 coverage accepts a larger reviewer set and honours the configured reviewer set"
status: In Progress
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
- [ ] #1 Step 8 coverage and the verdict-record `coverage.satisfied` use one predicate with `checkReviewerKindCoverage` semantics: approvals from code + test + security satisfy a correctness + security requirement; correctness + security does not satisfy a three requirement; `-codex` variants count as their role. Vitest table covers each pair.
- [ ] #2 With `AI_SDLC_REVIEWER_SET=three` (and with `reviewerSet: three` on the base), step 8 requires the three-reviewer set, the same as step 7 spawned; a test runs a code diff and a docs-only diff through step 7 and step 8 and both approve when all spawned reviewers approve.
- [ ] #3 The CI verdict checker (`requiredReviewersFor` / verdict check) accepts the same records step 8 writes: a record written under #1 or #2 is not refused at merge.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
