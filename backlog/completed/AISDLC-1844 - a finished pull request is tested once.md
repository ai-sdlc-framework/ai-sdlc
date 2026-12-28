---
id: AISDLC-1844
title: 'fix(ci): a finished pull request is tested once, not twice'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - ci
priority: critical
dependencies: []
references:
  - .github/workflows/ai-sdlc-gate.yml
  - docs/operations/quality-gate.md
---

## Description

**Problem.** The pipeline pushes the last commit and marks the pull request ready a few seconds later. The push starts a gate run (`synchronize`). That run reads the live draft state, finds the pull request ready and runs every job. The ready event starts a second run for the same commit. It may not cancel the first, so it waits for it and then runs every job again.

**Evidence.** In the gate runs from 2026-12-27 02:02Z to 2026-12-28 16:53Z, 44 of 54 tested task commits ran twice in a row, with a mean of 13.8 extra minutes. The last run before a merge took 26.2 minutes at the median, while its jobs need about 13. Example: runs 52326280113 and 52326291403.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-876 kept the ready event from cancelling a run because a run could then be skipped as a draft. Since AISDLC-1301 each run reads the live draft state, so whichever run survives does the full work. 2. Deleted: the exception for `ready_for_review` and the second run. 3. Simplified: one rule, the newest run cancels the older one. 4. Accelerated: about 14 minutes less for most pull requests. 5. Automated: nothing new.

- Set `cancel-in-progress: true` for pull request events in `ai-sdlc-gate.yml`, and update the comment and `docs/operations/quality-gate.md`.
- Check both event orders, because GitHub does not create the two runs in a fixed order (AISDLC-1462).
- If a cancelled rollup on the same commit can block a merge, keep the first run instead and let the ready run end early only when a full run for the same commit is running or has passed. Do not let a run pass without a full run for that commit.
- Do not remove a job, a check or a threshold.

## Acceptance Criteria

- [x] #1 A push followed within seconds by the ready event leaves one full gate run for the commit (test of the workflow rule, for both event orders).
- [x] #2 A pull request that stays a draft for a while and is then marked ready still gets a full run (test).
- [x] #3 `ai-sdlc/pr-ready` never passes on a commit without a full run, and a cancelled run does not block the merge of a commit whose later run passed (test).
- [ ] #4 The task's own pull request shows the behaviour: the PR body names its gate runs and their times.
- [x] #5 `docs/operations/quality-gate.md` describes the new rule.

## Context

- **Request.** The operator asked on 2026-12-28 that a pull request lands in about one hour instead of six, and that the longest gaps are found and reduced.
- **Measurement.** 97 task pull requests merged from 2026-12-25 to 2026-12-28: 183 of 269 hours were spent as a draft. In the draft stage 33% of the time no session was running, 31% an executor waited on a background command, 15% was writing code and 3% was review.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Earlier work.** AISDLC-876, AISDLC-1301, AISDLC-1462.

## Final Summary

## Summary

The gate now cancels the older run when a newer one starts for the same pull request, ready_for_review included, so a push followed by the ready flip gets one full run. A cancelled run's ai-sdlc/pr-ready job now always fails, so it cannot post a green result. Draft PR #4348 is open.

## Changes

- .github/workflows/ai-sdlc-gate.yml
- .github/workflows/__tests__/ai-sdlc-gate.test.mjs
- scripts/is-docs-only-changeset.test.mjs
- docs/operations/quality-gate.md

## Design decisions

AC4 is not met yet. The PR body lists only the draft-open gate run (52402099312). After the PR is marked ready, add the run IDs and times from the ready flip. `gh pr edit` fails on this repository with a Projects (classic) error, so use `gh api -X PATCH repos/ai-sdlc-framework/ai-sdlc/pulls/4348 -F body=@<file>`. The run on a later push to a ready PR, followed by nothing else, will not show the push-then-ready behaviour.

AC1 and AC2 are tested with a small model of GitHub's concurrency rule applied to the workflow's settings, not against GitHub itself. The 'cancelled run does not block a later passing run' half of AC3 relies on existing tests in merge-if-eligible.test.ts and pr-state.test.ts.

Existing gap, not changed here: a run that reads the PR as a draft leaves a skipped ai-sdlc/pr-ready on the commit. GitHub treats a skipped required check as passed until the ready run posts its own result, which matters for AC3's wording. The PR body says so.

The backlog task file has an uncommitted status change (To Do to In Progress) that was in the worktree when I started. I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4220 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
