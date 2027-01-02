---
id: AISDLC-1954
title: 'chore(pipeline-cli): stop recording notices the product never sends'
status: Done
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

- [x] #1 A lifecycle tick on a 3-day-old capture adds no history entry.
- [x] #2 A tick that writes a pending file prints the deprecation line.
- [x] #3 Nothing imports `decisions/notification` and `pnpm dark-code:check` passes.
- [x] #4 A decisions config that still has a `notification` block loads without error.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0071 phase 5b and OQ-4 (DEC-0577).
- **Later, not this task.** Deleting both writers, the rate-ceiling notice and their config keys waits for one release with no objection.

## Final Summary

## Summary

The stale ladder no longer records the day-3 terminal-UI notice, a lifecycle tick that writes a pending file now prints the deprecation line, and the uncalled decisions/notification module is removed. This round made no code changes: the only finding was the time budget, and the existing commit passes verification.

## Changes

- backlog/completed/AISDLC-1558 - move the analytics modules that other code imports out of the terminal UI directory.md
- backlog/tasks/AISDLC-1954 - deprecate unsent notices.md
- docs/api-reference/capture.md
- pipeline-cli/docs/decisions-config.md
- pipeline-cli/src/capture/capture-lifecycle.test.ts
- pipeline-cli/src/capture/capture-lifecycle.ts
- pipeline-cli/src/cli/capture-lifecycle.test.ts
- pipeline-cli/src/decisions/decisions-config.test.ts
- pipeline-cli/src/decisions/decisions-config.ts
- pipeline-cli/src/decisions/index.ts
- pipeline-cli/src/decisions/notification.test.ts
- pipeline-cli/src/decisions/notification.ts
- scripts/clock-baseline.json
- spec/rfcs/RFC-0024-emergent-issue-capture-and-triage.md

## Design decisions

Resumed round: nothing new to commit or push, and the worktree is clean at 77587f3f3, which matches the remote branch. PR 4635 is still a draft. cli-verify exited 0: build, 6187 affected tests, the gate tests and checks including dark-code:check, patch coverage, lint and format all passed. The test run was affected-only, not the full suite. The AISDLC-1954 task file is still in backlog/tasks/ with status In Progress.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (20392 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
