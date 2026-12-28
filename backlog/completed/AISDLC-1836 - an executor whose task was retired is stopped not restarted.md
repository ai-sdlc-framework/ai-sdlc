---
id: AISDLC-1836
title: 'fix(pipeline-cli): an executor whose task was retired is stopped, not restarted'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - hierarchy
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/executor-start.ts
  - pipeline-cli/src/hierarchy/executor-start.test.ts
  - pipeline-cli/src/hierarchy/ephemeral-tick.ts
---

## Description

**Problem.** When a spawned executor's task lands and its verdict is moved to `retired/`, dispatch does not stop the executor. It restarts it every few minutes. Each restart starts a model session that can claim nothing, holds an executor place, and ends with an escalation to the planner.

**Evidence.** On 2026-12-28 `ai-sdlc-executor-aisdlc-1821` was reported restarted three times as `idle-with-queue`, the last at 07:17:55Z. After the last two restarts `executor-start` exited 1 with `cannot claim AISDLC-1821: it is not in the queue or not eligible`. PR #4283 had merged at 06:51:03Z. The loop ended only when the planner ran `cli-hierarchy down ai-sdlc-executor-aisdlc-1821`.

**Cause.** Two checks both miss a retired task:

- The executor wrote a `failed` verdict at 07:11:21.808Z and it was retired at 07:11:23.083Z (`task landed`). `downFinishedExecutors` reads the verdicts through `collectVerdicts`, which did not lead to a stop. A restart then sets a new `startedAt`, so `finishedAt` also ignores any older verdict.
- `isFinished` in `executor-start.ts` accepts `done/`, or `queue/` with a landed task. A task whose files are only in `retired/` is neither, so no `finished` start record is written and `startedFinished` stays false.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: an executor pinned to one task has no work after that task lands, so a restart serves nothing. 2. Deleted: the restarts and the false escalation. 3. Simplified: one more case in the existing `isFinished`; the existing `finished` start record then stops the executor through `downFinishedExecutors`. 4. Accelerated: the executor place is free at the next tick. 5. Automated: nothing new.

- In `isFinished`, also return true when the task has landed and has no file in `queue/`, `inflight/` or `blocked/`. Use the landed task ids that the function already loads; if they do not include a task that is only in `retired/`, read the retired record and its `task landed` reason.
- A task that was retired and later queued again is not finished: the queued manifest wins, as today.
- Add no timer, no counter and no new teardown path.

## Acceptance Criteria

- [x] #1 A test shows that `executor-start` for a pinned task found only in `retired/` as landed reports FINISHED, exits 0 and writes a `finished` start record.
- [x] #2 A test shows that the next `downFinishedExecutors` stops that executor, also when its `startedAt` is newer than the verdict.
- [x] #3 A test shows that a retired task which is queued again and has not landed since is still claimed.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner from three restart notices and the escalation `AISDLC-1821-1798442299434`, 2026-12-28.
- **Related.** AISDLC-1689 added the `finished` start record; AISDLC-1417 made `downFinishedExecutors` the one teardown owner.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a check of open and completed tasks.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** No check is skipped or loosened; an executor with a claim is still never stopped by this path.

## Final Summary

## Summary

`executor-start` now reports FINISHED, exits 0 and writes a `finished` start record for a pinned task that survives only as a landed record in `retired/`, so the next tick stops the executor. The draft PR is open.

## Changes

- pipeline-cli/src/dispatch/retire-landed.ts
- pipeline-cli/src/hierarchy/executor-start.ts
- pipeline-cli/src/hierarchy/executor-start.test.ts

## Design decisions

1) FALSE ALARM TO IGNORE: a mistake in my first draft of the CLI test ran executor-start against the live dispatch board. It claimed nothing, but queued a PARENT DIRTY message to ai-sdlc-planner (message-requests/1798453731918-s2ig49, already delivered) naming this worktree's uncommitted files. The parent checkout had no tracked changes when I checked. I removed the parent-dirty-notices marker that run created; the test now uses the temp board. 2) The full `pnpm test` run (exit 0) was before the final rebases and two test-only edits (a type fix in the new tests). After those edits, executor-start.test.ts passed 48/48, tsc was clean and the pre-push gate passed. 3) The first push failed on the typecheck error. The second failed on a 30s timeout in pipeline-cli/src/cli/orchestrator.test.ts ('runs N ticks', load average about 85); it passed alone in 23.5s and the next push succeeded. 4) The task file's status change to 'In Progress' was already in the worktree and is left uncommitted; I did not move the task to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4665 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
