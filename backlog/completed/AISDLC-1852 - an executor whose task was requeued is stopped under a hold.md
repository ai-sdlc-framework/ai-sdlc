---
id: AISDLC-1852
title: 'fix(pipeline-cli): an executor whose finished task was requeued is stopped, also under a hold'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/ephemeral-tick.ts
  - pipeline-cli/src/hierarchy/dispatch-loop-ephemeral.test.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** An executor can stay alive without a task while the board is held. A drain that waits for zero executors then never ends: the executor waits for the hold to lift, and the hold waits for the executor to go away.

**Evidence.** On 2026-12-28 AISDLC-1830 wrote a `success` verdict at 20:29:09Z. At 20:29:38Z the reconciler requeued the task and moved the verdict to `landing/4313/history/`. The executor cleared, ran `executor-start`, was told the board is held, and went idle. It was still in the roster at 20:41Z. The restart of the hierarchy went on only after the planner ran `cli-hierarchy down ai-sdlc-executor-aisdlc-1830`.

**Cause.** `downFinishedExecutors` stops an executor when it finds a verdict in `done/` or `failed/` that is newer than its start. The `seen` argument keeps verdicts that the failure playbook removes in the same tick, but not a verdict that the reconciler moves away before the tick reads it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one executor serves one attempt of one task (AISDLC-1417), so it has no work after its task is requeued. It stands. 2. Deleted: the dependence on a verdict file that another part may already have moved. 3. Simplified: one more durable fact in the existing teardown rule. 4. Accelerated: the executor place is free at the next tick and a drain ends by itself. 5. Automated: nothing new; the one teardown owner stays `downFinishedExecutors`.

- Also stop a dynamic executor that holds no claim when its task is in `queue/` with a `resume.resumedAt` at or after the executor's `startedAt`.
- An executor that was started for the requeued task has a later `startedAt` and is not stopped.
- Add no timer, no counter and no second teardown path. Update the termination rule in `cli-hierarchy.md`.

## Acceptance Criteria

- [x] #1 A test shows that an executor without a claim is stopped when its task was requeued after its start and no verdict is left in `done/` or `failed/`, with and without a hold.
- [x] #2 A test shows that an executor started after the requeue is not stopped before it claims.
- [x] #3 A test shows that an executor with an inflight claim is never stopped by this rule.
- [x] #4 The termination rule in `docs/operations/cli-hierarchy.md` names the new case.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner on 2026-12-28 during the restart the operator asked for.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a duplicate check of open and completed tasks.
- **Related.** AISDLC-1417 set the one teardown owner, AISDLC-1689 and AISDLC-1836 added the case of a finished or retired task. AISDLC-1851 fixes the false requeue that started this case.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** An executor with a claim is still never stopped by this path, and the hold still blocks claims and spawns.

## Final Summary

## Summary

An executor with no inflight claim is now stopped when its task was sent back to the queue after it started, with or without a hold, even if no verdict is left in done/ or failed/. The termination rule in docs/operations/cli-hierarchy.md names the new case.

## Changes

- pipeline-cli/src/hierarchy/ephemeral-tick.ts
- pipeline-cli/src/hierarchy/dispatch-loop-ephemeral.test.ts
- pipeline-cli/src/dispatch/requeue.ts
- pipeline-cli/src/dispatch/types.ts
- spec/schemas/dispatch-manifest.v1.schema.json
- reference/src/core/generated-schemas.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The rule reads resume.resumedAt (resume, reenter, red-main release) or a new optional manifest field, requeuedAt, stamped by requeueFailed. The schema and generated schemas are updated for it. A first enqueue has neither, so an executor still waiting for its task is not stopped. requeueInflight and releaseInflight are unchanged, because they return an unfinished claim.

Test runs: cli-verify passed build and tests (2175), then failed lint on a direct clock read in requeue.ts. I fixed that and re-ran lint, format:check and the targeted tests, not the whole of cli-verify. One pre-push run had a 30s timeout in src/cli/orchestrator.test.ts, which this change does not touch. The later pre-push run passed all 6842 related pipeline-cli tests with 100% patch coverage.

The backlog task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1852/backlog/tasks/) has an uncommitted status change to In Progress that I did not make; I left it out of the commit for finalize to handle.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (9017 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
