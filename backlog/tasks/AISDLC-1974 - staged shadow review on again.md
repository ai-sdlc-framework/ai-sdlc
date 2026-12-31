---
id: AISDLC-1974
title: 'chore(review): turn the staged shadow review on again and count only runs after the fix'
status: In Progress
assignee: []
created_date: '2026-12-30'
labels:
  - review
  - pipeline-cli
  - rfc-0052
priority: high
dependencies:
  - AISDLC-1971
  - AISDLC-1972
  - AISDLC-1973
assumes: [RFC-0052]
references:
  - .ai-sdlc/review-config.yaml
  - pipeline-cli/src/cli/reviews.ts
  - pipeline-cli/src/attestation/reviews-compare.ts
  - docs/operations/staged-review.md
dispatchable: true
---

## Description

**Problem.** AISDLC-1971 paused the staged shadow review. Its comparison restarts once the fixes are on `main`. The 137 rounds from before the fix would keep the 95% bar out of reach whatever the fixed version does.

**Operator direction (2026-12-30, in chat).** After the fix lands, turn the soak on again. This names the file and the change: restore `reviewerSet: staged` in `.ai-sdlc/review-config.yaml`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the soak has to judge the fixed version. 2. Deleted: nothing; old rows stay in the ledger. 3. Simplified: one start date on the existing command. 4 and 5: nothing further.

- `cli-reviews compare` takes `--since <ISO date>` and counts only rounds from then on. The bar itself (50 PRs, 95%) does not change.
- Restore `reviewerSet: staged`, with a comment that gives the restart date and the `compare --bar --since` command.

## Acceptance Criteria

- [ ] #1 A test shows that `--since` leaves out earlier rounds in the cases, the bar and the security section, and that an invalid date is refused.
- [ ] #2 `.ai-sdlc/review-config.yaml` has `reviewerSet: staged` and the comment.
- [ ] #3 The PR body shows that AISDLC-1972 and AISDLC-1973 are on `main`.
- [ ] #4 `docs/operations/staged-review.md` describes `--since`.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- DEC-0149 (staged leaves never gate). AISDLC-679 keeps the switch decision, which stays with the operator. AISDLC-1939 can sample the run if its cost is too high.
