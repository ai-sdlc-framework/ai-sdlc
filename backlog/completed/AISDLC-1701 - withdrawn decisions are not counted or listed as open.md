---
id: AISDLC-1701
title: "fix(pipeline-cli): withdrawn decisions are not counted or listed as open"
status: Done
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

- [x] #1 `cli-decisions list` hides withdrawn and archived decisions, counts them in the hidden line, and shows them with `--all`.
- [x] #2 `cli-hierarchy orient` counts and lists neither.
- [x] #3 The open and settled split in `pipeline-cli/src/cli/decisions.ts` puts both under settled.
- [x] #4 One lifecycle helper is left; tests cover open, answered, superseded, archived and withdrawn.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

`list`, `orient` and the open/settled page split now treat withdrawn and archived decisions as closed, using `isClosedLifecycle`; `isSettledLifecycle` is removed. The fix was already committed with draft PR #3921 open, so this run verified it, rebased it onto main, pushed it with a lease and corrected the PR description.

## Changes

- pipeline-cli/src/decisions/projection.ts
- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/cli/decisions.test.ts
- pipeline-cli/src/cli/decisions-closed-visibility.test.ts

## Design decisions

The full `pnpm build`, `test`, `lint` and `format:check` run passed before the final rebase. That rebase brought in one main commit (AISDLC-1700), which also edits `decisions.ts`. After it, build, lint, format:check and the decision and hierarchy tests (1334 passed) passed again; the full test suite was not repeated. Pre-push patch coverage was 5/5 lines. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1701/backlog/tasks/ still has an uncommitted status change to In Progress that I did not make; I left it out of the commit, and the task file has not been moved to backlog/completed/. No event currently moves a decision to `archived`, so the new test stubs the decision list to cover that state. PR #3921 is still a draft.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed ([stage-c] decisions-config.yaml: stageCConfidenceThreshold=-0.1 is out of (0,1) — falling back to default 0.7)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
