---
id: AISDLC-1808
title: 'feat(pipeline-cli): the executor cap follows idle CPU instead of load average'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - hierarchy
priority: high
sequenceGroup: cli-hierarchy.md
dependencies: []
references:
  - pipeline-cli/src/hierarchy/executor-cap.ts
  - pipeline-cli/src/hierarchy/executor-cap.test.ts
  - pipeline-cli/src/hierarchy/preflight.ts
  - pipeline-cli/src/hierarchy/types.ts
  - pipeline-cli/src/hierarchy/limits.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/ephemeral-tick.ts
  - pipeline-cli/src/hierarchy/watchdog.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** `loadHeadroom` allows no new executor when the one-minute load average is above the core count minus one (above 11 on 12 cores). Load average counts work that is ready to run, not unused CPU. On the night of 2026-12-26 tasks waited for hours while about a quarter of the CPU was idle. DEC-0696 replaces the load average with measured idle CPU for this cap.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the machine must not be overloaded; that stays, only the measurement changes (DEC-0696). 2. Deleted: the load average in the executor cap. 3. Simplified: idle CPU comes from the counters of `os.cpus()`, two readings and one subtraction, with no sampling process. 4. Accelerated: the queue moves when the CPU has room. 5. Automated: every tick applies it.

- Store readings of the summed `os.cpus()` times on the dispatch board. Idle percent over a window is the idle difference divided by the total difference.
- When the average idle CPU over the last 5 minutes is at least 15 percent, the headroom is the live executors plus one. Otherwise it is the live executors, so nothing new starts and nothing running is stopped.
- After an executor starts, the 5 minute window begins again at that start. One start per window.
- With no full window yet (first tick, a gap in the readings, counters that went backwards after a restart), start nothing new until 5 minutes are measured, and say so in the detail text.
- Only the tick writes readings. `status`, `limits` and the watchdog read them.
- Keep `executors.max`, the board ceiling, the pacer allowance and the 4 GiB memory floor as they are. Under the memory floor the headroom stays 0.
- `status`, the limits list and the watchdog report name the idle percent and the 15 percent limit. The watchdog must still report claimable tasks that wait because of this limit, also when the cap equals the live count and is not 0.
- Leave the resource gate of `cli-hierarchy up` in `preflight.ts` unchanged.
- Update the cap formula in `docs/operations/cli-hierarchy.md`.

## Acceptance Criteria

- [ ] #1 With load above the core count and 15 percent or more idle over 5 minutes, one more executor may start (test).
- [ ] #2 Under 15 percent idle nothing new starts and the running executors stay (test).
- [ ] #3 After a start, no second start happens until a new 5 minute window is measured (test).
- [ ] #4 `executors.max`, the board ceiling, the pacer allowance and the 4 GiB memory floor still limit the cap (test for each).
- [ ] #5 A missing, short or broken reading starts nothing new and does not throw (test).
- [ ] #6 `status`, the limits list and the watchdog report show the idle percent, and waiting tasks are reported while this limit holds them (test).
- [ ] #7 The `up` resource gate behaves as before (existing tests unchanged).
- [ ] #8 `docs/operations/cli-hierarchy.md` describes the new rule.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator approved the change in the planner session on 2026-12-26 ("yes, base the executor limit on idle CPU").
- **Authority.** DEC-0696. It loosens a limit, so it must be on main before this lands.
- **Related.** AISDLC-1076 (executor cap), AISDLC-1779 (the tick log names the limit).
- **Knowledge.** `cli-context query` returned no entry for this topic.
