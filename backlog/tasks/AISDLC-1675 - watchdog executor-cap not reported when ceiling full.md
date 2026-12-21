---
id: AISDLC-1675
title: 'fix(hierarchy): watchdog does not report executor-cap 0 while the executor ceiling is already filled by an inflight task'
status: To Do
assignee: []
created_date: '2026-12-20'
labels:
  - fix
  - hierarchy
  - watchdog
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/executor-cap.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the component-liveness row in `pipeline-cli/src/hierarchy/handoff-readers.ts` pushes an `executor-cap` item when the cap is 0, tasks are queued, and one is claimable. It sends the planner a watchdog report after three host ticks. On 2026-12-20 it fired twice while AISDLC-1670 was inflight under a board ceiling of 1. The cap was 0 because `loadHeadroom` in `executor-cap.ts` returns 0 when the one-minute load reaches the core count, and the running executor's own build raised the load. A higher cap would not have started another executor, because the only slot was in use, so the report asked for an action that did nothing. 2. Deleted: the report in that case. 3. Simplified: skip the `executor-cap` item when the inflight count is at or above the smaller of `executors.max` and the board ceiling. The existing hold and dependency-held exceptions stay. 4. Accelerated: none. 5. Automated: none.

## Context

- Knowledge store: `cli-context query "watchdog executor cap load headroom"` returned no entries on 2026-12-20.
- Watchdog reports 1797789063929-ded8lo and 1797789336119-yfhdsv (2026-12-20): cap 0 limited by load headroom, ceiling 1, AISDLC-1670 inflight.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 With board ceiling 1, one inflight task, one claimable queued task and load at or above the core count, the component-liveness row has no `executor-cap` item.
- [ ] #2 With no inflight task, one claimable queued task and load at or above the core count, the `executor-cap` item is still reported (regression test).
- [ ] #3 With `executors.max` 3, no ceiling, one inflight task and load headroom 0, the item is still reported, because free slots exist.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
