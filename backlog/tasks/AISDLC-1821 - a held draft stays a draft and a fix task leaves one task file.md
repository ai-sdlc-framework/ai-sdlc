---
id: AISDLC-1821
title: 'fix(pipeline-cli): a held draft stays a draft and a fix task leaves one task file'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - pipeline-cli
  - orchestrator
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/mark-ready.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - orchestrator/src/cli/commands/init-templates.ts
---

## Description

**Problem.** Two gaps show when a task with `fixesPr` runs on a held draft pull request. First, the sweep that marks drafts ready turns a held draft ready, and the auto-arm workflow that `init` writes for adopters would then arm it. Second, when the target branch is older than the commit that added the task file to main, the task file is on main in both `backlog/tasks` and `backlog/completed` after the pull request lands.

**Cause.** `markReadyAfterCodeql` in `mark-ready.ts` and the auto-arm workflow in `init-templates.ts` never read the label `ai-sdlc/hold`. The round copies the task file into the older branch and moves it to `backlog/completed`; git keeps the copy that main added, and nothing removes it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the hold label must mean the same everywhere; a task must have one file. 2. Deleted: nothing. 3. Simplified: one label check that uses the existing constant; the leftover file is removed after landing and the round itself is unchanged. 4. Accelerated: nothing. 5. Automated: the removal, which is a manual step today.

- The ready sweep skips a pull request with the label `ai-sdlc/hold` and reports the reason.
- The auto-arm workflow template skips a pull request with that label.
- After a pull request of a `fixesPr` task has landed, a task file that is on main in both folders is removed from `backlog/tasks` through a filing pull request. Keep the copy in `backlog/completed` as it is. Use the existing filing functions.
- Do not remove a file when the copy in `backlog/completed` is missing or belongs to another id (AISDLC-1789 and AISDLC-1789.1 are two tasks).

## Acceptance Criteria

- [ ] #1 A test shows that a held draft with a verdict record and clean checks stays a draft, and that the same draft without the label is marked ready.
- [ ] #2 A test shows that the auto-arm template skips a pull request with the label.
- [ ] #3 A test with a target branch older than the task file shows one copy, in `backlog/completed`, after landing.
- [ ] #4 A test shows that an id which is only a prefix of another id is not touched.
- [ ] #5 Running the removal twice opens no second pull request (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0704 (settings editor: held draft pull request plus a task that targets it).
- **Origin.** Found while the plan of DEC-0704 was checked; both gaps exist without the settings editor. The two copies were shown with squash, merge and rebase in a throwaway repository.
- **Control.** Both changes tighten; none loosens a check.
- **Knowledge store.** `cli-context query` returned no entries for the settings editor on 2026-12-27.
