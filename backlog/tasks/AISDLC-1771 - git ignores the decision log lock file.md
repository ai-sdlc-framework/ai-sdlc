---
id: AISDLC-1771
title: 'fix(pipeline-cli): git ignores the decision log lock file'
status: In Progress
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

- [ ] #1 `git check-ignore .ai-sdlc/_decisions/events.jsonl.lock` succeeds in this repository.
- [ ] #2 The runtime ignore list contains the lock path (test).
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** RFC-0035 (decision log).
