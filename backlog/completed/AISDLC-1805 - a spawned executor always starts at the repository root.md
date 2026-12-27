---
id: AISDLC-1805
title: 'fix(pipeline-cli): a spawned executor always starts at the repository root'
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
  - pipeline-cli/src/hierarchy/spawn.ts
  - pipeline-cli/src/hierarchy/spawn.test.ts
  - pipeline-cli/src/hierarchy/up.ts
---

## Description

**Problem.** An executor spawned for one task starts in the folder its caller happens to be in. On 2026-12-26 the dispatch session had changed into `pipeline-cli/src/dispatch`. The four executors spawned from there started in that folder, and a second `.ai-sdlc` folder was created inside the source tree.

`hierarchyUp` in `up.ts` resolves the repository root and launches with it. The spawn path in `spawn.ts` calls `launchSession` with the caller's own `cwd`, so it skips that step.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a session belongs to a repository, not to the folder its caller was in. 2. Deleted: the dependence on the caller's folder. 3. Simplified: the root resolution that `up` uses is reused. 4. Accelerated: nothing. 5. Automated: nothing new.

- In `spawn.ts`, resolve the repository root the way `hierarchyUp` does, before `launchSession`, and launch with that root.
- When no root can be resolved, refuse the spawn with a message that names the folder. Start nothing.
- Check whether `restart.ts` has the same gap. If it does, fix it the same way.

## Acceptance Criteria

- [x] #1 A spawn called from a subfolder of the main checkout launches the session at the repository root (test).
- [x] #2 A spawn called from a linked worktree launches at the main checkout root (test).
- [x] #3 A spawn called from outside a repository starts nothing and names the folder (test).
- [x] #4 A restart called from a subfolder launches at the repository root (test).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Seen by the planner on 2026-12-26. The operator ruled that day that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-664.6 (sessions launch at the repository root).
- **Control.** Nothing is loosened: a spawn that was allowed from a wrong folder now starts in the right one, or is refused.

## Final Summary

## Summary

`cli-hierarchy spawn` and `restart` now launch at the main checkout root, using the same resolution as `up` (moved into `atRepositoryRoot`), and refuse to start a session from outside a repository. Draft PR #4208 is open.

## Changes

- pipeline-cli/src/hierarchy/up.ts
- pipeline-cli/src/hierarchy/spawn.ts
- pipeline-cli/src/hierarchy/restart.ts
- pipeline-cli/src/hierarchy/spawn.test.ts

## Design decisions

The final full run of build, test, lint and format:check passed. An earlier full run had two failures. The idle-tick process budget test failed at 32 of 30 processes because of my extra git calls, fixed by resolving the root only when a session is about to start. control-service `sampler.test.ts` failed once, then passed alone and in the final full run.

Outside a repository, spawn starts no session, but it may first reclaim an orphaned tmux session tagged for this board.

Not covered: `defaultHierarchyDeps` still reads project `settingsFiles` relative to the caller's folder, as it already did for `up`.

The first push failed because the pre-push patch-coverage step timed out after 30 minutes waiting for the verify slot held by the AISDLC-1799 run (pid 55581). The retry succeeded, with hooks not bypassed.

The task file in `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1805/backlog/tasks/` has an uncommitted status change to In Progress that I did not make; I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1187 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
