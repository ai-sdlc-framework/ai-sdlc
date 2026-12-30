---
id: AISDLC-1970
title: 'chore(routing): the planner session starts on Opus by default'
status: Done
assignee: []
created_date: '2026-12-30'
labels:
  - routing
  - cost
priority: high
dependencies: []
references:
  - pipeline-cli/src/routing/role-model.ts
  - pipeline-cli/src/routing/role-model.test.ts
  - .ai-sdlc/model-routing.yaml
  - ai-sdlc-plugin/commands/model-pins.test.mjs
  - pipeline-cli/src/hierarchy/hierarchy.test.ts
  - docs/operations/cli-hierarchy.md
dispatchable: true
---

## Description

**Problem.** `cli-hierarchy up` starts the planner on Fable unless told otherwise: the built-in default in `role-model.ts` and the `planner-session` cell of `.ai-sdlc/model-routing.yaml` both say `fable`. A project with no cell of its own gets the built-in default.

**Operator direction (2026-12-30, in chat).** Opus is the default planner model.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the planner has run on Opus in this project; the operator wants that everywhere. 2. Deleted: nothing. 3. Simplified: two values change, no new setting. 4 and 5: nothing further.

- Set `planner-session` to `opus` in `EXTRA_ROLE_MODELS` (`role-model.ts`).
- Set the `planner-session` cell of `.ai-sdlc/model-routing.yaml` to `opus`. This task authorizes that one configuration change.
- Update the tests that pin `fable` as the default, and the wording in `docs/operations/cli-hierarchy.md`. Tests of the fallback from Fable to Opus keep an explicit Fable cell.
- `--planner-model` and a project's own cell still win.
- A restart keeps the model recorded in the roster. `up` leaves a running session alone. Document that a planner already recorded on Fable changes only when it is stopped and started again with `up`.

## Acceptance Criteria

- [x] #1 A test shows that the planner session resolves to `opus` with no routing table and with this repository's table.
- [x] #2 A test shows that a project cell and `--planner-model` still override the default.
- [x] #3 The fallback tests still cover a step down from Fable to Opus.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- AISDLC-1364 (planner model fallback) and AISDLC-1741 (the command carries no model pin).
- Other projects get the new default with the next plugin release.

## Final Summary

## Summary

The planner session now defaults to `opus`, both in the built-in default and in this repository's `planner-session` cell. A project cell or `--planner-model` still overrides it.

## Changes

- .ai-sdlc/model-routing.yaml
- ai-sdlc-plugin/commands/model-pins.test.mjs
- docs/operations/cli-hierarchy.md
- pipeline-cli/src/hierarchy/hierarchy.test.ts
- pipeline-cli/src/routing/role-model.test.ts
- pipeline-cli/src/routing/role-model.ts

## Design decisions

Draft PR. The commit scope is `pipeline-cli` because commitlint rejects `routing`. The task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1970/backlog/tasks/AISDLC-1970 - planner session default is opus.md) has an uncommitted status change to In Progress that was there before my edits; I left it out of the commit and did not move it to backlog/completed/. RFC-0051 still describes the planner as Fable and was not edited. The routing table is read from origin/main, so the new cell applies after merge.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (6684 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
