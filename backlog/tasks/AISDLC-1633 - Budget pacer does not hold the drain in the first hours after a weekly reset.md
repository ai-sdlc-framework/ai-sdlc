---
id: AISDLC-1633
title: 'fix(pipeline-cli): the budget pacer does not hold the drain in the first hours after a weekly reset'
status: To Do
assignee: []
created_date: '2026-12-15'
labels:
  - pipeline-cli
  - hierarchy
  - budget
priority: medium
dispatchable: false
dependencies: []
references:
  - pipeline-cli/src/hierarchy/budget.ts
  - pipeline-cli/src/hierarchy/executor-cap.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-15 the 7-day window reset at 19:00Z and the pacer held the drain from 19:33Z at 4% used against a line of about 1%, with the 5-hour window more than 20 points behind its line; executor cap 0 "limited by pacer allowance". The operator confirmed 4% weekly use in `/usage`, overrode the pacer (`cli-hierarchy resume --budget`) and asked for a fix. The requirement stands: a straight line from 0% makes any use above `marginPoints` (2) in the first hours of a week stop the drain. 2. Deleted: nothing; the pacer stays. 3. Simplified: the change is in `paceOf` only, chosen by DEC-0517. 4. Accelerated: none. 5. Automated: none beyond the test.

**Blocked on DEC-0517 (operator, class c: loosens a spending control).** Implement the option the operator picks; do not implement before the answer is on `main`. The planner sets `dispatchable: true` and writes the chosen option here when DEC-0517 is answered.

- a (recommended): floor the 7-day line at a configurable minimum, default 10% (`line = max(linear, floor)`), config key next to `budget.marginPoints` in `<board>/config.json`. Only the first ~16.8h of a week change.
- b: the line starts at a 5-point head start and rises to 100% at the reset.
- c: the margin starts at 10 and shrinks to 2 over the first day.
- d: config only, `marginPoints` 5; then this task only records the config change rationale (no code).

The 5-hour window, `resume --budget`, the hold reason text and the priority floor are unchanged except where the chosen option says otherwise.

## Acceptance Criteria

- [ ] #1 A `budget.test.ts` case reproduces 2026-12-15: 7-day reset 19:00Z, now 21:41Z, utilization 4%, default config; under the chosen option the pacer does not hold. A second case past the early window (e.g. day 3, 2.4 points over a margin of 2) still holds.
- [ ] #2 Status and the hold reason print the effective line, so an operator can read why it holds or not.
- [ ] #3 `docs/operations/cli-hierarchy.md` budget section states the rule and the config key (if any).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "budget pacer"` returned no entries on 2026-12-15.
- **Records.** DEC-0517 (this choice, evidence ledger checked); pacer history AISDLC-1072, 1076, 1184 (line from reset minus window), 1319 (pacer lifts its own hold), 1417.
