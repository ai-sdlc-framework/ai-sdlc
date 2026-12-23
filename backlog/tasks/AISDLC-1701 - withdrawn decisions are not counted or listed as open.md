---
id: AISDLC-1701
title: "fix(pipeline-cli): withdrawn decisions are not counted or listed as open"
status: To Do
priority: medium
labels:
  - bug
  - decisions
dependencies: []
references:
  - pipeline-cli/src/decisions/projection.ts
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/cli/hierarchy.ts
---

## Description

On 2026-12-23 `cli-hierarchy orient` printed "decisions: 46 open, 15 design" and `cli-decisions list` listed the same 46. All 46 were withdrawn. The planner and the operator see a list of decisions that need nothing.

`isSettledLifecycle` in `projection.ts` treats only `answered` and `superseded` as settled. `isClosedLifecycle` in the same file also covers `archived` and `withdrawn`. `list`, the open and settled split in `decisions.ts`, and `orient` use the first one.

## Context

- Knowledge entry: `dec-0035`. Earlier work: AISDLC-1545 (hide settled decisions), AISDLC-1501 (`withdraw`).

**Five-step review (requirements first).** 1. Requirement questioned: a withdrawn decision never needs an answer. 2. Delete: remove `isSettledLifecycle`. 3. Simplify: its callers use `isClosedLifecycle`. 4. Accelerate: orientation shows only real work. 5. Automate: tests pin it.

**Fix.** Use one test for "no longer waits for an answer" in all these places.

## Acceptance Criteria

- [ ] #1 `cli-decisions list` hides withdrawn and archived decisions, counts them in the hidden line, and shows them with `--all`.
- [ ] #2 `cli-hierarchy orient` counts and lists neither.
- [ ] #3 The open and settled split in `pipeline-cli/src/cli/decisions.ts` puts both under settled.
- [ ] #4 One lifecycle helper is left; tests cover open, answered, superseded, archived and withdrawn.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
