---
id: AISDLC-2001
title: 'fix(pipeline-cli): a rebase-conflict stop on a ready PR that GitHub does not report as conflicted still reaches somebody'
status: To Do
assignee: []
created_date: '2027-01-01'
labels:
  - pipeline-cli
  - hierarchy
  - dispatch
priority: low
dependencies:
  - AISDLC-1998
references:
  - pipeline-cli/src/hierarchy/playbook.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reenter.ts
  - pipeline-cli/src/hierarchy/reenter.test.ts
  - pipeline-cli/src/cli/hierarchy.ts
dispatchable: true
---

## Description

**Problem.** AISDLC-1998 (PR #4622) lets a run that stopped on a rebase conflict start its conflict round without the planner. Its reviewer left three minor points open:

- **A stop can go unreported.** `runPlaybook` skips the escalation for every open PR, because "the reconciler starts the round". The reconciler does that only when GitHub reports the PR as `DIRTY`. A draft in another state still reaches the planner as `unowned`. A PR that is ready for review and `BEHIND` or `CLEAN` gets neither a round nor an escalation. Only the watchdog row for failed verdicts shows it, an hour later.
- **The note rule has no test.** `reenter` drops the "push pending" note when `executorRound` is set and the PR is `DIRTY`. No test has unpushed commits in such a round, so a regression would send the wrong instructions.
- **The PR lookup has no test.** `conflict-round.test.ts` passes its own `openPrOf`. The real lookup over `listLanding` in `cli/hierarchy.ts`, with its filter for landed and closed records, is not covered.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the rule is that each stop has an owner; the round itself is right for a `DIRTY` PR. 2. Deleted: the assumption that an open PR always gets a round. 3. Simplified: one owner decides, in the place that knows the state GitHub reports. 4. Accelerated: the stop is reported on the next tick, not after an hour. 5. Automated last: no new automation.

- In the reconciler, route a task PR to the planner when its run stopped on a rebase conflict, no run or queued round holds it, and GitHub reports a state other than `DIRTY` or `UNKNOWN`. Name the stop and the state in the note. Leave the playbook skip as it is.
- Do not report the same head twice.
- Add the two missing tests.

**Not in this task.** Starting a round for a PR that GitHub does not report as conflicted, and changing the limit of one automatic round per head.

## Acceptance Criteria

- [ ] #1 A ready PR in state `BEHIND`, and one in `CLEAN`, whose run stopped on a rebase conflict, goes to the planner once per head, with the stop and the state in the note (test for each).
- [ ] #2 In `DIRTY` the round still starts by itself, and in `UNKNOWN` nothing is reported (test).
- [ ] #3 A conflict round with unpushed local commits carries the conflict instructions, not the push note (test with `executorRound: true` and a `DIRTY` PR).
- [ ] #4 The real lookup finds an open PR for a failure record without `prNumber`, and ignores landed and closed records (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers this.
- **Source.** The correctness review of PR #4622 (two minor findings, one suggestion), checked in the code by the planner.
