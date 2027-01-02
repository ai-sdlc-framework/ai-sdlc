---
id: AISDLC-1932
title: 'refactor(hierarchy): the stall-notice command is deleted because the watchdog covers it'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - rfc-0064
priority: low
dependencies:
  - AISDLC-1931
assumes: [RFC-0064]
references:
  - spec/rfcs/RFC-0064-workflow-gap-watchdog.md
  - pipeline-cli/src/hierarchy/desktop-notice.ts
  - pipeline-cli/src/hierarchy/handoff-table.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/cli/dispatch.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** Phase 6 of RFC-0064 deletes the detectors that the hand-off table makes redundant. That was not done. `cli-hierarchy stall-notice` still ships with setup instructions for a job of its own, although no installed job runs it and the watchdog checks the same queue.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: queued work that does not move must still be reported; the watchdog row does that. 2. Deleted: the `stall-notice` command, its state file and its setup text. 3. Simplified: one detector for a stalled queue. 4. Accelerated: nothing. 5. Automated last: nothing new.

- First show with a test that a queue which has not moved produces a watchdog gap. If a case is not covered by the table, stop and name it in the PR body instead of deleting.
- Remove the command and its options. Keep `desktopNotice`, which `cli/dispatch.ts` uses; move it if its file goes.
- List the other detectors named in the RFC in the PR body, each with the row that covers it or the reason it stays. Delete no other one here.

**Not in this task.** The daily restart (`scheduled-restart`). RFC-0064 OQ-2 says that a decision record removes it.

## Acceptance Criteria

- [ ] #1 A queue that has not moved past its limit gives a watchdog gap (test).
- [ ] #2 `cli-hierarchy stall-notice` is an unknown command, and no current document outside history names it.
- [ ] #3 The other callers of the desktop notice still send it (existing tests).
- [ ] #4 `pnpm dark-code:check` passes without a new baseline entry.
- [ ] #5 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0064, implementation plan item 6, signed off 2026-12-06. Found by the audit of 2026-12-29.
