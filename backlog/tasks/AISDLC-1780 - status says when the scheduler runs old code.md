---
id: AISDLC-1780
title: 'fix(pipeline-cli): status says when the scheduler runs old code'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reconcile-scheduler.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** `cli-hierarchy status` prints `scheduler: up (pid N)` for any living process. The scheduler loads its code once, so after an update it keeps running the old version and status still looks healthy. AISDLC-1272 covers only `restart --all`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: up means running the current code, or the word misleads. 2. Deleted: nothing. 3. Simplified: the existing state file gets the build it started from. 4. Accelerated: one line replaces a search for the cause. 5. Automated: status compares on every call.

- **Record.** The scheduler writes the CLI path and an identifier of its build at start.
- **Report.** `status` says that the scheduler runs old code, and names the restart command, when the current build differs. A state file without the fields is reported as unknown.
- **Webhook receiver.** Check whether it has the same gap. When it does, cover it with the same code.

## Acceptance Criteria

- [ ] #1 `status` reports a scheduler of an older build and names the restart command (test).
- [ ] #2 A scheduler of the current build is reported as up (test).
- [ ] #3 A state file without the new fields is reported as unknown and nothing crashes (test).
- [ ] #4 The PR body states the finding on the webhook receiver.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-1272, AISDLC-1768 (desktop app and control service).
