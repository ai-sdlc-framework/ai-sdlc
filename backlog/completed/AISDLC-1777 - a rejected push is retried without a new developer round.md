---
id: AISDLC-1777
title: 'fix(pipeline-cli): a rejected push is retried without a new developer round'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - bug
priority: medium
dependencies:
  - AISDLC-1776
references:
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/next-step/resume-decision.ts
  - pipeline-cli/src/next-step/resume-decision.test.ts
  - pipeline-cli/src/steps/11-push-and-pr.ts
  - pipeline-cli/src/cli/index.ts
---

## Description

**Problem.** When the push at step 11 is rejected, the run ends as aborted. Starting it again on AISDLC-1740 ordered a new developer round and a full review, although the reviewed content had not changed. A push-only mode exists (AISDLC-821), but only when dispatch orders it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a review stays valid while the reviewed content is the same. 2. Deleted: the repeated developer round and review. 3. Simplified: the existing push-only mode is used. 4. Accelerated: a retry takes minutes. 5. Automated: the resume decision picks it.

- **Resume.** After an abort at the push step, a new run goes straight to the push step when the approved verdict still matches the content of the branch, by the same content check the verdict record uses.
- **Changed content.** When the content differs, the run goes through development and review as today.
- **Existing PR.** The retry updates an open PR of the branch and does not try to create a second one.
- The gates of the push step all run again; none is skipped.

## Acceptance Criteria

- [x] #1 A rejected push followed by a new run with unchanged content goes to the push step without a developer or review round (test).
- [x] #2 With changed content the full round runs (test).
- [x] #3 With an open PR the retry pushes and creates no PR (test).
- [x] #4 A failing push gate stops the retry as it stops a first push (test).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-821, AISDLC-1016, AISDLC-1740.

## Final Summary

## Summary

Fixed the round 1 critical finding: the rejected-push record now stores the remote head seen before the first push, and a push retry pins its lease to that head, so a foreign commit is never overwritten. A later round that is not approved now also drops the old approved record. Pushed to PR #4221, which is still a draft.

## Changes

- pipeline-cli/src/next-step/rejected-push.ts
- pipeline-cli/src/next-step/ship.ts
- pipeline-cli/src/next-step/types.ts
- pipeline-cli/src/next-step/rejected-push.integration.test.ts
- pipeline-cli/src/next-step/next-step.ts
- pipeline-cli/src/next-step/resume-decision.ts
- pipeline-cli/src/workflow/execute-host.ts
- pipeline-cli/src/cli/dispatch.ts

## Design decisions

The new real-git tests (both hosts; branch absent from the remote and already holding this run's commit) failed before the fix: the retry reported done and overwrote the foreign commit. They pass after it, and the remote head stays the foreign commit across two retries.

The four verifications ran before the final rebase, which picked up newer commits from origin/main; they were not rerun afterwards. The pre-push gate, including patch coverage at 99.04%, passed on the rebased head. The one uncovered changed line is pipeline-cli/src/cli/dispatch.ts:260.

I did not stage the uncommitted status change in the backlog task file or the untracked .ai-sdlc/reviews/aisdlc-1777.jsonl; both were in the worktree when this round started.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29241 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
