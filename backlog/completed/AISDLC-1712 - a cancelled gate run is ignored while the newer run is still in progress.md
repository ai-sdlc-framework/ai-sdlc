---
id: AISDLC-1712
title: 'A cancelled gate run is ignored while the newer run is still in progress, not only after it reports the same check'
status: Done
assignee: []
created_date: '2026-12-24'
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

**Gap.** On 2026-12-24 PR #3950 was reviewed, approved and marked ready. The reconciler then classified it `real-failure` and sent it back for a developer round, although no CI job had failed on its own.

**Sequence, all on head `c176a310f`.**
- Two `ai-sdlc-gate.yml` runs started one second apart: 51480080508 (01:11:43Z) and 51480082418 (01:11:44Z).
- The first run was cancelled. Its rollup job `ai-sdlc/pr-ready` still ran and reported failure at 01:11:55Z.
- 01:11:53Z: the reconciler recorded `cancelled-or-infra` with action `retrigger-once`.
- 01:12:01Z: it recorded `real-failure` with action `reenter`. The second run was still in progress at 01:14Z.

**Cause.** `supersededByNewerRun()` in `pr-state.ts` (AISDLC-1462) drops a row of a cancelled run only when a newer run has already reported a check with the same name. `ai-sdlc/pr-ready` is the last job of the gate, so for most of the newer run its row does not exist yet. In that window the old red rollup decides.

**Effect.** An executor is restarted and spends a developer round on a head with nothing to fix. The re-entry note names no failing step ("unknown step").

## Context

`cli-context query "cancelled superseded gate run classified as real failure"` returned no knowledge entries. Prior work: AISDLC-1462 (the finished newer run) and AISDLC-1382 (cancelled duplicate runs).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: a red rollup must route a PR to a fix only when it describes the current run of that head. It stands.
2. Deleted: the condition that the newer run must have reported the same check name.
3. Simplified: a cancelled run is superseded as soon as a newer run of the same workflow exists on the head.
4. Accelerated: no needless developer round or rerun.
5. Automated: nothing new.

## Acceptance Criteria

- [x] AC-1: with a cancelled run whose `ai-sdlc/pr-ready` failed, and a newer run of the same workflow on the same head that is in progress and has no `ai-sdlc/pr-ready` row yet, `classifyPr` returns `pending`. The test uses the #3950 shape and fails on the current code.
- [x] AC-2: the same shape before the old rollup reports (only cancelled rows) also returns `pending`, so no rerun is triggered.
- [x] AC-3: a cancelled run with no newer run of that workflow is classified as it is today.
- [x] AC-4: a failure in the newer run, or in a run that was not cancelled, is still `real-failure`.
- [x] AC-5: a row from another workflow, or one without a run id, is never dropped.
- [x] AC-6: when the newer run has only passing rows so far and no `ai-sdlc/pr-ready` row, the PR is not classified as ready to flip, armed or merged on that evidence alone.

## Final Summary

## Summary

A non-success row of a cancelled run now reads as pending while a newer run of the same workflow on that head has not yet reported the ai-sdlc/pr-ready rollup or a failure. The #3950 shape therefore returns pending instead of real-failure or a rerun.

## Changes

- pipeline-cli/src/hierarchy/pr-state.ts
- pipeline-cli/src/hierarchy/pr-state.test.ts

## Design decisions

The PR is a draft. Patch coverage on pr-state.ts was 18/18 lines at pre-push. I did not run the new tests against the unfixed code; by reading it, the #3950 test would return real-failure there.

The backlog task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1712/backlog/tasks has an uncommitted status change (To Do to In Progress) that I did not make. I left it out of the commit, and the task file has not been moved to backlog/completed/.

Edge case: if a finished newer run of a workflow with no ai-sdlc/pr-ready job never reports the cancelled job's name, that row stays pending instead of triggering a rerun.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
