---
id: AISDLC-1717
title: 'A fixes-pr task runs on the target PR branch in the next-step engine, and its chain continues'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - dispatch
  - bug
dependencies: []
references:
  - pipeline-cli/src/next-step/init.ts
  - pipeline-cli/src/next-step/resume-branch.ts
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/steps/02-compute-branch.ts
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
priority: high
dispatchable: true
---

## Description

**Gap.** A task filed with `cli-file task --fixes-pr <n>` ends in a second, stacked PR that no agent may merge, and the tasks queued after it stay held. Reported by an adopter on 0.56.0 (2026-12-24).

**Seen.** The manifest had `fixesPr`, `prHeadRef` and `branch` set to the target PR's head branch. The run used a title-derived branch instead, and the developer opened a PR with the target branch as its base. `cli-merge-if-eligible` refuses a base other than `main`. The landing record went from `manifest-branch-mismatch` (report-only) to `pending` with action `none`, so nobody was told.

**Cause 1, the branch.** AISDLC-1054 and AISDLC-1070 put the `fixesPr` handling in `execute-pipeline.ts`. Executors run `/ai-sdlc execute`, which uses the `next-step` engine. No file in `pipeline-cli/src/next-step/` mentions `fixesPr`: `init.ts` calls `computeBranchName({ taskId, task, workDir })` without it, and `resolveResumeBranch` reads the manifest branch only when the manifest has a `resume` block.

**Cause 2, the chain.** `checkEligibility` in `dispatch/board.ts` holds a task until each `after` task has landed. A task that delivers onto an open PR lands only when that PR merges. With several tasks for one PR, the second waits for the merge, and the PR may be waiting for the second task. Fixing cause 1 alone leaves this hold in place.

## Context

`cli-context query "fixesPr next-step branch"` returned no knowledge entries. Prior work: AISDLC-1054, AISDLC-1070, AISDLC-1363 (lease push to the target PR's branch), AISDLC-1716 (a PR converted to draft stays a draft).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: a fix for an open PR belongs on that PR. It stands. A separate PR is not required.
2. Deleted: the second PR. The merge gate's `main`-only base rule is not changed.
3. Simplified: `next-step` uses the same `fixesPr` and `prHeadRef` options that `computeBranchName` already takes.
4. Accelerated: queued tasks for one PR run one after the other without waiting for a merge.
5. Automated: a test on the `next-step` engine, because the existing test covers only `executePipeline`.

## Acceptance Criteria

- [ ] AC-1: in the `next-step` engine, a fresh task whose manifest has `fixesPr` starts from the current head of the target PR's branch and pushes to it. A test with a fake `gh` and a real git remote covers init through ship.
- [ ] AC-2: ship creates no PR for such a task. It records the target PR in the verdict and adds the "fixed by" note to that PR.
- [ ] AC-3: a target PR that is a draft before the task is still a draft after it.
- [ ] AC-4: a target PR from a fork, or with a protected head branch, is refused with a named reason and no fallback to a new branch.
- [ ] AC-5: a queued task whose `after` task has the same `fixesPr` and a success verdict is eligible before the target PR merges. An `after` task with another `fixesPr`, or none, holds it as before. Tests cover both.
- [ ] AC-6: an open task PR whose base is not `main` is reported once to the planner with the reason, instead of `pending` with action `none`. A test covers it.
- [ ] AC-7: a task without `fixesPr` behaves as before, and `cli-merge-if-eligible` still refuses a base other than `main`.
- [ ] AC-8: `docs/operations/cli-hierarchy.md` describes the chain rule.
