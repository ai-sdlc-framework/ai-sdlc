---
id: AISDLC-1771
title: 'fix(pipeline-cli): git ignores the decision log lock file'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - chore
priority: low
dependencies: []
references:
  - .gitignore
  - pipeline-cli/src/decisions/event-log.ts
  - pipeline-cli/src/config-manifest/runtime-gitignore.ts
  - pipeline-cli/src/config-manifest/runtime-gitignore.test.ts
---

## Description

**Problem.** `decisions/event-log.ts` creates `.ai-sdlc/_decisions/events.jsonl.lock` while it writes. No ignore rule covers it, so it shows as an untracked file and dispatch reports it to the planner. Adopters get the same, because the list in `runtime-gitignore.ts` lacks it too.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a lock is never committed. 2. Deleted: the repeated notice. 3. Simplified: one line in each of the two lists. 4. Accelerated: nothing to do. 5. Automated: the existing list test covers it.

- Add the lock path to `.gitignore` and to the runtime list that `init` writes for adopters.

## Acceptance Criteria

- [x] #1 `git check-ignore .ai-sdlc/_decisions/events.jsonl.lock` succeeds in this repository.
- [x] #2 The runtime ignore list contains the lock path (test).
- [x] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** RFC-0035 (decision log).

## Final Summary

## Summary

I found nothing to change in response to the feedback, so there is no new commit. The one failure was a 100 ms timing assertion in security-alerts-1620.test.ts (it took 138 ms), and on rerun the test, the pipeline-cli coverage run and all four verification commands passed.

## Changes

- .gitignore
- orchestrator/src/cli/commands/doctor-checks.test.ts
- orchestrator/src/runtime-gitignore.test.ts
- pipeline-cli/src/config-manifest/runtime-gitignore.test.ts
- pipeline-cli/src/config-manifest/runtime-gitignore.ts

## Design decisions

The failing test does not touch this change. It times trimDashes, which is a linear two-pointer loop, against a 100 ms limit. My inference is that machine load caused the miss: the load averages were 16, 35 and 45 when I reran it. `pnpm --filter ./pipeline-cli test:coverage` then exited 0 (714 test files passed, 2 skipped; 14998 tests passed, 21 skipped). The only uncommitted change in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1771 is the task file's status going from To Do to In Progress. I did not make that edit and left it uncommitted. I did not rebase or push. The feedback named no pull request, so I looked up the one for this branch (draft #4236).

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29326 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
