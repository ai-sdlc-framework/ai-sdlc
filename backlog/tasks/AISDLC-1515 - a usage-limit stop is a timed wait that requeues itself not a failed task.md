---
id: AISDLC-1515
title: "A usage-limit stop (HTTP 429 with a reset time) is a timed wait that resumes itself, not a failed task"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - dispatch
  - fix
dependencies: []
references:
  - pipeline-cli/src/dispatch/complete.ts
  - pipeline-cli/src/dispatch/types.ts
  - pipeline-cli/src/hierarchy/playbook.ts
  - pipeline-cli/src/dispatch/requeue.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
---

## Description

AISDLC-1406's developer subagent hit the weekly subscription limit (HTTP 429, reset 2026-12-01 12:00 America/Vancouver) on 2026-11-30T02:36Z with about 20 uncommitted files in `.worktrees/aisdlc-1406`. The executor recorded outcome `quota-exhausted`, the task moved to `failed/`, and it sat there 5 days past the reset. `quota-exhausted` is in `REQUEUEABLE_CAUSES` (`pipeline-cli/src/hierarchy/playbook.ts:79`), but the verdict carries `outcome: quota-exhausted` and no `cause`, so (to confirm first) the playbook rule keyed on cause never matched. The operator asked for the quota requirement to be questioned (2026-12-06).

**Five-step review (requirements first).**
1. Question: the limit is the dependency's (Anthropic subscription) and is not ours to remove. Its only legitimate requirement on us is "stop spending while limited". "A limit stop is a failure" and "recovery is manual" are our additions; neither is required. Nothing about the task is wrong.
2. Delete: the failure classification for a limit stop that names a reset time.
3. Simplify: on a 429 with a reset time the executor commits its partial work to the task branch (a WIP commit, never pushed as a PR) and completes with a waiting outcome carrying `resumeAfter: <ISO reset>`. The tick returns the manifest to the queue once `resumeAfter` has passed, keeping the branch and worktree so the next run continues from the WIP commit. A 429 without a reset time stays `quota-exhausted` and requeues through the existing playbook, with `cause` set from the outcome so the rule matches.
4. Accelerate: none. This adds no throttle, spacing, cap or degraded mode before a limit is hit (the dependency-limit rule); it only changes how a stop that already happened is recorded and resumed. The stop itself is still reported to the planner as it happens.
5. Automate: Vitest for the verdict mapping, the timed requeue, and resume-from-branch.

## Context

No knowledge entries matched (`cli-context query "quota exhausted requeue usage limit"`). Evidence: `.ai-sdlc/dispatch/failed/AISDLC-1406.verdict.json`. Related: DEC-0445 (GitHub REST quota episode; a different dependency, untouched here).

## Acceptance Criteria
- [ ] #1 Before changing anything, a test reproduces the AISDLC-1406 verdict shape and shows whether the playbook requeues it; the finding is stated in the PR body.
- [ ] #2 A usage-limit stop with a reset time is recorded as a wait with `resumeAfter`, not in `failed/`, and its partial work is committed to the task branch.
- [ ] #3 The tick requeues a waiting task once `resumeAfter` has passed, and the next run reuses its branch and worktree.
- [ ] #4 A `quota-exhausted` verdict without a reset time gets `cause: quota-exhausted` and is requeued by the existing playbook rule.
- [ ] #5 `cli-hierarchy status` lists waiting tasks with their resume time.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
