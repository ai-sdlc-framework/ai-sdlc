---
id: AISDLC-1625
title: 'fix(hierarchy): loop canary stage deadlines do not count time the board was held'
status: In Progress
assignee: []
created_date: '2026-12-14'
labels:
  - hierarchy
  - canary
  - fix
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/loop-canary.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/hold.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a loop canary failure must mean the loop is broken, not that the board was held. `stepLoopCanary` (`dispatch-loop.ts`) already skips the canary while the board is held ("Never under a hold"), but `advanceCanaryRun` (`loop-canary.ts`) measures each stage deadline from the previous stage's timestamp (or `startedAt`). The first tick after the hold lifts therefore counts the whole hold and fails the run. Seen 2026-12-14: run-1797262045 started 15:27Z, the board was held until about 20:35Z, and the run failed at 21:02Z with "stage claimed missed its 15 min deadline". That escalation woke the planner for nothing. 2. Deleted: no pausing of the run file during a hold, and no new hold bookkeeping in the canary. 3. Simplified: when `stepLoopCanary` sees a running canary while held, it records the time (`run.heldSince`) once; on the first unheld tick it adds the held span to `run.heldMs` and clears `heldSince`. `advanceCanaryRun` adds `run.heldMs` to every stage deadline. A run started before the hold is still judged on the time the board was free. 4. Accelerated: none. 5. Automated: none.

## Acceptance Criteria

- [ ] #1 Test: a run started, then held for longer than the claimed deadline, then unheld and claimed within the deadline counted from the lift, passes the claimed stage.
- [ ] #2 Test: a run held and then unheld that is still unclaimed after its deadline counted from the lift fails with the existing reason.
- [ ] #3 Test: a run never held behaves as today (existing tests unchanged).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "loop canary deadline hold"` returned no entries on 2026-12-14.
- **Evidence:** `.ai-sdlc/dispatch/canary-runs/run-1797262045.json` (startedAt 2026-12-14T15:27:25Z, finishedAt 21:02:37Z, failedStage claimed); escalation `CANARY-1797262045-1797282160909.json`, raised to the planner by a watchdog escalation-to-answer report.
