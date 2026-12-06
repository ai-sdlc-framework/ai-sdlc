---
id: AISDLC-1519
title: "The worktree sweep never removes unsaved work, logs every removal, and status reports what is still eligible"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - fix
dependencies: []
references:
  - pipeline-cli/src/steps/00-worktree-disposition.ts
  - pipeline-cli/src/steps/00-sweep.ts
  - pipeline-cli/src/hierarchy/status.ts
---

## Description

The tick's worktree sweep can delete work that exists nowhere else, and leaves no record that it did.

1. **Unsaved work is removed.** `worktreeDisposition` (`00-worktree-disposition.ts:58-72`) keeps a worktree only while its task is in `inflight/` or its `.active-task` sentinel is under 24 hours old. A task that fails drops the sentinel (`failRun`, Step 13) and leaves `inflight/`; with no PR it becomes `remove-no-pr` once the directory is over 6 hours old, and the sweep removes it with `git worktree remove --force` (`00-sweep.ts:329-333`), uncommitted files included. The module comment "A removed worktree loses nothing" (`:6`) is false for uncommitted changes and for commits never pushed. AISDLC-1406 stopped on the usage limit on 2026-11-30 with about 20 uncommitted files and no PR; its worktree was gone by 2026-12-03 and the work was lost (the removal time is inferred, see 2). The same applies to `remove-closed`, `remove-stale` and `remove-cap`.
2. **No record of removals.** The tick passes no logger to the sweep, the host keeps only the last output line, `DispatchTick` events omit the upkeep result, and `.git/ai-sdlc-sweep-status.json` is overwritten every sweep. Nothing shows which worktree was removed, when, or why.
3. **`removable` is misread.** `cli-hierarchy status` prints `worktrees: N (M removable)`. `M` is the number of removals that failed in the last sweep (`00-sweep.ts:633`), not the number still eligible, and `N` counts unregistered directories that the sweep ignores (`status.ts:211`).

**Five-step review (requirements first).**
1. Question: the requirement is the one the module already states: a removed worktree loses nothing. AISDLC-1108 made removal forced because dirty trees blocked the cleanup of landed work; that requirement stands for merged PRs, where the work is on `main`.
2. Delete: forced removal of a worktree that holds unsaved work when its PR is not merged. No special case for `failed/` is added: the rule is about the work, not the board directory.
3. Simplify: one fact, `unsaved` (the tree has uncommitted or untracked changes, or the branch has commits not on its origin branch), read by the caller with the other facts. A removal disposition other than `remove-merged` with `unsaved` true becomes a keep (`keep-unsaved`). Kept-unsaved worktrees are listed by `status` so a person decides; the sweep never deletes them by age or cap.
4. Accelerate: none.
5. Automate: an append-only removal log on the board (`worktree-sweep.jsonl`: time, path, task id, branch, disposition, unsaved, result); tests for each disposition with and without unsaved work.

Out of scope (left for the planned workflow gap watchdog RFC): detached-HEAD worktrees that are never swept, local branches that are never deleted, a worktree that is a live session's working directory, and the sweep not running while no tick runs. AISDLC-1515 separately makes a limit stop requeue itself.

## Context

No knowledge entries matched (`cli-context query "worktree sweep removes failed task uncommitted work"`). Related: AISDLC-1108 (one eligibility rule; forced removal), AISDLC-1515 (limit stop requeues itself and keeps the worktree), AISDLC-1406 (the lost work).

## Acceptance Criteria
- [ ] #1 A worktree with uncommitted or untracked changes, or with commits not on its origin branch, is not removed under `remove-no-pr`, `remove-closed`, `remove-stale` or `remove-cap`; it is classified `keep-unsaved` (tests for each).
- [ ] #2 A worktree whose PR is merged is still removed when its tree is dirty (test), so landed work does not accumulate.
- [ ] #3 The sweep, `cli-hierarchy status` and `/ai-sdlc:cleanup` (no argument) use the same rule; `/ai-sdlc:cleanup <id>` still removes on request.
- [ ] #4 Every removal attempt appends one line to an append-only log on the board with time, path, task id, branch, disposition, unsaved flag and result; the log survives the next sweep (test).
- [ ] #5 `cli-hierarchy status` prints, with unambiguous labels, the number of worktrees still eligible for removal, the number whose last removal failed, and the kept-unsaved worktrees by task id; the counts use the same set of directories as the sweep.
- [ ] #6 The module comment states the rule that now holds, and `docs/operations/cli-hierarchy.md` describes `keep-unsaved` and the removal log.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
