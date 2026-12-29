---
id: AISDLC-1846
title: 'fix(pipeline-cli): an interrupted pull request resumes before new work starts'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/dispatch/resume.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/next-step/next-step.ts
---

## Description

**Problem.** When a round stops, the pull request stays open with nobody working on it until another round is claimed. Some stops need no change to the code: the push waited 30 minutes for a verify slot and was refused.

**Evidence.** For pull requests merged from 2026-12-25 to 2026-12-28, 17 stops of more than 20 minutes add up to 44.7 hours. AISDLC-1810 stopped because its push ran out of slot time after review had approved it; the note for its next round says no developer round was needed. The pull requests 4252, 4257 and 4284 were ready, failed CI, and landed 11.0, 5.6 and 3.4 hours after they were first ready. Their notes say "Failed step: unknown step".

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a refused slot wait is not a failed task. 2. Deleted: the stop and the new round for a push that only ran out of waiting time. 3. Simplified: one order, unfinished pull requests first. 4. Accelerated: the time in which nobody works on an open pull request. 5. Automated: the retry of the push.

- First measure: for each stop since 2026-12-25 list the cause, the time until it was queued again and the time until it was claimed. Put the table in the PR body. AISDLC-1751 and AISDLC-1769 may have removed some causes already.
- A push refused only for a slot wait is tried again by the pipeline step in the same session, and does not end the round. Keep a limit on the total time, and report the cause when it is reached.
- In the claim order, a queued task with an open pull request goes before a task without one, in both ranking modes. Eligibility, holds, the budget floor and the executor limits stay as they are.
- When the failing CI log cannot be read, try again before the round is queued, and name the failed job from the check runs of the pull request.

## Acceptance Criteria

- [ ] #1 A push refused for a slot wait is retried and succeeds in the same round when a slot becomes free (test).
- [ ] #2 A push refused for any other reason stops as today (test).
- [ ] #3 With one free executor, a queued task with an open pull request is claimed before a task without one, in both ranking modes (test).
- [ ] #4 A held, blocked or ineligible task is not claimed because of the new order (test).
- [ ] #5 A CI failure note names the failed job when the log cannot be read (test).
- [ ] #6 The PR body holds the table of stops with cause and times.

## Context

- **Request.** The operator asked on 2026-12-28 that a pull request lands in about one hour instead of six, and that the longest gaps are found and reduced.
- **Measurement.** 97 task pull requests merged from 2026-12-25 to 2026-12-28: 183 of 269 hours were spent as a draft. In the draft stage 33% of the time no session was running, 31% an executor waited on a background command, 15% was writing code and 3% was review.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Related.** AISDLC-1769 (refused slot wait), AISDLC-1751 (red on main), AISDLC-1830 (no automatic full runs).
