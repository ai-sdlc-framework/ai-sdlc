---
id: AISDLC-1776
title: 'fix(pipeline-cli): the push step rebuilds the workspace after the rebase that comes before it'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - bug
priority: high
dependencies: []
references:
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/next-step/ship.test.ts
  - pipeline-cli/src/steps/11-push-and-pr.ts
  - pipeline-cli/src/steps/ensure-workspace-built.ts
  - pipeline-cli/src/steps/ensure-workspace-built.test.ts
---

## Description

**Problem.** On PR 4062 (AISDLC-1740) the push was refused by type errors in `control-service` that came from stale build output. `preSignRebase` in `next-step/ship.ts` rebases the branch and does not build. Step 11 then reads `HEAD`, which is already rebased, and passes it to `ensureWorkspaceBuilt` as `changedSince`. Nothing seems to have moved, so the build is skipped and the push check reads old output. AISDLC-1111 meant to cover this and missed the earlier rebase.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a check of rebased sources needs a build of rebased sources. 2. Deleted: nothing. 3. Simplified: the build decision uses the commit that was last built or verified, not the current one. 4. Accelerated: no lost developer round after a false refusal. 5. Automated: a test covers the order of the two steps.

- Carry the commit from before `preSignRebase` to step 11 and use it as `changedSince`. Do not build when no rebase moved the branch.
- An untrusted run still never builds on the host (AISDLC-1278).

## Acceptance Criteria

- [x] #1 After a pre-sign rebase that moved the branch, step 11 builds before the push check (test).
- [x] #2 Without a move no build runs (test).
- [x] #3 An untrusted run does not build (test).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-1111, AISDLC-1278, AISDLC-1740.

## Final Summary

## Summary

The push step in `shipTask` now builds the workspace when the pre-sign rebase moved the branch, and stops without pushing if the build fails. Untrusted runs never build on the host. Draft PR 4152 is open.

## Changes

- pipeline-cli/src/next-step/ship.ts
- pipeline-cli/src/next-step/ship.test.ts
- pipeline-cli/src/next-step/types.ts
- pipeline-cli/src/steps/ensure-workspace-built.ts
- backlog/tasks/AISDLC-1776 - the push step builds after the rebase before signing.md

## Design decisions

The task text places the skipped build in `pushAndPr` (steps/11-push-and-pr.ts). The path that runs `preSignRebase` actually pushes from `shipTask` in next-step/ship.ts, which had no build at all, so the fix is there and `pushAndPr` is unchanged. The new `preRebaseSha` field in the run state carries the pre-rebase HEAD across a post-rebase re-review. The build is skipped when `isUntrustedProcess()` is true, which includes GitHub Actions without AI_SDLC_INTERNAL_RUN. The full verify ran before the final rebase onto origin/main (one new commit, AISDLC-1767); the pre-push affected tests and patch coverage ran after it. The first push was refused by a 30s timeout in the unrelated cli/orchestrator.test.ts under high load; it passed alone and the retry pushed. `npx backlog-drift check` exits 1 on this tree, with no error lines found in its output, only warnings on other tasks. The commit also carries the task file's status change to In Progress, which was already uncommitted in the worktree.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (2553 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
