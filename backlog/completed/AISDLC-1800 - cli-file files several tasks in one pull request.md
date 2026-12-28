---
id: AISDLC-1800
title: 'feat(pipeline-cli): cli-file files several tasks in one pull request'
status: Done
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

- [x] #1 Three valid drafts give one commit, one branch and one pull request that names all three ids (test).
- [x] #2 One bad draft among three files nothing and lists the failure (test).
- [x] #3 Every task of the batch has a brief entry (test).
- [x] #4 `rebase` on one id of the batch keeps the other tasks in the pull request (test).
- [x] #5 A call with one file gives the same branch name and title as today (test).
- [x] #6 `docs/operations/cli-hierarchy.md` describes the batch form.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-26 why more pull requests are opened than the work needs. The tasks AISDLC-1789 to 1797, 1799 and 1800 were filed by hand in one pull request because the command could not do it.
- **Related.** AISDLC-1579, AISDLC-1799.
- **Control.** Every task passes the same checks as today.

## Final Summary

## Summary

cli-file now files several task drafts in one commit, branch and pull request. No code change was needed this round: the gate chain named in the feedback passes on the existing commit 8854f9aba.

## Changes

- docs/operations/cli-hierarchy.md
- pipeline-cli/src/cli/file.test.ts
- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/hierarchy/auto-brief.ts
- pipeline-cli/src/hierarchy/filing-branches.ts
- pipeline-cli/src/hierarchy/filing-enqueue.ts

## Design decisions

The reported failure (open-question-record-baseline.json grew by RFC-0012 and RFC-0036 entries) no longer reproduces. This branch does not change that file, and its copy matches origin/main (fe150d7c9). The likely cause, not reproduced, is that the check ran while the branch was on an older base than origin/main, which had already shrunk the baseline (339ff78d9). I made no new commit, rebase or push. The remote branch still holds the pre-rebase commit 83bd0a6ec while local HEAD is 8854f9aba, so the orchestrator's push needs --force-with-lease. The backlog task file has an uncommitted status change (To Do to In Progress) that I did not make and left as it was. The gate-test step was re-run with --affected-from fe150d7c9, the current base, not the 76f845d5 in the feedback.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (5723 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers; review-full)

## Follow-up

(none)
