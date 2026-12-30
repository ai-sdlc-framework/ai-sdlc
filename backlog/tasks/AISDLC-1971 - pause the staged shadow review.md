---
id: AISDLC-1971
title: 'chore(review): pause the staged shadow review until its evidence fixes land'
status: In Progress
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

- [ ] #1 `.ai-sdlc/review-config.yaml` has no `reviewerSet` key, and the comment names AISDLC-1974.
- [ ] #2 The output of the reviewer-set classifier with the new file content shows the same gating reviewers as before and no staged run; the output is in the PR body.
- [ ] #3 The diff touches only that file and this task file.

## Context

- DEC-0149 (staged leaves never gate). AISDLC-1222 turned the run on; AISDLC-679 owns the comparison and the switch decision and stays open.
