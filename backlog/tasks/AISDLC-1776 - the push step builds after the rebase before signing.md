---
id: AISDLC-1776
title: 'fix(pipeline-cli): the push step rebuilds the workspace after the rebase that comes before it'
status: In Progress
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

- [ ] #1 After a pre-sign rebase that moved the branch, step 11 builds before the push check (test).
- [ ] #2 Without a move no build runs (test).
- [ ] #3 An untrusted run does not build (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-1111, AISDLC-1278, AISDLC-1740.
