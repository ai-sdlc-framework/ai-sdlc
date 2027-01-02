---
id: AISDLC-1954
title: 'chore(pipeline-cli): stop recording notices the product never sends'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0071
  - phase-5b
  - notices
priority: medium
dependencies: []
references:
  - spec/rfcs/RFC-0071-local-first-observability.md
  - pipeline-cli/src/capture/capture-lifecycle.ts
  - pipeline-cli/src/cli/capture-lifecycle.ts
  - pipeline-cli/src/decisions/decisions-config.ts
  - pipeline-cli/src/decisions/index.ts
  - spec/rfcs/RFC-0024-emergent-issue-capture-and-triage.md
assumes:
  - RFC-0071
drift_log:
  - date: '2027-01-02'
    type: ref-deleted
    detail: >-
      Referenced file no longer exists:
      pipeline-cli/src/decisions/notification.ts
    resolution: flagged
drift_checked: '2027-01-02'
---

## Description

**Problem.** RFC-0071 phase 5b is not built. The stale ladder still records a day-3 terminal-UI notice although that UI is deleted, writes Slack and email pending files that nothing sends without saying so, and `sendDecisionNotifications` has no caller.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: history must not say a person was told when nothing was sent. 2. Deleted: the day-3 history entry and `sendDecisionNotifications` with its config block. 3. Simplified: one deprecation line. 4. Accelerated: removal only. 5. Automated last.

- Drop the day-3 history entry.
- When a pending file is written, print one line: the product sends nothing, and the file is removed in a later release unless a user asks to keep it.
- Delete `decisions/notification.ts`, its test, its export and the `notification` config block.
- Amend RFC-0024 OQ-6 and OQ-9 with a dated note that points to DEC-0577.

## Acceptance Criteria

- [ ] #1 A lifecycle tick on a 3-day-old capture adds no history entry.
- [ ] #2 A tick that writes a pending file prints the deprecation line.
- [ ] #3 Nothing imports `decisions/notification` and `pnpm dark-code:check` passes.
- [ ] #4 A decisions config that still has a `notification` block loads without error.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0071 phase 5b and OQ-4 (DEC-0577).
- **Later, not this task.** Deleting both writers, the rate-ceiling notice and their config keys waits for one release with no objection.
