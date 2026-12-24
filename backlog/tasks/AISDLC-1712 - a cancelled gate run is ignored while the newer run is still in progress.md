---
id: AISDLC-1712
title: 'A cancelled gate run is ignored while the newer run is still in progress, not only after it reports the same check'
status: To Do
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

- [ ] AC-1: with a cancelled run whose `ai-sdlc/pr-ready` failed, and a newer run of the same workflow on the same head that is in progress and has no `ai-sdlc/pr-ready` row yet, `classifyPr` returns `pending`. The test uses the #3950 shape and fails on the current code.
- [ ] AC-2: the same shape before the old rollup reports (only cancelled rows) also returns `pending`, so no rerun is triggered.
- [ ] AC-3: a cancelled run with no newer run of that workflow is classified as it is today.
- [ ] AC-4: a failure in the newer run, or in a run that was not cancelled, is still `real-failure`.
- [ ] AC-5: a row from another workflow, or one without a run id, is never dropped.
- [ ] AC-6: when the newer run has only passing rows so far and no `ai-sdlc/pr-ready` row, the PR is not classified as ready to flip, armed or merged on that evidence alone.
