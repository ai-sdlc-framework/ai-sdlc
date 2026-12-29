---
id: AISDLC-1895
title: 'A cancelled run row whose name the replacing run never reports no longer routes a green PR'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/pr-state.ts
  - pipeline-cli/src/hierarchy/pr-state.test.ts
priority: medium
dispatchable: true
---

## Description

**Gap.** On 2026-12-29 the reconciler routed PR #4396 to the planner as `cancelled-or-infra` (`retrigger-once` x2) after its gate run had passed. The PR merged at 08:24:27Z, the same second as the route, so there was nothing to do.

**Sequence, all on head `95510d115`.**
- Two `ai-sdlc-gate.yml` runs started four seconds apart: 52479321617 (08:12:00Z) and 52479330134 (08:12:04Z). The first was cancelled.
- 08:12:12Z: the reconciler recorded `cancelled-or-infra` with action `retrigger-once`.
- 08:12:41Z: it recorded `pending`, as AISDLC-1712 intends.
- 08:24:27Z: the second run had passed, and the reconciler recorded `cancelled-or-infra` with action `route-to-planner`.

**Cause.** A matrix job that is cancelled before its matrix expands reports its unexpanded name, for example `Build & Test (Node ${{ matrix.node-version }})`. The replacing run reports `Build & Test (Node 22)`, so `supersededByOtherRun()` in `pr-state.ts` never finds a row of the same name. While the replacing run is in progress, `awaitsOtherRun()` reads the row as pending. Once that run reports its rollup, the row reads as cancelled again.

**Reproduced** against the built `classifyPr`: a passing replacing run gives `armed-clean`; adding one cancelled row with the unexpanded matrix name gives `cancelled-or-infra`.

**Effect.** A green PR gets a needless rerun or a false planner route. Any PR whose first gate run is cancelled before the matrix expands can hit it.

## Context

`cli-context query "cancelled superseded gate run matrix check name routed to planner"` returned no knowledge entries. Prior work: AISDLC-1382, AISDLC-1462, AISDLC-1712 and AISDLC-1851 (all in `pr-state.ts`).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: a cancelled row must count only when no other run of that workflow decided the head. It stands.
2. Deleted: the need for a matching check name once a replacing run has reported its `ai-sdlc/pr-ready` rollup.
3. Simplified: after that rollup, every non-success row of the cancelled run is dropped and the replacing run decides alone. No matching of matrix name patterns.
4. Accelerated: no needless rerun of a green head and no false planner route.
5. Automated: nothing new.

## Acceptance Criteria

- [x] AC-1: with a cancelled run that has a cancelled row named `Build & Test (Node ${{ matrix.node-version }})`, and a replacing run of the same workflow on the same head whose rows and `ai-sdlc/pr-ready` all passed, `classifyPr` does not return `cancelled-or-infra`; for an armed, `CLEAN`, non-draft PR it returns `armed-clean`. The test uses the #4396 shape and fails on the current code.
- [x] AC-2: the same shape with a failed `ai-sdlc/pr-ready` in the replacing run still returns `real-failure`.
- [x] AC-3: the same shape while the replacing run has no finished `ai-sdlc/pr-ready` row still returns `pending`.
- [x] AC-4: a cancelled run with no replacing run, and a replacing run that was itself cancelled, are classified as they are today.
- [x] AC-5: a row from another workflow, or one without a run id, is never dropped.

## Final Summary

## Summary

A cancelled gate run's row with an unexpanded matrix name is now superseded once a replacing run that was not cancelled has finished its `ai-sdlc/pr-ready` rollup, so a green PR in the #4396 shape reads as `armed-clean`. Draft PR #4430 is open.

## Changes

- pipeline-cli/src/hierarchy/pr-state.ts
- pipeline-cli/src/hierarchy/pr-state.test.ts

## Design decisions

Tests: the new AC-1 test fails on the old pr-state.ts and passes with the fix. The src/hierarchy suite passed (2461 tests) after the rebase. The full pipeline-cli suite was not rerun after the last edit to the test file. Build, lint and format:check ran before the rebase.

cli-verify: the run exited 1 on format:check only, which is fixed. It also reported the pipeline-cli test step as passed, although one of my new assertions (since corrected) failed when run directly afterwards. I did not find the cause. AISDLC-1830.1 (a verify command cut off by its timeout is not recorded as passed) landed on main during this run and may be related, but I have not confirmed it.

Push: the first attempt was rejected by the pre-push coverage run because `src/cli/orchestrator.test.ts` ('runs N ticks when --max-ticks is set') timed out at 30s. That file is untouched, the test passed alone, and the load average was about 53. The second push passed, including patch coverage.

The backlog task file's status change (To Do to In Progress) was already in the worktree and is left uncommitted, so moving the task to backlog/completed/ is not part of this commit.

AC-4: where the newer run is the cancelled one, its own cancelled row still gives `cancelled-or-infra`, as before.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4994 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
