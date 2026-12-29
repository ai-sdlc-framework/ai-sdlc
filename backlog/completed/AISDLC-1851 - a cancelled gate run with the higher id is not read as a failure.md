---
id: AISDLC-1851
title: 'fix(pipeline-cli): a cancelled gate run with the higher id is not read as a failure'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/pr-state.ts
  - pipeline-cli/src/hierarchy/pr-state.test.ts
---

## Description

**Problem.** The reconciler sent PR #4313 back for a developer round although no CI job had failed. A duplicate gate run was cancelled, and its red rollup was read as a failure of the commit.

**Evidence.** On head `ff89eda1b` two runs of the gate workflow were created in the same second (2026-12-28T20:28:03Z): 52379120040 and 52379120155. The second was cancelled and its `ai-sdlc/pr-ready` job reported failure. The first kept running. At 20:29:38Z the reconciler requeued AISDLC-1830 with "Failed step: unknown step". At 20:44Z every job of run 52379120040 had passed or been skipped, and only its rollup was still queued.

**Cause.** `newerRunRows` in `pr-state.ts` looks only for runs with a higher run id than the cancelled run. Here the cancelled run has the higher id, so the surviving run is not found. `supersededByNewerRun` and `awaitsNewerRun` then both leave the red rollup in place. AISDLC-1462 and AISDLC-1712 covered only the other order.

**Effect.** An executor is started for a commit with nothing to fix, and the landing of the pull request is delayed.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a red rollup must count only when it describes a run that was allowed to finish. It stands. 2. Deleted: the assumption that the surviving run has the higher id. 3. Simplified: for a cancelled run, any other run of the same workflow on the head that was not cancelled decides, whatever its id. 4. Accelerated: no needless developer round. 5. Automated: nothing new.

- For a row of a cancelled run, also consider runs of the same workflow on this head with a lower id, when that run was not itself cancelled.
- While the surviving run has not reported its rollup, the head reads as pending, never as green.
- When every run on the head was cancelled, the result stays as today.
- A failure in a run that was not cancelled still counts as a real failure.

## Acceptance Criteria

- [x] #1 A test with the rows of PR #4313 (cancelled run with the higher id, surviving run in progress) classifies the PR as `pending`.
- [x] #2 The same rows with a passed rollup in the surviving run no longer classify as `real-failure`, and with a failed job in the surviving run they do.
- [x] #3 A test shows that a head whose runs were all cancelled is classified as before.
- [x] #4 The existing tests of AISDLC-1382, AISDLC-1462 and AISDLC-1712 pass unchanged.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner on 2026-12-28 while a drain waited for AISDLC-1830.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a duplicate check of open and completed tasks.
- **Related.** AISDLC-1844 changes which gate run is cancelled in the workflow file; it does not change this classifier.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** A failure of a run that finished still blocks, and a head is never read as green without a passed rollup, so no control is weakened.

## Final Summary

## Summary

A cancelled gate run with the higher id is no longer read as a failure: an older run of the same workflow that was not cancelled now replaces it. Draft PR #4350 is open.

## Changes

- pipeline-cli/src/hierarchy/pr-state.ts
- pipeline-cli/src/hierarchy/pr-state.test.ts

## Design decisions

Build and cli-verify passed before the rebase onto origin/main. The first push failed in the pre-push coverage run on a 30 s timeout in pipeline-cli/src/cli/orchestrator.test.ts, a file this change does not touch. That file passed alone (30/30) with load average around 20, and the second push passed all gates with 11/11 patch lines covered. The task file in the worktree still has an uncommitted status change (To Do to In Progress) that was there before my work; I did not commit it or move the file to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4728 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
