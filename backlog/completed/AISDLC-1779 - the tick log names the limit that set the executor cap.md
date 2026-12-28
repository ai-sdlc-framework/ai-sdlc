---
id: AISDLC-1779
title: 'feat(pipeline-cli): the tick log names the limit that set the executor cap'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - hierarchy
  - observability
priority: low
dependencies: []
references:
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/hierarchy/ephemeral-tick.ts
  - pipeline-cli/src/hierarchy/tick-log.ts
  - pipeline-cli/src/hierarchy/dispatch-loop-ephemeral.test.ts
---

## Description

**Problem.** Each dispatch tick computes how many executors may run and which limit decided it (configured maximum, board ceiling, budget or load). `cli/hierarchy.ts` passes on only the number. `status` shows the limit for this moment, but nobody can see later why no executor started an hour ago. DEC-0626 asks for a record per tick.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0626 did that. 2. Deleted: nothing. 3. Simplified: two fields in the tick log that exists. 4. Accelerated: the cause of an idle period is one search away. 5. Automated: every tick writes it.

- Pass the deciding limit along with the cap, and write both to the tick log entry.

## Acceptance Criteria

- [x] #1 A tick log entry carries the cap and the name of the limit that set it (test for each limit).
- [x] #2 An old entry without the fields can still be read (test).
- [x] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** DEC-0626, AISDLC-1735, AISDLC-1736.

## Final Summary

## Summary

Each dispatch tick line in tick-log.jsonl now carries `cap` and `limitedBy`, the executor cap the tick first computed and the limit that set it. Draft PR 4246 is open.

## Changes

- pipeline-cli/src/hierarchy/tick-log.ts
- pipeline-cli/src/hierarchy/tick-log.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/cli/hierarchy.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The first cap computed in a tick is the one logged, because that is what the spawn step saw; a new executor can change the limit later in the same tick. The fields are absent with AI_SDLC_EPHEMERAL_EXECUTORS=0 and on `aborted` lines.

Verification: build, test and lint passed before the rebase. The first format:check failed on the new test file; after running prettier on it, format:check and that test file passed. I did not re-run the full suite after rebasing onto d5d3d07f8; the pre-push gate ran on the rebased commit and patch coverage was 10/10 lines.

The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1779/backlog/tasks/ has an uncommitted status change (To Do to In Progress) that I did not make. I left it out of the commit, so moving the task to backlog/completed/ is still to be done.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (2522 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
