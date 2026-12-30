---
id: AISDLC-1968
title: 'fix(pipeline-cli): a replaced gate run does not stop the arming of a green PR'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - dispatch
  - reconcile
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reconcile.test.ts
  - pipeline-cli/src/hierarchy/pr-state.ts
---

## Description

**Problem.** A green task PR that is ready, CLEAN and not armed is routed to the planner as `no-match` instead of being armed, when an earlier gate run on the same head was cancelled and replaced. 43 of the 191 task PRs that landed in the 7 days to 2026-12-29 were routed to the planner as `no-match`; how many of them had this cause was not counted.

**Cause.** `classifyPr` drops the rows of a replaced run (`dropSupersededCancelled`, AISDLC-1966), so the state is right. The arming test after it, `isGreenCleanUnarmed` in `reconcile.ts`, reads the raw rows of `f.checks`. It finds the cancelled rows, says the PR is not green, and `decide` keeps the default action `route-to-planner`. The docs lane has the same raw test in its `no-match` branch.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one head has one answer to "is it green", so two tests that can disagree are wrong. 2. Deleted: the raw `every(success)` tests in the two arming paths. 3. Simplified: both use `allGreen`, which exists in the same file and drops the replaced rows. 4. Accelerated: the PR is armed on the first tick after the gate passes. 5. Automated last: the arming exists already; no new automation.

- `isGreenCleanUnarmed` and the `no-match` branch of the docs lane use `allGreen`.
- Check the caller of `greenChecks` (AISDLC-1529) and use `allGreen` there too when its rows can hold a replaced run; otherwise say in the PR why not.

**Not in this task.** A green PR whose merge state is not CLEAN stays `no-match`; the landing record does not keep the merge state, so how often this happens is not known.

## Acceptance Criteria

- [ ] #1 A ready, CLEAN, unarmed task PR with a passed gate run and the rows of a cancelled, replaced run (cancelled jobs, an unexpanded matrix name and a failed rollup) gets the action `arm` (test).
- [ ] #2 The same rows on a docs PR give `arm` (test).
- [ ] #3 A failed check in the replacing run still prevents `arm` in both lanes (test).
- [ ] #4 A cancelled run that no other run replaced still prevents `arm` (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Evidence.** #4480 at 31f5311b1: gate run 52693683807 was cancelled after 14 seconds and replaced by 52693687644, which passed at 06:31:46Z on 2026-12-30. The reconciler logged `route-to-planner reason=no-match` at 06:32:06Z and 06:32:10Z. The PR has no auto-merge event; it merged at 06:32:17Z.
- **Replay.** `decide` on the build of 2026-12-29 22:58 with the real check rows of #4480, ready, unarmed and CLEAN, returns `no-match` with `route-to-planner`. Without the rows of run 52693683807 it returns `arm`. The merge state at the time of the routing was not recorded; CLEAN is the replayed value.
- **Related.** AISDLC-1966 fixed the state and not the arming test.
- **Decision.** DEC-0209: the dispatch tick arms a green, CLEAN, trusted PR that was left unarmed. This task makes the code do that again.
- **Control.** The merge gate and the merge CLI do not change; the arming works as documented, so no control is loosened (class a).
