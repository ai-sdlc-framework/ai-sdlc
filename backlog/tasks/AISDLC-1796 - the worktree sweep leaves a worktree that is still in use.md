---
id: AISDLC-1796
title: 'fix(pipeline-cli): the worktree sweep leaves a worktree that is still in use'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: high
dependencies: []
references:
  - pipeline-cli/src/steps/00-sweep.ts
  - pipeline-cli/src/steps/worktree-prune.ts
  - pipeline-cli/src/steps/00-sweep.test.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** The sweep can delete `node_modules` and build output while an agent builds and tests in the worktree. This was seen on 2026-12-26 in the worktree of AISDLC-1760, during work by a rebase agent.

In `steps/00-sweep.ts` the last pass prunes every kept worktree whose task is delivered, merged or completed. In use means only `isProtected`: a claim on the board, or a fresh `.active-task` file. A delivered task can get more work, for example a rebase agent that holds no claim. The pass does not read unpushed commits, uncommitted changes or running processes. `hasUnsaved` exists in the same file and guards only removals.

A worktree with a detached HEAD, as during a rebase, is skipped before this pass. The gap is the time when the branch is checked out again and verification runs.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: pruning saves disk, and is worth it only when nobody needs the files. 2. Deleted: nothing. 3. Simplified: the existing unsaved check is reused and one process check is added. 4. Accelerated: nothing; a later sweep prunes what is skipped now. 5. Automated: nothing new.

Before pruning, keep the worktree as it is when one of these holds. When a check cannot be read, keep it.

- A rebase or merge is in progress.
- It has uncommitted changes, or commits that are on no origin ref. A worktree whose PR is merged is exempt from the commit part, because a deleted remote branch leaves those commits on no ref.
- A running process has its working directory inside it.

Each skip writes one log line with the reason. The same three checks apply before a removal that does not already apply them, except that `remove-merged` keeps its rule for unsaved work.

## Acceptance Criteria

- [ ] #1 A delivered worktree with unpushed commits keeps `node_modules` and `dist` (test).
- [ ] #2 A delivered worktree with a live process inside it keeps them (test).
- [ ] #3 A rebase or merge in progress keeps them (test).
- [ ] #4 A process check that fails keeps them (test).
- [ ] #5 A clean, pushed, idle delivered worktree is pruned as today (test).
- [ ] #6 `docs/operations/cli-hierarchy.md` says when the sweep skips a worktree.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Reported to the planner on 2026-12-26. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1646 (pruning), AISDLC-1519 (unsaved work), AISDLC-1412.
- **Control.** The sweep deletes less than before. It adds a protection and removes none.
