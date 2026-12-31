---
id: AISDLC-1937
title: 'fix(pipeline-cli): the reconciler flips a draft ready only with a green CodeQL run and no changes requested'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - rfc-0054
dependencies: []
assumes: [RFC-0054]
references:
  - spec/rfcs/RFC-0054-pr-lifecycle-event-driven-dispatch.md
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/pr-state.ts
  - pipeline-cli/src/hierarchy/pr-state.test.ts
  - pipeline-cli/src/steps/land-prep.ts
priority: medium
dispatchable: true
---

## Description

**Problem.** RFC-0054 OQ-7 says the precondition of the ready flip is code that applies whoever invokes it. `flipReady` in `steps/land-prep.ts` requires a successful CodeQL run and no outstanding changes-requested review. The reconciler's takeover flip runs `gh pr ready` after checking only that a success verdict exists and the reported checks are green, so a head with no CodeQL run yet, or with changes requested, can be flipped.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a takeover must not be weaker than the executor's own flip. It stands. 2. Deleted: the second definition of the precondition. 3. Simplified: one shared pure predicate used by both. 4 and 5: nothing further.

- Move the CodeQL and review conditions of `flipReady` into one exported predicate and use it in `flipReady` and in the reconciler's `ready-to-flip` path. When it fails, take no action and record why.
- A read that fails counts as not satisfied.

## Acceptance Criteria

- [ ] #1 A test shows no flip when the head has no CodeQL run.
- [ ] #2 A test shows no flip when a changes-requested review is outstanding or reviews cannot be read.
- [ ] #3 A test shows the flip when CodeQL is green, the verdict is a success and no changes are requested.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0054 OQ-7. This tightens a control (class (a)).
- **Not in this task.** Which command rebases a BEHIND pull request; OQ-7 names `land-prep` and the reconciler uses `reenter`.
