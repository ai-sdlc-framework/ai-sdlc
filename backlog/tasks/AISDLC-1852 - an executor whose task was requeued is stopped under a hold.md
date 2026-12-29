---
id: AISDLC-1852
title: 'fix(pipeline-cli): an executor whose finished task was requeued is stopped, also under a hold'
status: In Progress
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

- [ ] #1 A test shows that an executor without a claim is stopped when its task was requeued after its start and no verdict is left in `done/` or `failed/`, with and without a hold.
- [ ] #2 A test shows that an executor started after the requeue is not stopped before it claims.
- [ ] #3 A test shows that an executor with an inflight claim is never stopped by this rule.
- [ ] #4 The termination rule in `docs/operations/cli-hierarchy.md` names the new case.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner on 2026-12-28 during the restart the operator asked for.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a duplicate check of open and completed tasks.
- **Related.** AISDLC-1417 set the one teardown owner, AISDLC-1689 and AISDLC-1836 added the case of a finished or retired task. AISDLC-1851 fixes the false requeue that started this case.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** An executor with a claim is still never stopped by this path, and the hold still blocks claims and spawns.
