---
id: AISDLC-1711
title: 'The watchdog sends the planner one message per report, and a queued message is dropped when its gap closes'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
  - pipeline-cli/src/hierarchy/message-request.ts
  - pipeline-cli/src/hierarchy/tick-failures.ts
  - docs/operations/cli-hierarchy.md
priority: high
dispatchable: true
---

## Description

**Gap.** On 2026-12-24 the watchdog first reported on two adopter boards with a long history. One had 107 open gaps, the other 625. It queued one message per gap for the planner: 481 request files were waiting on the second board. Each delivered message is a separate prompt for the planner model.

**Cause.**
- `deliverReports()` in `watchdog-notify.ts` calls `send` once per open pushed gap, with no batch and no cap. The repeat after 60 minutes is also per gap.
- `settleMessageRequests()` drops a request only when it has a `.delivered` or `.retried` marker. A request whose gap has closed is still delivered.
- Nothing calls `closeStaleTickFiles()` except the manual command `close-tick-files`. The two boards held 45 and 321 unanswered `TICK-*` files although their ticks succeed.
- Two boards also hold many files for one task (41 and 122), and old `CANARY-*` files. No command closes those.

**Effect.** After an update, a planner spends its turns and context on reports that are weeks old, and a current gap is hidden among them.

## Context

`cli-context query "parent upkeep untracked files refusal"` and a query on the CLI record returned no knowledge entries on this area. Prior work: AISDLC-1525 (delivery with a receipt), AISDLC-1551 (old escalation files as gaps) and AISDLC-1577 (`close-tick-files`).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: the planner must learn of every open gap, with a receipt. It stands. One message per gap is not required.
2. Deleted: the per-gap message, and queued messages whose gaps are closed.
3. Simplified: one message per report, with counts per row, the oldest items and the command that lists the rest.
4. Accelerated: one planner turn per report.
5. Automated: the tick closes stale TICK files when it succeeds.

## Acceptance Criteria

- [ ] AC-1: a report with 600 open pushed gaps queues one message. It gives the count per row, names at most a fixed number of items, and names the command that lists all of them.
- [ ] AC-2: one receipt confirms every gap that the message covered. A new gap is reported in the next run, and the 60-minute repeat is also one message.
- [ ] AC-3: an undelivered watchdog message is dropped or replaced when all its gaps have closed, or when a newer report covers them. Messages from other senders are never dropped.
- [ ] AC-4: a successful tick closes unanswered `TICK-*` files from before it, without the manual command.
- [ ] AC-5: one documented command marks old `CANARY-*` files and duplicate files of one task answered, with a reason. It deletes nothing, keeps the newest file of a real task open, and has a dry run.
- [ ] AC-6: tests cover each criterion; the test for AC-1 fails on the current code.
