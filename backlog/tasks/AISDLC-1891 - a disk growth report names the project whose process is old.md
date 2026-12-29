---
id: AISDLC-1891
title: 'fix(hierarchy): a watchdog report on an old plugin process names its project and skips short runs'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - hierarchy
  - watchdog
priority: low
dependencies: []
references:
  - pipeline-cli/src/hierarchy/disk-report.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
---

## Description

**Problem.** The disk growth row reports every process on this machine that runs an older plugin version. The report goes to the planner of whichever board measured it, and the message is cut off before the name of the project. The visible advice is then `cli-hierarchy restart --all`, which reads as an order to restart the sessions of the project that received it.

**Evidence.** On 2026-12-29 at about 06:20Z the planner of this repository got five such items. Four of the five processes had exited when it looked a few minutes later. The fifth was the webhook receiver of another project (arcana-website), which was running. Following the visible advice here would have restarted the sessions of five running tasks and changed nothing about that receiver.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a process that keeps old code for days is worth a report, because old code causes faults that look like new ones. That holds only for a process that stays. 2. Deleted: items for processes that end by themselves. 3. Simplified: one line per project and not one per process. 4. Accelerated: nothing. 5. Automated last: nothing; no session or receiver is restarted by this task.

- A process is reported only when it was started before the newer version was installed, and at least 10 minutes ago. A command that runs for seconds is never reported.
- The items of one project are one line, which starts with the project folder and then gives the count, the versions and the command.
- A process of another project is reported on that project's board when it has one. Otherwise the line says that the process belongs to another project.

## Acceptance Criteria

- [ ] #1 A process started 30 seconds ago on an older version gives no item (test).
- [ ] #2 A process that has run for a day on an older version gives an item (test).
- [ ] #3 Three old processes of one project give one item, and the project folder is in the first 80 characters (test).
- [ ] #4 A process of another project does not appear as an item of this board without the words that say so (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- Found by the planner while acting on watchdog report 1798525027256-rnu6q9.
- Related: AISDLC-1646 added the disk growth report.
- Knowledge store: no entry found for this subject.
