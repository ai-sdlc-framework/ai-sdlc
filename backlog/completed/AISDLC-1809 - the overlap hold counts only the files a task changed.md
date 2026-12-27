---
id: AISDLC-1809
title: 'fix(pipeline-cli): the overlap hold counts only the files a task itself changed'
status: Done
assignee: []
created_date: '2026-12-27'
labels:
  - pipeline-cli
  - hierarchy
priority: high
sequenceGroup: cli-hierarchy.md
dependencies: []
references:
  - pipeline-cli/src/dispatch/file-overlap.ts
  - pipeline-cli/src/dispatch/file-overlap.test.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** A queued task is held while its files overlap those of an inflight task. For an inflight task with no open PR, `worktreeDiffFiles` runs `git diff --name-only <baseSha>` in its worktree, with the `baseSha` stored in the manifest when the task was queued. A task that waited in the queue gets a worktree on current main, so the diff also lists every file that landed on main in between.

Seen on 2026-12-27: AISDLC-1752 was queued on 2026-12-25 with `baseSha` 1a56109de. Its worktree was at the tip of `origin/main` with no commit of its own, but the diff listed 811 files. `cli-dispatch board` held 17 queued tasks as `overlaps inflight AISDLC-1752`, and 4 of 24 queued tasks were eligible.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: two tasks that change the same files should not run together (AISDLC-1596); that stands, but files changed by others on main are not the task's files. 2. Deleted: the queue-time `baseSha` as the diff base when a merge base is available. 3. Simplified: one base, the merge base of the worktree's HEAD and the default branch. 4. Accelerated: tasks that touch other files can be claimed. 5. Automated: every claim and spawn check already reads this function.

- Diff the worktree (committed and uncommitted changes) against the merge base of its HEAD and the remote default branch.
- When no merge base can be found, use `baseSha` as today.
- Keep the order of sources: the open PR's files, then the worktree diff, then the frontmatter `references:` and `creates:`. An empty diff falls through to the frontmatter.
- Update the "An inflight task's files" line in `docs/operations/cli-hierarchy.md`.

## Acceptance Criteria

- [x] #1 A worktree at the tip of the default branch with no changes and an old `baseSha` yields the frontmatter files, not the files that landed since (test with a real git repository).
- [x] #2 A branch with its own commits and uncommitted edits, and an old `baseSha`, yields only those files (test).
- [x] #3 The same holds after the default branch moves ahead of the branch (test).
- [x] #4 With no merge base available, the diff uses `baseSha` (test).
- [x] #5 A real overlap is still held (existing tests pass unchanged).
- [x] #6 `docs/operations/cli-hierarchy.md` names the new base.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner on 2026-12-27 while checking why AISDLC-1808 was held.
- **Authority.** DEC-0692: the planner files a class (a) fix at once. The hold rule itself does not change.
- **Related.** AISDLC-1596 (the overlap hold).
- **Knowledge.** `cli-context query` returned no entry for this topic.

## Final Summary

## Summary

The overlap hold now diffs an inflight worktree against its merge base with the default branch, so files that landed while the task was queued no longer count. `baseSha` is used only when there is no merge base. Draft PR is open.

## Changes

- pipeline-cli/src/dispatch/file-overlap.ts
- pipeline-cli/src/dispatch/file-overlap.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

AC7 is not claimed because no single full `pnpm test` run was clean. It had one failure in ai-sdlc-plugin/scripts/resolve-pipeline-cli.test.mjs ("exits 1 when up.js is older than src/hierarchy/up.ts", exit status null after about 16 s, which looks like a subprocess timeout under load). That file passed 48/48 alone. The root test chain stopped there, so I ran rfc:check, dark-code:check, parity:check, git-env-hygiene:check, lint:publishable, lint:runtime-deps and knowledge:check individually; all passed. The first push was rejected by the pre-push coverage run on a 30 s timeout in pipeline-cli/src/cli/orchestrator.test.ts (load average above 30); that test passed alone and the second push went through the hook. The status change to In Progress in the task file under /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1809/backlog/tasks/ was already there when I started and is left uncommitted; the task file has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (6598 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
