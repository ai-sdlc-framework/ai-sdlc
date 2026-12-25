---
id: AISDLC-1727
title: 'fix(pipeline-cli): completing a task does not break references in other tasks'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - backlog
priority: medium
dependencies: []
references:
  - pipeline-cli/src/steps/10-finalize.ts
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/next-step/task-done.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the pipeline makes this move itself, so it should not hand a broken tree to CI. 2. Deleted: a CI round for a fault the pipeline caused. 3. Simplified: exact path matches in frontmatter only. 4. Accelerated: the fault is caught before the push. 5. Automated: the exact path is rewritten, because the new path is known.

**Problem.** Step 10 moves a finished task from `backlog/tasks/` to `backlog/completed/`. Another task that names the old path in its `references` then points at nothing, and the drift check fails in CI. GitHub issue #3641 reproduces it with two files.

**Change.** In the shared move (`moveTaskToCompleted` in `pipeline-cli/src/steps/10-finalize.ts`, also used by `pipeline-cli/src/next-step/ship.ts`), find task files in the same tree whose frontmatter `references` hold the exact old path, replace it with the new path, and stage those files in the same commit. List the changed files in the step output. Body text and every other field stay byte for byte the same. Both completion paths use the shared move.

## Acceptance Criteria

- [ ] #1 A reference with spaces in the path is updated to the new path in the same commit.
- [ ] #2 A task that nothing refers to moves with no other file changed.
- [ ] #3 Only the matching `references` entry changes in a file that is updated.
- [ ] #4 Both completion paths are covered by a test.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3641. Open pull request #3645 changes the same files; rebase if it lands first.
