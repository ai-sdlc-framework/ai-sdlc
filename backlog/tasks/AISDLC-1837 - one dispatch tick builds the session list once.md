---
id: AISDLC-1837
title: 'fix(hierarchy): one dispatch tick builds the session list once'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - hierarchy
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/cli/hierarchy.test.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
---

## Description

**Problem.** One dispatch tick builds the full list of session rows up to five times. Under load this takes about half of the tick, so ticks run past the 30 second host limit and are aborted.

**Evidence.** On 2026-12-28 dispatch reported three failed ticks in a row (`TICK-1798452130190`), stopped in `resultHandoff`, near the end of the tick. In `tick-log.jsonl`, from 09:00Z to about 10:03Z, 61 ticks finished with a median of 25.1 s, and 25 of them took more than 30 s. The steps `restarts`, `rotations`, `rotationAlarms`, `drainStall` and `resultIdleExecutors` took a median of 13.5 s together, 54% of the tick. Load was about 46 to 57 on 12 cores.

**Cause.** `tickRows` in `pipeline-cli/src/cli/hierarchy.ts` runs `repairHierarchy` and `readStatusRows` on every call. The `sessions`, `closeRotationAlarms` and `idleExecutors` callbacks each call it, and `sessions` is used by two steps. The result part of the tick keeps its own copy (`idleRows`), but the loop before it does not share one.

**Estimate, not a measurement.** If the five builds become one, about 3 of the 25 slow ticks would still pass 30 s. This assumes each of the five steps costs about the same and does nothing else.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the steps need the session state of this tick, not a new reading for each step. 2. Deleted: the repeated builds. 3. Simplified: one shared value for the tick replaces the separate `idleRows` copy. 4. Accelerated: the tick does the work once. 5. Automated: nothing new.

- Keep the rows of `tickRows` for the length of one tick and give the same rows to every step that reads them.
- Drop the kept rows after any step of the same tick that starts, stops or restarts a session, or that changes which task a session holds, so that the next reader builds them again.
- Keep nothing between ticks.
- Do not change the restart, rotation or drain stall rules, the 30 second limit or the tick period.

## Acceptance Criteria

- [ ] #1 A test shows that a tick in which no session changes builds the rows once.
- [ ] #2 A test shows that after a restart, a spawn or a stop in the same tick, the next reader gets newly built rows.
- [ ] #3 A test shows that a second tick does not use the rows of the first.
- [ ] #4 The PR body gives the time of the five steps before and after, from `tick-log.jsonl` or a timed run on a board with at least four executors.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner after the dispatch report of 2026-12-28 10:02Z.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a check of open and completed tasks.
- **Dependency limits.** The 30 second limit belongs to the host. This task does less work inside it; it adds no throttle, delay or cap.
- **Related.** AISDLC-1834 fixes a different slow step (`promotions`). AISDLC-1681.1 moved other slow parts out of the tick. AISDLC-1830 removes one source of load.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** The restart and rotation rules stay the same, so no control is weakened.
