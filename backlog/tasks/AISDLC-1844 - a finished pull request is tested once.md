---
id: AISDLC-1844
title: 'fix(ci): a finished pull request is tested once, not twice'
status: In Progress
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

- [ ] #1 A push followed within seconds by the ready event leaves one full gate run for the commit (test of the workflow rule, for both event orders).
- [ ] #2 A pull request that stays a draft for a while and is then marked ready still gets a full run (test).
- [ ] #3 `ai-sdlc/pr-ready` never passes on a commit without a full run, and a cancelled run does not block the merge of a commit whose later run passed (test).
- [ ] #4 The task's own pull request shows the behaviour: the PR body names its gate runs and their times.
- [ ] #5 `docs/operations/quality-gate.md` describes the new rule.

## Context

- **Request.** The operator asked on 2026-12-28 that a pull request lands in about one hour instead of six, and that the longest gaps are found and reduced.
- **Measurement.** 97 task pull requests merged from 2026-12-25 to 2026-12-28: 183 of 269 hours were spent as a draft. In the draft stage 33% of the time no session was running, 31% an executor waited on a background command, 15% was writing code and 3% was review.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Earlier work.** AISDLC-876, AISDLC-1301, AISDLC-1462.
