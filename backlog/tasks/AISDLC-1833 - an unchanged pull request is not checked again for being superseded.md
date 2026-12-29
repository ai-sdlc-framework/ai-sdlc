---
id: AISDLC-1833
title: 'fix(hierarchy): the reconciler does not check an unchanged pull request again for being superseded'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - hierarchy
  - pipeline-cli
priority: low
dependencies:
  - AISDLC-1832
  - AISDLC-1821
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reconcile.test.ts
  - pipeline-cli/src/hierarchy/superseded.ts
  - pipeline-cli/src/hierarchy/superseded.test.ts
  - pipeline-cli/src/cli/dispatch.ts
---

## Description

**Problem.** For every open pull request routed to the planner, each reconcile pass starts a new `cli-dispatch close-superseded` process. That process reads the pull request, and often a list of merged ones, from GitHub. The answer is the same as in the pass before while neither the pull request nor main has moved.

**Evidence.** On 2026-12-28, in a project with many open pull requests, 11 different ones were checked this way within about 24 seconds. The machine was at load 54 on 12 cores.

**Cause.** `reconcile` calls `closeSuperseded` whenever the action is `route-to-planner`, and keeps no result. The read-only `checkOnMain` beside it already returns its earlier result when head and main are the same (AISDLC-1679).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a pull request can become superseded only when its head or main moves. 2. Deleted: the repeated process and its GitHub reads. 3. Simplified: the same head and main comparison as `checkOnMain`. 4. Accelerated: a pass over unchanged pull requests starts no process for them. 5. Automated: nothing new.

- Keep a "not superseded" answer in the landing record with the head and main commits it was made for, and skip the call while both are the same.
- Keep only an answer that was reached from complete reads. A failed read, a failed comment or a failed close is tried again in the next pass.
- When the main commit cannot be read, call as today.
- Do not change the rules for when a pull request may be closed (DEC-0266).

## Acceptance Criteria

- [ ] #1 A test shows that a second pass with the same head and main does not call `closeSuperseded`.
- [ ] #2 A test shows that a new head, and a new main commit, each cause one new call.
- [ ] #3 A test shows that a failed read, comment or close is not kept and is tried again.
- [ ] #4 A test shows that an unreadable main commit still causes the call.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner while it looked into a host load warning, 2026-12-28.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a check of open and completed tasks.
- **Dependency limits.** This removes repeated reads whose answer cannot have changed. It adds no throttle, delay or cap.
- **Related.** AISDLC-1011 added the close, AISDLC-1679 the stored on-main check. AISDLC-1832 changes the same file, so it goes first.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** The close rules and their audit record stay the same, so no control is weakened.
