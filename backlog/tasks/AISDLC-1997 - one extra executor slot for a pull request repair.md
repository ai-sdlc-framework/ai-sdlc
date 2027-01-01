---
id: AISDLC-1997
title: 'feat(hierarchy): one extra executor slot for a pull request repair near the budget line'
status: To Do
assignee: []
created_date: '2026-12-31'
labels:
  - hierarchy
  - budget
priority: high
dependencies:
  - AISDLC-1993
references:
  - pipeline-cli/src/hierarchy/executor-cap.ts
  - pipeline-cli/src/hierarchy/ephemeral-tick.ts
  - pipeline-cli/src/hierarchy/loop-canary.ts
  - pipeline-cli/src/dispatch/board.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** When usage is inside the margin band around the budget line, the pacer allows one executor. A pull request that failed a check then waits for that executor to finish an unrelated task. On 2026-12-31 the repairs of #4562 and #4484 waited about 86 and 80 minutes this way. The target from opening a pull request to merging it is 1 hour.

**Operator decision (DEC-0801, option a).** In chat on 2026-12-31: "allow one extra slot for PR repairs only". AISDLC-1993 must land first, because the decision tool on main cannot record this answer. Do not start before DEC-0801 is answered with option a on main.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: usage must not run out before the reset, which still holds; that a repair waits for unrelated new work is not needed for it. 2. Deleted: that wait. 3. Simplified: no new setting and no second queue; the spawn step reads the repair mark the queue order already carries. 4. Accelerated: a repair starts at the next tick. 5. Automated: nothing new.

- **The slot.** When the pacer allowance is 1, a second executor may start only when it starts a repair and no other repair is running. New work never takes this slot, also when the running executor is itself a repair.
- **What a repair is.** A queue entry with `resume` that names the task's own pull request (`resume.prNumber`), while that pull request is open. When its state is not known, the entry is not a repair. An entry with `fixesPr` and no `resume` is new work.
- **What stays.** `executors.max`, the board ceiling and the load headroom (memory and CPU) still limit the total. A pacer allowance of 0 (the full budget hold) starts nothing, repairs included. An unlimited allowance behaves as today.
- **Readers of the cap.** The surplus step does not stop an executor that holds the extra slot. The loop canary counts as new work and never takes the slot. The handoff report, `status` and `limits` read the same function, so they cannot disagree with the spawn step.
- **Visible.** The `EXECUTOR CAP` line says when the extra slot is in use and for which task.

## Acceptance Criteria

- [ ] #1 Inside the band, with one executor on new work and an open-PR repair queued, the repair starts at the next tick (test).
- [ ] #2 Inside the band, with one executor running, queued new work does not start, whether the running one is new work or a repair (test).
- [ ] #3 With a repair running, a second repair does not take the extra slot (test).
- [ ] #4 With an allowance of 0, no repair starts (test).
- [ ] #5 `executors.max` of 1, a board ceiling of 1, or no load headroom each still prevent the second executor (test per limit).
- [ ] #6 An entry whose pull request is merged, closed or of unknown state, and an entry with only `fixesPr`, do not get the slot (test).
- [ ] #7 The surplus step does not stop the executor in the extra slot, also before it has claimed its task (test).
- [ ] #8 The loop canary does not start in the extra slot (test).
- [ ] #9 `status` names the task in the extra slot, and the handoff report and `limits` show the same cap (test).
- [ ] #10 `docs/operations/cli-hierarchy.md` describes the slot in the executor cap and cap formula sections.
- [ ] #11 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- DEC-0801: the decision, its options and its evidence. It would be proved wrong when the share of time under a full budget hold in the four weeks after the change is more than 10 points above the four weeks before it.
- Related: AISDLC-1076 (the cap), AISDLC-1083 (the surplus step), AISDLC-1743 (the canary under a limit), AISDLC-1319 (the margin band).
