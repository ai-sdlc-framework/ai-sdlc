---
id: AISDLC-1633
title: 'fix(pipeline-cli): the budget pacer does not hold the drain in the first hours after a weekly reset'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - pipeline-cli
  - hierarchy
  - budget
priority: medium
dispatchable: true
dependencies: []
references:
  - pipeline-cli/src/hierarchy/budget.ts
  - pipeline-cli/src/hierarchy/executor-cap.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-15 the 7-day window reset at 19:00Z and the pacer held the drain from 19:33Z at 4% used against a line of about 1%, with the 5-hour window more than 20 points behind its line; executor cap 0 "limited by pacer allowance". The operator confirmed 4% weekly use in `/usage`, overrode the pacer (`cli-hierarchy resume --budget`) and asked for a fix. The requirement stands: a straight line from 0% makes any use above `marginPoints` (2) in the first hours of a week stop the drain. 2. Deleted: nothing; the pacer stays. 3. Simplified: the change is one floor on the 7-day line in `paceOf` (`pipeline-cli/src/hierarchy/budget.ts` line 216) plus its config key, chosen by DEC-0520. 4. Accelerated: none. 5. Automated: none beyond the test.

**Precondition:** the DEC-0520 answer `a` is recorded on `main` (class c: it loosens a spending control). DEC-0520 supersedes DEC-0517. If the answer is not on `main`, stop and return `prUrl: null` naming DEC-0520.

**Change (DEC-0520 a).** Floor the 7-day line at a configurable minimum, default 10 percent: `line = max(linear, floor)`. The config key sits next to `budget.marginPoints` in `<board>/config.json` (`resolveMargins`, `budget.ts` line 172). With the default, only the first 16.8h of a week change. The 5-hour window, `resume --budget`, the hold reason format and the priority floor are unchanged.

## Acceptance Criteria

- [x] #1 A `budget.test.ts` case reproduces 2026-12-15: 7-day reset 19:00Z, now 21:41Z, utilization 4%, default config; the pacer does not hold (it fails before the fix). A second case past the early window (day 3, 2.4 points over a margin of 2) still holds.
- [x] #2 The floor is read from `<board>/config.json` `budget`, defaults to 10, applies to the 7-day line only, and an invalid value falls back to the default (test).
- [x] #3 `status` and the hold reason print the effective line.
- [x] #4 `docs/operations/cli-hierarchy.md` budget section (near line 1517) states the rule, the key and the default.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "budget pacer"` returned no entries on 2026-12-15.
- **Records.** DEC-0520 (this choice; supersedes DEC-0517); pacer history AISDLC-1072, 1076, 1184 (line from reset minus window), 1319 (pacer lifts its own hold), 1417.

## Final Summary

## Summary

The seven-day pacer line is now floored at `budget.lineFloorPercent` (default 10, DEC-0520 a), so a few percent of use in the first hours after a weekly reset no longer holds the drain. Tests and the budget docs are updated, and draft PR 3875 is open.

## Changes

- pipeline-cli/src/hierarchy/budget.ts
- pipeline-cli/src/hierarchy/budget.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The DEC-0520 answer `a` was confirmed on origin/main before any change. `pnpm dark-code:check` passed and patch coverage on budget.ts was 100%. The task file in the worktree has an uncommitted status change (To Do to In Progress) that I did not make and left unstaged; finalize still needs to move it to backlog/completed. `npx backlog-drift check` exits 1 with no error-severity issues in its JSON report; the lines I saw were warnings. I did not run the new 2026-12-15 test against the old code: by calculation the old line is about 1.6%, so 4% is 2.4 points over the margin of 2 and would have held. Setting `lineFloorPercent` to 0 turns the floor off and the test for that shows the hold.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
