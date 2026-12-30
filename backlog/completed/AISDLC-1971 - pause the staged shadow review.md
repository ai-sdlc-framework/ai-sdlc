---
id: AISDLC-1971
title: 'chore(review): pause the staged shadow review until its evidence fixes land'
status: Done
assignee: []
created_date: '2026-12-30'
labels:
  - review
  - cost
priority: high
dependencies: []
references:
  - .ai-sdlc/review-config.yaml
  - docs/operations/staged-review.md
dispatchable: true
---

## Description

**Problem.** The staged review runs beside the normal review on every trusted PR and never gates. Over 91 PRs (137 rounds) 10 of its 55 blocks were confirmed (18%, bar 95%), for a known cause that AISDLC-1972 and AISDLC-1973 fix. Until then each run costs review spend and adds comparison data that says nothing about the fixed version.

**Operator direction (2026-12-30, in chat).** Pause it until the fix lands, then turn the soak on again. This names the file and the change: remove the `reviewerSet` key from `.ai-sdlc/review-config.yaml`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the comparison is still wanted, but not of a version with a known fault. 2. Deleted: the `reviewerSet: staged` line. 3. Simplified: the documented off switch, no new flag. 4 and 5: nothing further.

- Remove the `reviewerSet: staged` line. Keep the file, with a comment that says the run is paused, since when, and that AISDLC-1974 turns it on again.
- Change nothing else: the classifier keeps choosing the two or three gating reviewers, security included.

## Acceptance Criteria

- [x] #1 `.ai-sdlc/review-config.yaml` has no `reviewerSet` key, and the comment names AISDLC-1974.
- [ ] #2 The output of the reviewer-set classifier with the new file content shows the same gating reviewers as before and no staged run; the output is in the PR body.
- [x] #3 The diff touches only that file and this task file.

## Context

- DEC-0149 (staged leaves never gate). AISDLC-1222 turned the run on; AISDLC-679 owns the comparison and the switch decision and stays open.

## Final Summary

## Summary

Removed `reviewerSet: staged` from `.ai-sdlc/review-config.yaml`; the comment says the shadow run is paused since 2026-12-30 and names AISDLC-1974. Gating reviewers on the backlog execute path are unchanged, but callers with no source kind or a non-backlog one now get the diff-derived set instead of always three.

## Changes

- .ai-sdlc/review-config.yaml
- backlog/tasks/AISDLC-1971 - pause the staged shadow review.md

## Design decisions

AC2 is met only for the backlog execute path, so I left it out of acceptanceCriteriaMet. There the classifier gives the same two or three gating reviewers as before and no staged run; the output is in the PR body. Outside that path, a configured `staged` used to fall back to `three`, which counted as require-three. Without the key, an ordinary diff now gets correctness plus security instead of code, test and security. This affects calls with no source kind, such as `cli-attestation reviewer-set` and `deriveReviewerSetFromGit` in orchestrator reconcile, and non-backlog sources such as issues. Trust-chain diffs still get three. Adding `reviewerSet: three` would keep three on those paths but would also force three on backlog work, so I did not add it; the planner or operator should confirm this is acceptable before merge. The commit subject has no scope because commitlint rejects `review`. The task file status is In Progress and the file is still in backlog/tasks/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4341 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
