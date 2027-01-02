---
id: AISDLC-1994
title: 'fix(pipeline-cli): cli-file writes the brief to the board of the main checkout'
status: In Progress
assignee: []
created_date: '2026-12-31'
labels:
  - pipeline-cli
  - dispatch
priority: medium
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/hierarchy/auto-brief.ts
  - pipeline-cli/src/decisions/catalog-root.ts
dispatchable: true
---

## Description

**Problem.** `cli-file task --pr` takes the current directory as the repository and writes the automatic brief to `.ai-sdlc/dispatch/briefs/` under it. Run inside a linked worktree, it writes the brief to the worktree, which the dispatch loop never reads. When the filing PR lands, `autoEnqueueFiled` finds no brief and returns without a word, so the task is on no brief and not on the board.

**Evidence.** On 2026-12-31 AISDLC-1993 was filed with `--fixes-pr 4582` from `.worktrees/operator-prompt-evidence`. The brief was found in that worktree only. Filing PR #4583 merged at 19:46Z; the task was not queued until the planner wrote a second brief at 19:57Z. In between, re-entry of #4582 failed twice and was routed to the planner. The link between the missing queue entry and the failed re-entry was not proven.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a filed task must reach the board whichever checkout the command runs in. 2. Deleted: the assumption that the current directory holds the board. 3. Simplified: reuse `resolveCatalogRoot`, which already maps a linked worktree to the main checkout. 4. Accelerated: no second brief by hand. 5. Automated last: no new automation.

- `cli-file task` passes the board directory of the main checkout to `writeAutoBrief` and `writeBatchBrief`. The task source and the filing worktree are resolved as today.
- The command prints the path of the brief it wrote, or that it wrote none and why.

## Acceptance Criteria

- [ ] #1 Run from a linked worktree, `cli-file task --pr` writes the brief under the main checkout and none under the worktree (test).
- [ ] #2 The same holds for a batch filing and for `--fixes-pr`, whose entry keeps `fixesPr` and `prHeadRef` (tests).
- [ ] #3 Run from the main checkout, the brief path does not change (test).
- [ ] #4 The output names the brief path, or says that no brief was written and why (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner while handling the route of #4582. DEC-0692: a class (a) fix is filed at once after a duplicate check; no open task covers it. AISDLC-930 added the automatic brief and AISDLC-1242 the enqueue after landing.
