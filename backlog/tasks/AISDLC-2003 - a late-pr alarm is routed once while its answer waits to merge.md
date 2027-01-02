---
id: AISDLC-2003
title: 'fix(pipeline-cli): a late-pr alarm is routed once while its answer waits to merge'
status: To Do
assignee: []
created_date: '2027-01-02'
labels:
  - pipeline-cli
  - kpi
  - dispatch
priority: low
dependencies: []
references:
  - pipeline-cli/src/kpi/pr-alarms.ts
  - pipeline-cli/src/kpi/late-pr-events.ts
  - docs/operations/kpi.md
dispatchable: true
---

## Description

**Problem.** `settleLatePrAlarms` routes an unexplained late-pr alarm once. It knows that it did so only from the `routing-changed` event in the local event store (`status.escalationTier`). `cli-decisions answer --file --pr` carries the local events of the decision to the filing branch, and `removeSourceCopy` in `cli-file` then removes the local copies. Until that PR has merged and the checkout is updated, the decision reads as open and never routed, so the next tick appends both events again and sends the alarm a second time.

Seen on 2027-01-02 with DEC-0812 (PR #4639): routed at 06:02:17Z, answered at 06:03:02Z in #4645, events written again with a new time and the alarm sent again at 06:04:43Z. Each repeat costs a planner turn and leaves a second `kpi-alarm-events` and `routing-changed` event for the same decision.

**Second cause of a needless alarm.** `verdictEvents` in `late-pr-events.ts` reads the verdict of the task only from `done/` and `failed/`. `reenter` moves that verdict to `landing/<pr>/history/`, so a PR that was just sent back loses its explanation and is routed as unexplained. Seen on 2027-01-02 with DEC-0815 (PR #4667): re-entered at 19:51:31Z, routed as unexplained at 19:56:13Z.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one alarm needs one routing; the store that proves it may be emptied by a filing. 2. Deleted: the second routing. 3. Simplified: the alarm state file `<board-dir>/kpi-alarms.json` already remembers fired alarms per checkout; it remembers the routed decision too. 4. Accelerated: nothing. 5. Automated last: no new automation.

- After a routing is appended, record the decision id and the time in the alarm state file, and skip the routing when it is there. The existing `escalationTier` check stays, for a lost state file.
- Save the entry so that a failure later in the same tick does not lose it, and prune it by the rule the fired keys use.
- State in the late-pr section of `docs/operations/kpi.md` that an alarm is routed once, also while its answer waits to merge.
- In `boardEventsFor`, also read the archived verdicts of the PR in `landing/<pr>/history/` and the re-entry times in `landing/<pr>/reentered.json`, and list a re-entry as its own event kind. The one-target-period rule of `isUnexplained` stays, so a round that stalls is still routed. Add the kind to the event table in `docs/operations/kpi.md`.

**Not in this task.** What `cli-file` removes after a push (AISDLC-950), and the automatic `dismiss` after the PR has merged.

## Acceptance Criteria

- [ ] #1 An alarm is routed, its local `kpi-alarm-events` and `routing-changed` events are removed, and the next tick routes nothing and appends no event (test).
- [ ] #2 With the state file missing and the `routing-changed` event present, nothing is routed again (test).
- [ ] #3 An alarm that was never routed is still routed once, and a merged PR still closes its record with `dismiss` (test).
- [ ] #4 A late PR whose verdict was moved to `landing/<pr>/history/` by a re-entry less than one target period ago is listed as explained and not routed; after one target period it is routed once (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers this.
- **Origin.** DEC-0812, the late-pr alarm of #4639, and DEC-0815, the late-pr alarm of #4667.
- **Related.** AISDLC-1750 (completed) built the routing and the automatic close; AISDLC-950 (completed) built the removal of the local copy.
