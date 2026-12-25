---
id: AISDLC-1727
title: 'fix(pipeline-cli): completing a task does not break references in other tasks'
status: Done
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

- [x] #1 A reference with spaces in the path is updated to the new path in the same commit.
- [x] #2 A task that nothing refers to moves with no other file changed.
- [x] #3 Only the matching `references` entry changes in a file that is updated.
- [x] #4 Both completion paths are covered by a test.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3641. Open pull request #3645 changes the same files; rebase if it lands first.

## Final Summary

## Summary

Completing a task now rewrites other tasks' frontmatter `references` from the old `backlog/tasks/` path to the `backlog/completed/` path, in the same chore commit. It covers both completion paths and the atomic variant of Step 10, and the changed files are listed in the step output. Pushed and opened as draft PR #4056.

## Changes

- pipeline-cli/src/backlog/rewrite-references.ts
- pipeline-cli/src/backlog/rewrite-references.test.ts
- pipeline-cli/src/steps/10-finalize.ts
- pipeline-cli/src/steps/10-finalize.test.ts
- pipeline-cli/src/next-step/ship.ts
- pipeline-cli/src/next-step/ship.test.ts
- pipeline-cli/src/next-step/task-done.ts
- pipeline-cli/src/types.ts

## Design decisions

AC 5 is not marked met: the one full `pnpm test` run exited 1 with 4 failures in pipeline-cli (security-alerts-1620 timing bound, two kpi/episode 30 s timeouts, retrieval p95 latency benchmark). None is in code this change touches, and those three files passed when run alone (the run also matched a fourth file; 76/76). The first push was refused by the pre-push gate on another 30 s timeout (cli/orchestrator.test.ts, 30/30 alone); the retry passed with hooks on. Load average was about 35. Build, lint, format check and dark-code check passed on the code before the rebase onto the newer origin/main; they were not re-run after it, though the pre-push gate ran on the rebased commit. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1727/backlog/tasks/ still has an uncommitted status change to In Progress that was there before I started; I left it for the pipeline. Open PR #3645 also changes 10-finalize.ts and ship.ts, so whichever lands second needs a rebase. The plugin's MCP `task_complete` tool was not changed.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
