---
id: AISDLC-1800
title: 'feat(pipeline-cli): cli-file files several tasks in one pull request'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - backlog
priority: medium
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/cli/file.test.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** `cli-file task --pr` takes one task file. A batch of tasks from one review becomes one pull request and one CI run for each task. `cli-file task --check` already takes several files.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a filing needs its checks for each task, not its own pull request for each task. 2. Deleted: the extra pull requests and CI runs. 3. Simplified: `--pr` takes the same list of files as `--check`. 4. Accelerated: a batch lands with one CI run. 5. Automated: nothing.

- `cli-file task <path>... --pr` checks every file first. When one fails, nothing is filed and each failure is listed.
- All files go into one commit on one `ai-sdlc/file-*` branch, and one pull request lists every task id.
- Each task gets its brief entry, as today.
- `cli-file rebase` on any task of the batch rebuilds the whole batch.
- `--fixes-pr` stays limited to one file.

A call with one file works as today.

## Acceptance Criteria

- [ ] #1 Three valid drafts give one commit, one branch and one pull request that names all three ids (test).
- [ ] #2 One bad draft among three files nothing and lists the failure (test).
- [ ] #3 Every task of the batch has a brief entry (test).
- [ ] #4 `rebase` on one id of the batch keeps the other tasks in the pull request (test).
- [ ] #5 A call with one file gives the same branch name and title as today (test).
- [ ] #6 `docs/operations/cli-hierarchy.md` describes the batch form.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-26 why more pull requests are opened than the work needs. The tasks AISDLC-1789 to 1797, 1799 and 1800 were filed by hand in one pull request because the command could not do it.
- **Related.** AISDLC-1579, AISDLC-1799.
- **Control.** Every task passes the same checks as today.
