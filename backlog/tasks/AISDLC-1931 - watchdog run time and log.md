---
id: AISDLC-1931
title: 'fix(hierarchy): a watchdog run finishes within five seconds and its log stays bounded'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - rfc-0064
priority: high
dependencies: []
assumes: [RFC-0064]
references:
  - spec/rfcs/RFC-0064-workflow-gap-watchdog.md
  - pipeline-cli/src/hierarchy/watchdog.ts
  - pipeline-cli/src/hierarchy/watchdog-channel.ts
  - pipeline-cli/src/hierarchy/watchdog-job.ts
  - docs/operations/gap-watchdog-runbook.md
---

## Description

**Problem.** RFC-0064 OQ-1 assumes that a run every 30 seconds is cheap enough to leave on, and calls that false when runs take over 5 seconds. On 2026-12-29, 1736 of the last 2000 runs in `watchdog.jsonl` took longer than that: the median was 8.3 seconds and the longest 16.2. The host was over its load limit at the time. The log had grown to 96 MB, and no code trims it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: gaps must be seen within the 90-second limit of OQ-4, so the 30-second interval stays. 2. Deleted: repeated work inside a run, such as a file or process list read twice or a full read of a growing log. 3. Simplified: read what did not change from the last run once. 4. Accelerated: measure each row first, then fix the slowest. 5. Automated last: the runtime is itself reported.

- Record the time per row in the run record, and put a before and after table in the PR body.
- Remove the largest costs found. Do not raise the interval, skip a row or loosen a limit to reach the target.
- Trim `watchdog.jsonl` to a fixed age or size, named as one constant, without losing the records that repairs and re-raised escalations read.
- Report a run over 5 seconds in `cli-hierarchy status` when most of the recent runs are over it.

## Acceptance Criteria

- [ ] #1 A run over a fixture board of the size of this repository reads each growing log at most once and only its tail (test).
- [ ] #2 The PR body shows the time per row before and after, with a median under 5 seconds on the operator machine, or names the measured cost that remains.
- [ ] #3 The log is trimmed at its limit, and a repair or escalation inside its retry window is still found afterwards (test).
- [ ] #4 `status` names slow runs when most recent runs are over 5 seconds, and says nothing otherwise (test).
- [ ] #5 The rows, limits and interval are unchanged (existing tests).
- [ ] #6 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0064, resolution of OQ-1, signed off 2026-12-06. Found by the audit of 2026-12-29; the figures come from the run log of this repository.
- **Related.** AISDLC-1891 changes the old-process row and does not touch the run time.
