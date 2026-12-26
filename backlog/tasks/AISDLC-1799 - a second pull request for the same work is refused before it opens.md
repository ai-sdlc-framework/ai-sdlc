---
id: AISDLC-1799
title: 'fix(plugin): a second pull request for the same work is refused before it opens'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - plugin
  - governance
  - bug
priority: high
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hooks.json
  - pipeline-cli/src/governance/merge-if-eligible.ts
  - pipeline-cli/src/hierarchy/superseded.ts
  - docs/operations/merge-without-queue.md
---

## Description

**Problem.** A session can open a second pull request with the same commit as one that is already open. On 2026-12-25 the planner opened #4097 from the branch `ai-sdlc/rfc-text-0026-0032`. No merge lane accepts that name: `cli-merge-if-eligible` wants a task id in the name, or `ai-sdlc/file-*`, `ai-sdlc/update-*`, `ai-sdlc/close-*` or `docs/*` for a docs change. The planner learned this only when it tried to land the pull request. Eleven minutes later it opened #4099 from a `docs/*` branch with the same commit, 17d0a56df.

#4099 merged and #4097 stayed open. `cli-dispatch close-superseded 4097` refuses with "branch was not opened by the CLI", so only a person can close it. Until then it is held for the planner and reported again and again.

**Cause.** The branch name is checked at merge time and not when the pull request is opened. Nothing checks whether the commit is already in an open pull request.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one piece of work has one pull request, and later changes are pushed to its branch. 2. Deleted: the replacement pull request. A wider automatic close is not needed when no duplicate opens, so DEC-0266 stays as it is. 3. Simplified: the name rule that the merge gate has is used earlier; there is no second copy of it. 4. Accelerated: a wrong name is found before CI runs once. 5. Automated: a check on `gh pr create`, last.

Before a session runs `gh pr create`, a hook checks two things:

- **Name.** The head branch must fit a merge lane, by the same function that `cli-merge-if-eligible` uses. The refusal names the accepted forms. This check runs only where `governance.allowMerge` lets agents merge.
- **Same work.** No open pull request in the repository may have the same head commit, or a head commit that the new branch contains and main does not. The refusal names that pull request and says to push to its branch.

A pull request that is stacked on another on purpose names that branch as its `--base`, and passes. When GitHub cannot be read, the command goes on and one line says that the check did not run.

The planner command and `docs/operations/merge-without-queue.md` say in one line each: one piece of work, one pull request; push follow-up changes to its branch.

## Acceptance Criteria

- [ ] #1 `gh pr create` from `ai-sdlc/rfc-text-0026-0032` is refused, and the message names the accepted forms (test).
- [ ] #2 `gh pr create` from a `docs/*` branch whose head commit is in an open pull request is refused, and the message names that pull request (test).
- [ ] #3 A branch that adds commits on top of an open pull request is refused, unless `--base` names that pull request's branch (tests).
- [ ] #4 A normal task branch, filing branch and docs branch pass (tests).
- [ ] #5 The hook and `cli-merge-if-eligible` use one definition of the accepted names (test).
- [ ] #6 A failed GitHub read lets the command through with one line (test).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-26 why the same content had two pull requests, and that the gap is looked at.
- **Related.** DEC-0265, DEC-0266, AISDLC-1006, AISDLC-1011, AISDLC-1800.
- **Control.** The change adds a refusal and weakens none.
