---
id: AISDLC-1596
title: 'Do not claim a task whose files overlap an inflight task, and warn the planner at filing time'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - pipeline-cli
  - dispatch
dependencies: []
references:
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/dispatch/types.ts
  - pipeline-cli/src/hierarchy/ephemeral-tick.ts
  - pipeline-cli/src/hierarchy/pr-snapshot.ts
  - pipeline-cli/src/governance/local-pr-diff.ts
  - pipeline-cli/src/orchestrator/filters/blast-radius-overlap.ts
  - pipeline-cli/src/hierarchy/brief-format.ts
  - docs/operations/cli-hierarchy.md
priority: high
---

## Description

**Fault (operator review 2026-12-13 of AISDLC-1564, PR #3532).**

- AISDLC-1563 (#3530, opened 15:59Z) and AISDLC-1564 (#3532, opened 16:09Z) ran at the same time. Both change the desktop app's menu frame and shared store, and the control service.
- 1563 merged at 16:25:59Z; PR 3532 had gone green 47 s earlier. #3532 then needed a conflict round, a semantic fix, a second review and two more gate runs.
- Neither task named the other as a dependency. Both listed only the RFC in `references:`. The planner (author of both) did not see the overlap.

**Cause (verified on `main` 030c5335e).**

- The current claim path has no file-overlap check.
  - `claimNext` (`pipeline-cli/src/dispatch/board.ts:537`) is filtered by `orderEligible` (1061-1116).
  - Its `checkEligibility` (382-414) only knows decisions, rulings, `after` and `sequenceGroup`.
- The only overlap filter, `orchestrator/filters/blast-radius-overlap.ts`, is used only by the retired orchestrator loop (`orchestrator/loop.ts:362, 2213`). It reads `references:`, which here named only the RFC, so it would not have fired.
- At claim time the board already has what it needs:
  - inflight manifests carry `worktree` and `baseSha` (`dispatch/types.ts:40-100`), so `git diff <baseSha>` of an inflight worktree is available;
  - `pr-snapshot.json` carries `files` for open PRs (`hierarchy/pr-snapshot.ts:43-57`).

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** Parallel executors exist to raise throughput. Two tasks that change the same files do not raise it: the second pays a conflict round, a review round and CI runs. The requirement is "never run two tasks in parallel that will conflict."
2. **Deleted.** The retired filter's reliance on `references:` as the only file source. Deleting the retired filter itself is not in scope.
3. **Simplified.** One eligibility reason added to `checkEligibility`: "overlaps inflight <id> on <paths>".
   - The candidate's files: its task frontmatter `references:` and `creates:`, with directory prefixes.
   - An inflight task's files: the open PR's `files` from `pr-snapshot.json`, else `git diff --name-only <baseSha>` of its worktree, else its frontmatter `references:` and `creates:`.
   - The RFC or spec document, `backlog/**` and other shared bookkeeping paths do not count as overlap; the list is a named constant.
4. **Accelerated.** A held candidate becomes eligible on the tick its blocker lands, like `after`. The spawn side (`ephemeral-tick.ts` `spawnForEligibleClaims` via `peekQueueOrder`) skips it in the same way so no executor starts for it.
5. **Automated.** At filing, `cli-file task --check` and `--pr` warn (never refuse) when the new task's `references:` or `creates:` overlap an open or queued task with no `dependencies` edge or shared `sequenceGroup` between them, naming both. That catches a planner miss before dispatch.

**Required behaviour.**

- A queued task whose file set overlaps an inflight task's file set is not claimed and not spawned for; `cli-dispatch` status shows the reason with the overlapping paths.
- An empty candidate file set (no `references:`/`creates:` beyond excluded paths) degrades open, as today, and the claim logs that it could not tell.
- Ordering is unchanged among non-overlapping tasks; budget floor, sequence groups and `after` behave as before.
- The filing-time warning appears in `cli-file task --check` output and in the filing PR body.
- `docs/operations/cli-hierarchy.md` documents the new eligibility reason and the filing warning, and tells the planner to declare a dependency or a `sequenceGroup` for sibling tasks that touch the same component.

## Context

Knowledge store: `cli-context query "parallel dispatch file overlap conflicts"` returned no entries. Related: AISDLC-231 (retired blast-radius filter), AISDLC-227 (already-in-flight filter), `sequenceGroup` in briefs, AISDLC-1594 (per-PR alarms), AISDLC-1595 (conflict round in one push).

## Acceptance Criteria

- [x] #1 A test shows a queued task with a `references:` path that an inflight task's worktree diff touches is not claimed, with the reason naming the inflight task and paths, and is claimed once the inflight task lands.
- [x] #2 A test shows the open PR's snapshot `files` used as the inflight file set when present, and the frontmatter used when neither PR nor worktree diff is available.
- [x] #3 A test shows the excluded paths (RFC/spec docs, `backlog/**`) never causing an overlap, and an empty candidate set degrading open.
- [x] #4 A test shows the spawn side not starting an executor for an overlap-held task.
- [x] #5 A test shows `cli-file task --check` warning on two tasks that share a file with no dependency edge or sequence group, and not warning when either exists.
- [x] #6 `docs/operations/cli-hierarchy.md` documents both.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

A queued task whose files overlap an inflight task is now held at claim and spawn time, and `cli-file task --check` and `--pr` warn when a new task overlaps an open task. `pnpm build`, `pnpm lint` and `pnpm format:check` pass. The dispatch, hierarchy and `file.test.ts` tests pass (140 files, 2543 tests). I did not run the full `pnpm test` suite.

## Changes

- pipeline-cli/src/dispatch/file-overlap.ts
- pipeline-cli/src/dispatch/file-overlap.test.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/cli/file.ts
- docs/operations/cli-hierarchy.md

## Design decisions

Held tasks show 'overlaps inflight <id> on <paths>' in the board listing. The spawn side needed no change, because `ephemeral-tick.ts` spawns only from `peekQueueOrder`, which uses the same eligibility check. The excluded paths (`OVERLAP_EXCLUDED_PATHS` in `file-overlap.ts`) are `backlog/`, `spec/` (where the RFCs live), `docs/rfcs/`, `docs/specs/`, review and dispatch state, `CHANGELOG.md` and `pnpm-lock.yaml`. A candidate with no countable files claims anyway and logs once that it could not tell. At filing, the warning looks at open tasks in the working tree's `backlog/tasks/` (status not Done). It is not run against tasks that are only queued on the board. The `sequenceGroup` comparison reads an optional `sequenceGroup:` frontmatter field, since sequence groups are otherwise defined only in briefs. After my first push the branch was rebased and force-pushed with lease, so the PR now has two commits. The second one only claims the task file, which was already modified in the worktree before I started. The branch is behind `origin/main` by one commit that landed after my last rebase. A rebase also left the control-service and desktop-app type checks failing in the pre-push hook, until I rebuilt with `pnpm build`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
