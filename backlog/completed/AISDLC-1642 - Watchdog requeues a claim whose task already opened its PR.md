---
id: AISDLC-1642
title: 'fix(hierarchy): the watchdog requeue-claim repair requeues a task that already opened its PR'
status: Done
assignee: []
created_date: '2026-12-16'
labels:
  - hierarchy
  - watchdog
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/watchdog-repairs.ts
  - pipeline-cli/src/hierarchy/watchdog-actuators.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-16 the board showed nothing inflight and 8 queued while AISDLC-1635 and AISDLC-1638 sat back in `queue/` with no verdict, although each had already opened its PR (#3682 and #3683). The watchdog's `requeue-claim` repair requeued 1638 at 2026-12-16T00:45:19Z ("requeued, retry 1"); 1635's queue file was rewritten at 00:40Z. Requeueing a claim is right when the executor died before delivering; it is wrong when the task already delivered, because a second executor then re-runs finished work and can open a duplicate PR. The requirement stands: a claim whose task has an open PR must never return to the queue. 2. Deleted: the requeue for a delivered task. 3. Simplified: one check before the requeue, not a new repair. 4. Accelerated: none. 5. Automated: the delivered case records a success verdict with the PR number, so the slot frees without a person.

`repairFor` in `watchdog-repairs.ts` picks `requeue-claim` on the detail `executor pid N is gone` or `no heartbeat` alone, and `requeueClaim` in `watchdog-actuators.ts` checks only the retry limit. Neither asks whether the task's branch (the manifest's `branch`) already has an open or merged PR.

**Change.**

1. Before requeueing, look up a PR for the claim's branch (reuse the board's existing gh cache or PR lookup, not a new uncached call per tick).
2. Open or merged PR found: do not requeue; write the success verdict the executor would have written (taskId, prNumber, outcome `success`, a note naming the repair) so the tick retires the claim as delivered.
3. No PR: requeue as today.

## Acceptance Criteria

- [x] #1 A test: a claim with no heartbeat whose branch has an open PR is not requeued; a success verdict carrying that PR number is written instead.
- [x] #2 A test: the same with a merged PR gives the same result.
- [x] #3 A test: a claim with no heartbeat and no PR is requeued as before, and the retry limit still applies.
- [x] #4 The PR lookup uses the existing cached path; no new gh call is made per tick per claim (shown by a test or the gh-calls log).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "watchdog requeue claim open PR"` returned no entries on 2026-12-16.
- **Observed.** `.ai-sdlc/dispatch/watchdog.jsonl` repairAttempt `requeue-claim` AISDLC-1638 at 2026-12-16T00:45:19.647Z; earlier requeues of AISDLC-1565 (2026-12-14) and AISDLC-1624 (2026-12-14). PRs #3682 (1635) and #3683 (1638) open at the time.
- **Records.** DEC-0401 (planner files one automation task per watchdog gap kind it does not know). Executor cap limited by load headroom; no change to the limit without the operator.

## Final Summary

## Summary

Fixed the round 1 finding on the watchdog requeue-claim repair. A failed or unreadable PR lookup is now recorded as `skipped`, so it no longer counts toward the three-failure limit and a later run asks again. The open-gap line still shows the lookup error.

## Changes

- pipeline-cli/src/hierarchy/watchdog-actuators.ts
- pipeline-cli/src/hierarchy/watchdog-repairs.ts
- pipeline-cli/src/hierarchy/watchdog-repairs.test.ts
- pipeline-cli/src/hierarchy/pr-snapshot.ts
- pipeline-cli/src/cli/hierarchy.ts
- docs/operations/cli-hierarchy.md
- docs/operations/gap-watchdog-runbook.md

## Design decisions

A new test fails the lookup for five runs, then has gh recover after the negative-cache TTL, and the claim is requeued. It also shows gh is called only once during those five runs. build, test, lint, format:check and dark-code:check passed before the rebase onto one new origin/main commit; they were not re-run in full after it. The pre-push patch-coverage gate ran on the rebased tree and passed. I pushed the branch myself with a lease push. Two worktree items are left uncommitted and were not created by this round: the status change to In Progress in the AISDLC-1642 task file, and the untracked .ai-sdlc/reviews/aisdlc-1642.jsonl.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
