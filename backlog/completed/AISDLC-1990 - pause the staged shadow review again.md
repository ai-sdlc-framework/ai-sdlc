---
id: AISDLC-1990
title: 'chore(review): pause the staged shadow review until it can cover large changes and deleted files'
status: Done
assignee: []
created_date: '2026-12-31'
labels:
  - review
  - cost
  - rfc-0052
priority: critical
dependencies: []
assumes:
  - RFC-0052
references:
  - .ai-sdlc/review-config.yaml
  - docs/operations/staged-review.md
dispatchable: true
---

## Description

**Problem.** The staged review runs beside the normal review on every trusted PR and never gates. Since its restart on 2026-12-31T00:26:24Z it blocked 6 of 10 compared cases for missing coverage and none for a finding. AISDLC-1986 (evidence budget) and AISDLC-1987 (deleted files) fix the two known causes. Until both land, each run costs review spend and adds comparison data that says nothing about the fixed version.

**Operator direction (2026-12-31, in chat).** The planner asked to pause the shadow review until AISDLC-1986 and AISDLC-1987 land; the operator said yes. This names the file and the change: remove the `reviewerSet` key from `.ai-sdlc/review-config.yaml`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the comparison is still wanted, but not of a version with known faults. 2. Deleted: the `reviewerSet: staged` line. 3. Simplified: the documented off switch, as in AISDLC-1971; no new flag. 4 and 5: nothing further.

- Remove the `reviewerSet: staged` line. Keep the file, with a comment that says the run is paused, since when, and that AISDLC-1991 turns it on again.
- Change nothing else: the classifier keeps choosing the gating reviewers, security included.

## Acceptance Criteria

- [x] #1 `.ai-sdlc/review-config.yaml` has no `reviewerSet` key, and the comment names AISDLC-1991.
- [x] #2 The PR body shows the output of the reviewer-set classifier for a backlog task with the new file content: the same gating reviewers as before and no staged run.
- [x] #3 The diff touches only that file and this task file.

## Context

- DEC-0149 (staged leaves never gate). AISDLC-679 owns the comparison and the switch decision and stays open.
- **Known effect, seen in AISDLC-1971.** Callers with no source kind, or one that is not backlog, get the set derived from the diff instead of always three reviewers. Changes to the trust chain still get three.

## Final Summary

## Summary

Removed `reviewerSet: staged` from `.ai-sdlc/review-config.yaml`, which pauses the staged shadow review; the new comment names AISDLC-1991 as the task that turns it on again. Draft PR #4595 is open, with before and after reviewer-set classifier output in the body.

## Changes

- .ai-sdlc/review-config.yaml
- backlog/tasks/AISDLC-1990 - pause the staged shadow review again.md

## Design decisions

The gating reviewers for backlog tasks are unchanged. For source kinds other than backlog, an ordinary diff now gets two reviewers (correctness and security) instead of three, because the configured `staged` used to fall back to `three`, which forced the three-reviewer set. AISDLC-1971 had the same effect, the task context acknowledges it, and the PR body states it. Trust-chain diffs still get three. The commit and PR use the scope `pipeline-cli` because commitlint rejects `review`. The task file change is status only (In Progress); it was not moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4417 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
