---
id: AISDLC-1666
title: 'fix(hierarchy): watchdog requeue-claim requeues a live executor during a long verify run'
status: In Progress
assignee: []
created_date: '2026-12-19'
labels:
  - hierarchy
  - watchdog
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/watchdog-repairs.ts
  - pipeline-cli/src/hierarchy/watchdog-actuators.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `requeue-claim` exists so a claim whose executor died is not stuck inflight. It fires on the detail `no heartbeat` as well as `executor pid N is gone` (`repairFor` in `pipeline-cli/src/hierarchy/watchdog-repairs.ts`). On 2026-12-18 it requeued AISDLC-1662 while executor `ai-sdlc-executor-aisdlc-1662` was alive and running a long verify (no heartbeat written during the run). The executor then landed the task (PR #3757, c3ef12abe) and its queue manifest stayed behind, so the planner held the drain for about 40 hours to stop a second claim of a landed task. The requirement stands for a dead executor only. 2. Deleted: `no heartbeat` alone as a requeue trigger. 3. Simplified: requeue only when the executor process is gone (pid check), or its roster session is gone, or the heartbeat is stale AND the pid is gone. 4. Accelerated: none. 5. Automated: a missing heartbeat with a live pid becomes a report row (no repair), so a hung executor is still seen.

**Change.**

1. `requeue-claim` runs only when the claim's executor pid is not alive (or no pid is recorded and the roster has no session of that name). `no heartbeat` with a live pid is reported, not repaired.
2. Before requeueing, check whether the task already has a merged PR or a `done/` marker; if so, drop the claim (write nothing to `queue/`).
3. The executor writes a heartbeat during long verify runs if one is cheap to add; otherwise the report row says "no heartbeat, executor alive".

## Acceptance Criteria

- [ ] #1 Test: an inflight claim with no heartbeat and a live pid is not requeued and yields a report row.
- [ ] #2 Test: an inflight claim with a dead pid is requeued as today.
- [ ] #3 Test: a claim whose task has a merged PR or `done/` marker is dropped, not requeued.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "planner notify research request"` and a watchdog query checked on 2026-12-19; no entries.
- **Records.** AISDLC-1662 (the requeued task), PR #3757.
- **Operator, 2026-12-19:** "I authorize anything you need to clear the blockages."
