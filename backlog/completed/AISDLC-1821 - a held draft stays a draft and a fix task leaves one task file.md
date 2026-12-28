---
id: AISDLC-1821
title: 'fix(pipeline-cli): a held draft stays a draft and a fix task leaves one task file'
status: Done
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

- [x] #1 A test shows that a held draft with a verdict record and clean checks stays a draft, and that the same draft without the label is marked ready.
- [x] #2 A test shows that the auto-arm template skips a pull request with the label.
- [x] #3 A test with a target branch older than the task file shows one copy, in `backlog/completed`, after landing.
- [x] #4 A test shows that an id which is only a prefix of another id is not touched.
- [x] #5 Running the removal twice opens no second pull request (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0704 (settings editor: held draft pull request plus a task that targets it).
- **Origin.** Found while the plan of DEC-0704 was checked; both gaps exist without the settings editor. The two copies were shown with squash, merge and rebase in a throwaway repository.
- **Control.** Both changes tighten; none loosens a check.
- **Knowledge store.** `cli-context query` returned no entries for the settings editor on 2026-12-27.

## Final Summary

## Summary

> Note: this summary was written before the pipeline pushed this branch; any statement in it about a refused push or a missing PR is out of date.

Committed the fix but could not push it, so no pull request is open. The ready sweep and the adopter auto-arm template now skip a PR labelled `ai-sdlc/hold`. The reconcile pass now files a PR that removes the leftover `backlog/tasks` copy of a landed `fixesPr` task.

## Changes

- pipeline-cli/src/hierarchy/mark-ready.ts
- pipeline-cli/src/hierarchy/mark-ready.test.ts
- pipeline-cli/src/hierarchy/leftover-task.ts
- pipeline-cli/src/hierarchy/leftover-task.test.ts
- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/cli/dispatch.ts
- orchestrator/src/cli/commands/init-templates.ts
- orchestrator/src/cli/commands/init-features.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

NOT PUSHED: the branch ai-sdlc/aisdlc-1821-fix-pipeline-cli-a-held-draft-stays-a-draft-and-a- is not on origin. Worktree: /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1821. I did not use --no-verify.

Push attempts, all stopped by the pre-push patch-coverage gate:
1. `status prints an empty roster as text and json` failed because it read the live decision catalog. AISDLC-1818 fixed this on main and I rebased onto it.
2. The exclusive verify slot wait timed out after 30m (held by AISDLC-1810).
3. `src/cli/orchestrator.test.ts > runs N ticks when --max-ticks is set + flag is enabled` hit its 30000ms test timeout under coverage load (78s).
4. The verify slot wait timed out after 30m again (held by AISDLC-1779 at the timeout).
5. The same `runs N ticks` test timed out again (40s).

That test is in a file this change does not touch, and it passed when run alone (about 11s). I did not check whether it also fails on origin/main.

Test results: the last full `pnpm test` ran before the rebase onto AISDLC-1818, with one failure (the roster test) and all orchestrator tests passing. It was not rerun in full afterwards, so AC 6 is not claimed. Build, lint and format passed before that rebase, and build passed again after it. Patch coverage has not been evaluated, because the coverage run failed each time it ran.

For reviewers:
- The removal PR comes from `ai-sdlc/close-<id>-leftover`, which puts it in the docs lane, and is armed through cli-merge-if-eligible. It runs from the reconcile pass, using done verdicts that carry `fixesPr` and whose target PR has a landed record.
- The hold label is read from the fresh `gh pr view` call, not the cached PR list, which has no labels field.
- `markPrReady` (the single-PR flip after a repair push) still does not read the hold label. It was outside this task's wording and may be worth a follow-up.
- The auto-arm template does not disarm a PR that was already armed before the label was added.
- The task file has an uncommitted status change in the worktree that was there before my commit. I left it for finalize.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (5935 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
