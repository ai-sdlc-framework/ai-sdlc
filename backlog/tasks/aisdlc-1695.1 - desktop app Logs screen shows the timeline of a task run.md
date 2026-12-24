---
id: AISDLC-1695.1
title: 'feat(desktop-app): a Logs screen shows the timeline of a task run'
status: To Do
assignee: []
created_date: '2026-12-23'
labels:
  - observability
  - desktop-app
dependencies:
  - AISDLC-1695
priority: low
blocked:
  reason: >-
    Waits on the operator to approve the mockup in this file (DEC-0579). Nothing
    is built before that.
references:
  - pipeline-cli/src/telemetry/timeline.ts
  - desktop-app/src/menu.ts
  - docs/operations/why-a-run-failed.md
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: dep-resolved
    detail: Dependency AISDLC-1695 has been completed
    resolution: flagged
---

## Description

`cli-logs` (AISDLC-1695) shows a task run as one timeline in a terminal. The desktop app has no view of it, so a person using only the app cannot see why a run failed. DEC-0579 deferred the screen to this task.

**Scope.** A "Logs" entry in the project menu, after "Worktrees". It reads through the same timeline reader as `cli-logs`, read-only, served by the control service. No new store, no index, no live tail in the first version.

**Mockup (for the operator to approve).**

```
+------------+------------------------------------------------------------------+
| Decisions  |  Logs                                                            |
| Plans      |  [ Task v ] [ AISDLC-1234        ]  Since [ 24h v ]              |
| Tasks      |  Level [ warn and above v ]                          [ Refresh ] |
| Knowledge  |------------------------------------------------------------------|
| Memories   |  Time      Level  Source            Message                      |
| Sessions   |  10:02:11  warn   timings           gate typecheck, exit 1       |
| Worktrees  |  10:04:40  error  log/pipeline-cli  command crashed (name: ...)  |
| > Logs     |  10:04:41  warn   gh-calls          gh exit 1, HTTP 404: pr view |
| Settings   |                                                                  |
|            |------------------------------------------------------------------|
|            |  3 shown. 2 left out: they name no project. 1 source has no file |
+------------+------------------------------------------------------------------+
```

- The first control chooses Task, Trace or Component; the text field takes the id, or becomes a component list.
- Selecting a row opens its full message below the list.
- With Component "desktop", the footer adds: "Desktop log lines carry no task or trace id."
- Empty state: "Enter a task id to see its run."
- A task in the Tasks view with a failed run gets an "Open logs" link that fills the field.

## Acceptance Criteria

- [ ] #1 The operator has approved the mockup, and the approval is recorded in a decision record.
- [ ] #2 The Logs screen shows the same records, in the same order, as `cli-logs` for the same task, trace or component.
- [ ] #3 The level and time filters work, and the footer shows the counts of records left out and skipped.
- [ ] #4 The screen changes no file, and a token-shaped value in a source file is shown redacted.
