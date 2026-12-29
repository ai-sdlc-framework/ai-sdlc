---
id: AISDLC-1893
title: 'fix(decisions): the decisions sync ceiling escalation closes itself when the sync resumes'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - decisions
priority: low
dependencies: []
references:
  - pipeline-cli/src/decisions/remote-persist.ts
  - pipeline-cli/src/hierarchy/escalation-file.ts
---

## Description

**Problem.** When the daily ceiling of decision sync pull requests is reached, the sync writes an escalation file. The ceiling resets the next day and the sync goes on, but nothing marks the file answered. The watchdog then reports it to the planner every hour until somebody writes the marker by hand.

**Evidence.** `decisions-sync-1798490055997.json` was written at 2026-12-28 20:34Z. Sync pull requests #4380, #4384 and #4388 merged after the reset, and watchdog report 1798526251003-p44yc1 still listed the file as an open gap, 36195 seconds old.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the file is needed on the day the ceiling is hit, because events then wait on a branch; after the next sync pull request it says nothing true. 2. Deleted: the hand-written marker. 3. Simplified: the code that writes the file also closes it. 4. Accelerated: nothing. 5. Automated last: the close, by the same sync run.

- When a sync run opens a pull request, it writes the `.answered` marker for each unanswered ceiling escalation of the sync, with the pull request number as the reason.
- Other escalations with the task id `decisions-sync` stay open. No file is deleted, and the ceiling does not change.

## Acceptance Criteria

- [ ] #1 A sync run that opens a pull request marks an earlier ceiling escalation answered, with the pull request number (test).
- [ ] #2 A sync run that is still stopped by the ceiling leaves the escalation open (test).
- [ ] #3 A `decisions-sync` escalation with another cause stays open (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- Found by the planner while acting on watchdog report 1798526251003-p44yc1.
- Earlier work: AISDLC-1344 added the ceiling.
- Knowledge store: no entry found for this subject.
