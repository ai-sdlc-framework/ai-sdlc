---
id: AISDLC-1779
title: 'feat(pipeline-cli): the tick log names the limit that set the executor cap'
status: In Progress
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

- [ ] #1 A tick log entry carries the cap and the name of the limit that set it (test for each limit).
- [ ] #2 An old entry without the fields can still be read (test).
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** DEC-0626, AISDLC-1735, AISDLC-1736.
