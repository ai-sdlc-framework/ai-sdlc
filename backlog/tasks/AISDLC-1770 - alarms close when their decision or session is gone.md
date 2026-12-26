---
id: AISDLC-1770
title: 'fix(pipeline-cli): an escalation file and a rotation alarm close when their decision or session is gone'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/handoff-readers-escalations.test.ts
  - pipeline-cli/src/hierarchy/handoff-proof.ts
  - pipeline-cli/src/hierarchy/handoff-proof.test.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/watchdog.test.ts
---

## Description

**Problem.** Two alarms never close by themselves.

- **Escalation files.** `openEscalations` in `handoff-readers.ts` marks a file answered only when it names a task that is completed. A file that names a decision (for example `DEC-0686-1798233068799.json`) stays open after the decision is closed, and the watchdog sends it to the planner every hour.
- **Rotation decisions.** `handoff-proof.ts` opens a `session-rotation:` decision and nothing closes it when the session is gone. DEC-0489, DEC-0505 and DEC-0527 were withdrawn by hand.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: an alarm is useful only while someone can act on it. 2. Deleted: the manual withdrawal. 3. Simplified: the existing `.answered` marker and withdraw event are used; no new state. 4. Accelerated: the planner stops reading repeats. 5. Automated: the reader that finds the alarm closes it.

- **Escalation files.** When the id in the file is a decision that is closed in the catalog, write the `.answered` marker with that reason, as for a completed task. A file whose decision is open keeps showing.
- **Rotation decisions.** Withdraw an open `session-rotation:` decision when its session has left the roster or its task has a success verdict.

## Acceptance Criteria

- [ ] #1 A file that names a closed decision gets the marker with the reason and leaves the watchdog report (test).
- [ ] #2 A file that names an open or unknown decision stays in the report (test).
- [ ] #3 An open rotation decision is withdrawn when its session has left the roster, and is kept while the session is alive (tests).
- [ ] #4 Each alarm is closed once; a second tick writes nothing (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-1551, AISDLC-1697, AISDLC-1711, AISDLC-1448, DEC-0456, DEC-0457. Open PR 3996 edits the same reader for retried failures; keep its behaviour.
