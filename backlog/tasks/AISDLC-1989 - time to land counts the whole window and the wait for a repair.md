---
id: AISDLC-1989
title: 'fix(pipeline-cli): time to land covers its whole window and shows the wait for a repair'
status: In Progress
assignee: []
created_date: '2026-12-31'
labels:
  - pipeline-cli
  - kpi
  - time-to-land
priority: medium
dependencies: []
references:
  - pipeline-cli/src/kpi/stages.ts
  - pipeline-cli/src/kpi/flow.ts
  - pipeline-cli/src/cli/kpi.ts
  - docs/operations/kpi.md
dispatchable: true
---

## Description

**Problem.** The stage breakdown of the time-to-land KPI points at the wrong place. Measured on 2026-12-31:

1. **The largest stage is not real.** `cli-kpi status` shows 42% unknown. 66 of those 76 hours come from PRs that merged before stages were recorded (AISDLC-1847, landed 2026-12-29T01:40Z). For the 82 task PRs opened since, unknown is 9%.
2. **The window is cut short.** `status` reads the newest 300 PRs of any state and labels the result 7 days. It counted 111 landed task PRs; GitHub lists 197 for the same 7 days.
3. **The wait for a repair is hidden.** After a failed gate a PR stays marked ready, so the time until an executor takes the repair counts as `ready until merged`. It was 73, 81, 81 and 18 minutes on #4562, #4484, #4451 and #4463.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the owner needs the stage to act on, and today it names a gap in the records. 2. Deleted: PRs without any stage record from the stage shares. 3. Simplified: no new record; the timing log and the board already hold the repair work. 4. Accelerated: the wait is visible without a manual analysis. 5. Automated last: no new automation.

- Compute the stage shares from PRs that have a stage record, and print how many landed PRs have none. The time-to-land values themselves still count every landed PR.
- Read every PR of the window. When a limit still cuts the list, print the real start of the data instead of `7d`. Check whether the tick path that writes `kpi-flow.json` has the same limit. Add no GitHub call per tick (AISDLC-1847).
- Split the time after ready: waiting for a repair (the gate failed and no session is on the task), repair work, and ready until merged. The stages still add up to the total.
- `docs/operations/kpi.md` defines the new stages.

## Acceptance Criteria

- [ ] #1 A landed PR without a stage record changes neither the shares nor the named largest stage, and is counted in the output (test).
- [ ] #2 With more PRs in the window than one page holds, either all are counted or the output states the real start (test).
- [ ] #3 A ready PR with a failed gate and no session for 80 minutes shows 80 minutes as waiting for a repair, and the stages add up to the total (test).
- [ ] #4 The tick makes no more GitHub calls than before (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Request of the dispatch session on DEC-0702 (2026-12-31T18:45Z) to attribute the unknown stage, analysed by the planner from `kpi-observations.json` and the GitHub PR list.
- **Decisions.** DEC-0702 (open record of the late KPI).
- **Related.** AISDLC-1847 (stages), AISDLC-1846 (a task with an open PR is claimed first).
- **Not covered.** The cause of the wait: the pacer allowed one executor, and it was busy with another task. Changing that limit needs an operator decision.
