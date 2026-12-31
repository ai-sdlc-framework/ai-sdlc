---
id: AISDLC-1991
title: 'chore(review): turn the staged shadow review on again after its coverage fixes'
status: To Do
assignee: []
created_date: '2026-12-31'
labels:
  - review
  - rfc-0052
priority: high
dependencies:
  - AISDLC-1986
  - AISDLC-1987
  - AISDLC-1990
assumes:
  - RFC-0052
references:
  - .ai-sdlc/review-config.yaml
  - docs/operations/staged-review.md
dispatchable: true
---

## Description

**Problem.** AISDLC-1990 pauses the staged shadow review. Its comparison has to start again once AISDLC-1986 and AISDLC-1987 are on `main`, and count only runs of the fixed version.

**Operator direction (2026-12-31, in chat).** The approved pause lasts until AISDLC-1986 and AISDLC-1987 land. This names the file and the change: restore `reviewerSet: staged` in `.ai-sdlc/review-config.yaml`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the comparison has to judge the fixed version. 2. Deleted: nothing; old rows stay in the ledger. 3. Simplified: the existing key and the existing `--since` option. 4 and 5: nothing further.

- Restore `reviewerSet: staged`, with a comment that gives the new start time (the later merge time of AISDLC-1986 and AISDLC-1987) and the `cli-reviews compare --bar --since` command.
- Update the start time in `docs/operations/staged-review.md` where it names the old one.

## Acceptance Criteria

- [ ] #1 `.ai-sdlc/review-config.yaml` has `reviewerSet: staged` and the comment with the new start time.
- [ ] #2 The PR body shows that AISDLC-1986 and AISDLC-1987 are on `main`, with their merge times.
- [ ] #3 `docs/operations/staged-review.md` names no older start time.
- [ ] #4 `pnpm lint && pnpm format:check` pass.

## Context

- DEC-0149 (staged leaves never gate). The bar stays 50 compared PRs at 95 percent; AISDLC-679 keeps the switch decision, which is the operator's.
- AISDLC-1974 did the same after the earlier fixes.
