---
id: AISDLC-1796
title: 'fix(pipeline-cli): the worktree sweep leaves a worktree that is still in use'
status: Done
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

- [x] #1 A delivered worktree with unpushed commits keeps `node_modules` and `dist` (test).
- [x] #2 A delivered worktree with a live process inside it keeps them (test).
- [x] #3 A rebase or merge in progress keeps them (test).
- [x] #4 A process check that fails keeps them (test).
- [x] #5 A clean, pushed, idle delivered worktree is pruned as today (test).
- [x] #6 `docs/operations/cli-hierarchy.md` says when the sweep skips a worktree.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Reported to the planner on 2026-12-26. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1646 (pruning), AISDLC-1519 (unsaved work), AISDLC-1412.
- **Control.** The sweep deletes less than before. It adds a protection and removes none.

## Final Summary

## Summary

The sweep now keeps `node_modules` and ignored build output in a delivered worktree that has unsaved or unpushed work, a rebase or merge in progress, a live process inside it, or a check that fails. The fix was already committed and in draft PR #4203; this run rebased it, added tests that pin the rebase check, and pushed.

## Changes

- pipeline-cli/src/steps/00-sweep.ts
- pipeline-cli/src/steps/worktree-prune.ts
- pipeline-cli/src/steps/worktree-prune.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

PR #4203 is still a draft. The review verdicts in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1796/.ai-sdlc/reviews/aisdlc-1796.jsonl are for the earlier commit d87ddf364, not the current head. The new test-only commit answers their finding about the rebase case. The full verification ran before the last rebase onto main; the pre-push gate then passed on the pushed head. The first push failed on a 30 s timeout in pipeline-cli/src/cli/orchestrator.test.ts, which this change does not touch, on a heavily loaded host; the file passed alone and the second push succeeded. Left uncommitted and untouched: the backlog task file's status change to In Progress and the review ledger. Open review suggestions, not addressed: (1) lsof may escape non-ASCII paths, so a live process under such a path could be missed and the reinstallable output pruned; (2) leftover untracked runtime files keep a delivered worktree from being pruned; (3) any non-zero lsof exit counts as a failed check, so a host where lsof always exits non-zero never prunes.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29160 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
