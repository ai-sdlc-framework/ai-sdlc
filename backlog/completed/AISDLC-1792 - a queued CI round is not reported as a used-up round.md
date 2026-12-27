---
id: AISDLC-1792
title: 'fix(pipeline-cli): a queued CI round is not reported as a used-up round'
status: Done
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reconcile.test.ts
---

## Description

**Problem.** A PR can be held for the planner with `ci-rounds@2` while its first CI round is still queued and no executor has started it.

`guardCiRounds` in `reconcile.ts` treats a round as already ordered only when the latest action of the landing record is `reenter` on the same head. When a later pass records another action, the next red check finds an earlier round on the same head and reads it as "the executor pushed nothing". `decide` returns `none` for a claimed (inflight) round, and has no such rule for a queued one.

A call of `decide` with a queued manifest, a red check, and a history of `reenter` then `none` on one head returned `route-to-planner`, `ci-rounds@2`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a round counts against the limit only after somebody could work on it. 2. Deleted: the false hold and the planner's manual release. 3. Simplified: the queued manifest is read like the inflight one. 4. Accelerated: the planner gets no notice for waiting work. 5. Automated: nothing.

A `real-failure` on a task PR whose manifest is in the queue gets action `none`, with a note that the round is waiting for an executor. The round limit and the same-head rule apply again once no manifest is queued or claimed.

A round that waits too long in the queue is the job of the existing queue alarms. This task adds none.

## Acceptance Criteria

- [x] #1 A red PR with a queued round and another action recorded in between is not routed (test with the history above).
- [x] #2 After the round was claimed and ended with no new head, the PR is still routed with `ci-rounds@2` (test).
- [x] #3 A fourth round is still refused (test).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Seen by the planner and listed for filing on 2026-12-26. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1231, AISDLC-1238, AISDLC-1382.
- **Control.** The round limit is unchanged. Only a round that has not started stops counting as finished.

## Final Summary

## Summary

A CI round that was ordered for the current head and is still queued is now waited for, even if a later pass recorded another action. The PR is no longer held for the planner with ci-rounds@2 in that case. Draft PR opened.

## Changes

- pipeline-cli/src/hierarchy/reconcile.ts
- pipeline-cli/src/hierarchy/ci-round.test.ts

## Design decisions

The tests are in ci-round.test.ts, where the existing round-bound tests are, not in reconcile.test.ts. The full verification ran before the rebase, which brought in one desktop-app commit (#4220); the pre-push checks then passed, with 100% patch coverage on reconcile.ts. The task file under backlog/tasks has an uncommitted status change (To Do to In Progress) that I did not make; I left it out of the commit, and it has not been moved to backlog/completed.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4558 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
