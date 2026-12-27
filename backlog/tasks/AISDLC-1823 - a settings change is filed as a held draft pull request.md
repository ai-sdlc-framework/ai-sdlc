---
id: AISDLC-1823
title: 'feat(pipeline-cli): a settings change is filed as a held draft pull request'
status: To Do
assignee: []
created_date: '2026-12-27'
labels:
  - pipeline-cli
  - governance
priority: high
dependencies:
  - AISDLC-1821
  - AISDLC-1822
  - AISDLC-1800
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/hierarchy/pr-hold.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/next-step/fixes-pr.ts
---

## Description

**Problem.** Nothing can turn an edited settings file into a pull request that gets a review. The filing functions write only tasks and decisions, and they open pull requests that are ready.

**Cause.** `publish()` in `pipeline-cli/src/cli/file.ts` is private and has no option for a draft or a label. A pull request without a task gets no review round.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a save must end in a reviewed pull request; it does not need a new kind of round. 2. Deleted: a list of files that would not be held. 3. Simplified: the existing fix-on-pull-request round gives the review. 4. Accelerated: one command does both filings. 5. Automated: the review starts without a person.

- Add a command and an exported function that take a file name, the new text and the blob sha of the text that was edited.
- Refuse when the validator of AISDLC-1822 does not accept the text, when nothing changed, or when the file on main no longer has that blob sha.
- Take the task id first. Create the branch `ai-sdlc/<task-id>-settings` from main, change only that file, and open a draft pull request with the label `ai-sdlc/hold` in the same command. The label must exist before that.
- File the task with the existing `--fixes-pr` path. The task says that the edit is finished, that the developer reports the existing commit, and that the file is changed only when a reviewer finding requires it, which the pull request must then say.
- When the task cannot be filed, keep the held draft and return a result that says the review has not started. A second call for the same pull request files only the task.
- `pr-hold --clear` refuses a roster session, the planner included, on a settings branch. The operator at a shell can still clear it.

## Acceptance Criteria

- [ ] #1 A test shows one commit that changes only the named file, a draft, the hold label and a task that carries `fixesPr`.
- [ ] #2 A test shows a refusal for invalid text, for an unchanged text and for an outdated blob sha, with nothing pushed.
- [ ] #3 Comments and layout outside the edit are byte for byte the same (test).
- [ ] #4 A failed task filing leaves a held draft, and a second call adds only the task (test).
- [ ] #5 `pr-hold --clear` is refused for a planner session on a settings branch and allowed on another branch (test).
- [ ] #6 The generated task passes the Definition of Ready and `backlog-drift` (test).
- [ ] #7 No branch stays checked out outside `.worktrees/` (test).
- [ ] #8 The command is described in `docs/operations/`.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0704 (settings editor: held draft pull request plus a task that targets it).
- **Origin.** The operator asked for a settings editor and chose on 2026-12-27 that a save opens a pull request.
- **Limit, accepted in DEC-0704.** A session that removes the label through the GitHub API is not stopped by `pr-hold`.
- **Review.** The hold rules need the security reviewer.
- **Knowledge store.** `cli-context query` returned no entries for the settings editor on 2026-12-27.
