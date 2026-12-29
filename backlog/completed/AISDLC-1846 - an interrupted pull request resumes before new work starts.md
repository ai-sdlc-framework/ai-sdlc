---
id: AISDLC-1846
title: 'fix(pipeline-cli): an interrupted pull request resumes before new work starts'
status: Done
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

- [x] #1 A push refused for a slot wait is retried and succeeds in the same round when a slot becomes free (test).
- [x] #2 A push refused for any other reason stops as today (test).
- [x] #3 With one free executor, a queued task with an open pull request is claimed before a task without one, in both ranking modes (test).
- [x] #4 A held, blocked or ineligible task is not claimed because of the new order (test).
- [x] #5 A CI failure note names the failed job when the log cannot be read (test).
- [x] #6 The PR body holds the table of stops with cause and times.

## Context

- **Request.** The operator asked on 2026-12-28 that a pull request lands in about one hour instead of six, and that the longest gaps are found and reduced.
- **Measurement.** 97 task pull requests merged from 2026-12-25 to 2026-12-28: 183 of 269 hours were spent as a draft. In the draft stage 33% of the time no session was running, 31% an executor waited on a background command, 15% was writing code and 3% was review.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Related.** AISDLC-1769 (refused slot wait), AISDLC-1751 (red on main), AISDLC-1830 (no automatic full runs).

## Final Summary

## Summary

A push refused only for a verify-slot wait is now retried in the same round, a queued task with an open pull request is claimed first in both ranking modes, and a CI round note names the failed job from the pull request's check runs when the log cannot be read. The PR body holds the table of stops since 2026-12-25 with cause and times.

## Changes

- pipeline-cli/src/runtime/trusted-push.ts
- pipeline-cli/src/next-step/ship.ts
- pipeline-cli/src/next-step/ship.test.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/dispatch/open-pr-order.test.ts
- pipeline-cli/src/hierarchy/ci-round.ts
- pipeline-cli/src/hierarchy/ci-round.test.ts
- docs/operations/cli-hierarchy.md
- docs/operations/session-hierarchy.md

## Design decisions

Draft PR 4353. cli-verify passed before the rebase onto origin/main; the pre-push hook passed on the rebased head (patch coverage 110/110). The full verify was not re-run after the rebase.

For reviewers:
1. The open-PR order comes before `wave`.
2. The slot retry is capped at 3 hours from the first attempt, then the run stops with cause `verify-slot-refused`, which the playbook re-queues.
3. The `ship` push timeout rose from 30 to 60 minutes, so the hook can report its refusal before the process is killed.
4. Step 11 pushes that pass no timeout still use the runner's 60 s default, so the retry does not help a slot wait there.
5. In the AC6 table, "claimed" is a proxy (first transcript activity in the task worktree after the re-queue), with several rows "not seen". The task's 17 stops and 44.7 hours figure was not reproduced.

The task file's uncommitted status change (To Do to In Progress) was already in the worktree and is left uncommitted; the task file was not moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (6762 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
