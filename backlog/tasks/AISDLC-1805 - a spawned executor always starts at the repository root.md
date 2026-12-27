---
id: AISDLC-1805
title: 'fix(pipeline-cli): a spawned executor always starts at the repository root'
status: To Do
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

- [ ] #1 A spawn called from a subfolder of the main checkout launches the session at the repository root (test).
- [ ] #2 A spawn called from a linked worktree launches at the main checkout root (test).
- [ ] #3 A spawn called from outside a repository starts nothing and names the folder (test).
- [ ] #4 A restart called from a subfolder launches at the repository root (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Seen by the planner on 2026-12-26. The operator ruled that day that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-664.6 (sessions launch at the repository root).
- **Control.** Nothing is loosened: a spawn that was allowed from a wrong folder now starts in the right one, or is refused.
