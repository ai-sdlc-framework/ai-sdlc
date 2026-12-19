---
id: AISDLC-1667
title: 'fix(dispatch): dequeue retires a stale queued manifest of a task that already landed'
status: To Do
assignee: []
created_date: '2026-12-19'
labels:
  - dispatch
priority: medium
dependencies: []
references:
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/dispatch/unland.ts
  - pipeline-cli/src/cli/dispatch.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `cli-dispatch dequeue` (`retireQueued` in `pipeline-cli/src/dispatch/board.ts`, AISDLC-907) exists so a stale queued manifest never needs a hand edit. It refuses when the task has a verdict or completion marker in `done/`, and `remove-verdict --unland` refuses a task with a merged code PR (`pipeline-cli/src/dispatch/unland.ts`). So a landed task whose manifest is back in `queue/` (AISDLC-1662 on 2026-12-19, after a watchdog requeue) has no sanctioned way out; the planner moved it to `retired/` by hand. Claim eligibility (`checkEligibility`) does not skip a queued task that is already done, so leaving it risks redoing landed work. The requirement stands. 2. Deleted: the refusal for the landed case. 3. Simplified: a landed task's queued manifest is stale by definition. 4. Accelerated: none. 5. Automated: claim also skips it.

**Change.**

1. `dequeue` retires a queued manifest when the task has a `done/` completion marker or success verdict (it still refuses an inflight claim). The retired record says "already landed".
2. `checkEligibility` returns not-eligible ("already landed") for a queued task in `doneTaskIds`, and the tick retires such a manifest on its own.

## Acceptance Criteria

- [ ] #1 Test: `dequeue` of a queued task with a completion marker retires it; an inflight claim is still refused.
- [ ] #2 Test: a queued task in `doneTaskIds` is not eligible and is retired by the tick.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** Checked on 2026-12-19; no entries.
- **Records.** AISDLC-907 (dequeue), AISDLC-1235 (unland), AISDLC-1662.
- **Operator, 2026-12-19:** "I authorize anything you need to clear the blockages."
