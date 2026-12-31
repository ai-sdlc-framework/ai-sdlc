---
id: AISDLC-1974
title: 'chore(review): turn the staged shadow review on again and count only runs after the fix'
status: Done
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

- [x] #1 A test shows that `--since` leaves out earlier rounds in the cases, the bar and the security section, and that an invalid date is refused.
- [x] #2 `.ai-sdlc/review-config.yaml` has `reviewerSet: staged` and the comment.
- [x] #3 The PR body shows that AISDLC-1972 and AISDLC-1973 are on `main`.
- [x] #4 `docs/operations/staged-review.md` describes `--since`.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- DEC-0149 (staged leaves never gate). AISDLC-679 keeps the switch decision, which stays with the operator. AISDLC-1939 can sample the run if its cost is too high.

## Final Summary

## Summary

Turned the staged shadow review back on (`reviewerSet: staged`) and added `cli-reviews compare --since <ISO date>`, so rounds recorded before the AISDLC-1972 and AISDLC-1973 fixes no longer count in the cases, bar or security section. Draft PR #4529 is open.

## Changes

- .ai-sdlc/review-config.yaml
- backlog/tasks/AISDLC-1974 - staged shadow review on again.md
- docs/operations/staged-review.md
- pipeline-cli/src/attestation/reviews-compare.ts
- pipeline-cli/src/cli/reviews.ts
- pipeline-cli/src/cli/reviews.test.ts

## Design decisions

The restart time in the config comment and doc is 2026-12-31T00:26:24Z, when AISDLC-1973 (#4527) merged. `--since` goes by the staged row's timestamp, and an invalid value exits 2. The commit and PR scope is `pipeline-cli`, not the task title's `review`, because commitlint rejects `review`. The task file change is only the status moving to In Progress.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4474 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
