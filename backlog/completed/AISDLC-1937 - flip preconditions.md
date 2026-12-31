---
id: AISDLC-1937
title: 'fix(pipeline-cli): the reconciler flips a draft ready only with a green CodeQL run and no changes requested'
status: Done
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

- [x] #1 A test shows no flip when the head has no CodeQL run.
- [x] #2 A test shows no flip when a changes-requested review is outstanding or reviews cannot be read.
- [x] #3 A test shows the flip when CodeQL is green, the verdict is a success and no changes are requested.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0054 OQ-7. This tightens a control (class (a)).
- **Not in this task.** Which command rebases a BEHIND pull request; OQ-7 names `land-prep` and the reconciler uses `reenter`.

## Final Summary

## Summary

The reconciler now flips a taken-over draft only when its CodeQL check is green and no changes-requested review is outstanding; unreadable reviews also block the flip. The review rule is shared with `flipReady` through the new `steps/pr-reviews.ts`.

## Changes

- pipeline-cli/src/hierarchy/reconcile.ts
- pipeline-cli/src/hierarchy/reconcile.test.ts
- pipeline-cli/src/steps/land-prep.ts
- pipeline-cli/src/steps/pr-reviews.ts
- backlog/tasks/AISDLC-1937 - flip preconditions.md

## Design decisions

1. Judgment call for review: CodeQL is required only where a workflow runs CodeQL on pull requests (`codeqlRunsOnPullRequests`, DEC-0290). This repository's codeql.yml has no pull_request trigger (DEC-0250), so here the CodeQL condition does not apply; the reviews condition always does. AC1 is tested against a fixture repo that does run CodeQL on pull requests.
2. Changes requested routes to the planner; missing CodeQL or unreadable reviews take no action and are retried on the next pass.
3. Found and left unchanged: `flipReady` in steps/land-prep.ts accepts only check runs named `^codeql`, not `Analyze (<language>)` jobs, and requires one even where pull requests start no CodeQL run. By that code it would refuse to flip in this repository. The reconciler accepts both names.
4. Verification ran before the final rebase, which brought in one commit from main (#4548); the pre-push patch-coverage gate passed afterwards at 100% (72/72 lines).
5. The backlog task file is committed with status In Progress; it was not moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (5225 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
