---
id: AISDLC-1865
title: 'test(orchestrator): removing or renaming a field of the published run event fails the build'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - orchestrator
  - rfc-0039
priority: low
dependencies: []
assumes:
  - RFC-0039
references:
  - spec/rfcs/RFC-0039-adopter-defined-pipeline-gate-extension.md
  - orchestrator/src/plugin.ts
  - orchestrator/src/plugin.test.ts
  - orchestrator/src/execute.ts
  - orchestrator/src/index.ts
---

## Description

**Problem.** `AfterRunEvent` is exported from `@ai-sdlc/orchestrator`, so plugins outside this repository may read it. DEC-0679 promises additive-only changes to it and to its `PipelineResult`. Nothing enforces that: the tests in `plugin.test.ts` check values they set themselves.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a reader must not break without a visible, deliberate change. 2. Deleted: a version field (DEC-0679). 3. Simplified: a type assertion, no runtime code. 4. Accelerated: nothing. 5. Automated: the build checks it.

- In `plugin.test.ts`, write down the published shape of `AfterRunEvent` and of `PipelineResult` as literal types, and assert that the exported types are still assignable to them. Added fields pass; a removed, renamed or retyped field does not. The file is under `src`, so `tsc` in `pnpm build` checks it.
- Add a short comment on both interfaces: changes are additive only, and a removal or rename is committed as a breaking change.

**Not in this task.** `adopterGates`, stage hooks, a state file, a per-gate timeout and `GatePluginDecision` records are not built in version 1 (DEC-0674 to DEC-0681).

## Acceptance Criteria

- [x] #1 Renaming or removing any field of either interface makes `pnpm build` fail; the PR body shows one such failure.
- [x] #2 Adding an optional field to either interface still builds; the PR body says it was tried.
- [x] #3 No runtime code changes.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0679 (RFC-0039 open question 6).
- **Provisional.** Holds until Alexander Kline (Product owner, RFC author) reviews it.

## Final Summary

## Summary

`pnpm build` now fails if a field of `AfterRunEvent` or `PipelineResult` is removed, renamed or retyped, through a type assertion in `plugin.test.ts`. Both interfaces also carry an additive-only comment. Draft PR #4429 is open.

## Changes

- orchestrator/src/execute.ts
- orchestrator/src/plugin.test.ts
- orchestrator/src/plugin.ts

## Design decisions

I tried the changes with `tsc --noEmit`: removing or renaming a field fails and names the key, and adding an optional field to either interface still builds. The first push failed the patch-coverage gate because `plugin.ts` holds only types and had no coverage entry. I added a test that loads the module and asserts it has no runtime exports; the gate's exclusion list is unchanged. cli-verify passed before that test was added. Afterwards I re-ran `plugin.test.ts`, `tsc`, eslint on that file and prettier on `orchestrator/src`, and the pre-push coverage run passed. The task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1865/backlog/tasks/) has an uncommitted status change to In Progress that was there before I committed; I left it for finalize.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (202 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
