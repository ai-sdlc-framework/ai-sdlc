---
id: AISDLC-1721
title: 'chore(docs): check whether research works as ordinary tasks'
status: To Do
assignee: []
created_date: '2026-12-24'
labels:
  - docs
  - rfc-0026
priority: low
dependencies: []
dispatchable: false
blocked:
  reason: 'Waits for five completed research tasks, or 2027-03-24, whichever comes first (DEC-0642). The planner runs the review; nothing starts it automatically.'
  until: '2027-03-24'
references:
  - spec/rfcs/RFC-0026-exploration-workstream-pattern.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0642 retired RFC-0026, a separate task type for research, on the condition that ordinary tasks work for research. The operator asked for evidence on whether to revisit that. 2. Deleted: no new command, field or report. 3. Simplified: one label and one review. 4. Accelerated: nothing. 5. Automated: none; a reminder can be considered if the review is missed.

**Practice from 2026-12-24.** A task whose main result is an answer to a question, not a change to the product, gets the `research` label when it is filed.

**Review.** Do it after five completed tasks with the label, or on 2027-03-24, whichever comes first. For each labelled task, record:

1. How many times the readiness check sent it back before it was admitted. Count the rounds in the readiness log; its final verdict is `admit` for every task, so the verdict alone shows nothing.
2. Whether its question was answered, and where: a decision record, a report or a later task.

If fewer than five tasks carry the label on that date, review those there are and say that the sample is small.

**Outcome.** Reopen the question of RFC-0026 with a new decision if research tasks close without an answer that later work supplies, or are repeatedly sent back. Otherwise record that the retirement stands.

**Starting point.** These investigations were completed as ordinary tasks: AISDLC-33, AISDLC-97, AISDLC-129, AISDLC-1033, AISDLC-1050 and AISDLC-1051. AISDLC-1033 closed before its live measurements were done; a later run supplied them.

## Acceptance Criteria

- [ ] #1 A table lists every task with the `research` label, its number of readiness rounds, and where its question was answered or that it was not.
- [ ] #2 A decision record states whether the retirement of RFC-0026 stands or is reopened, and cites the table.

## Context

- **Knowledge store.** `cli-context query "research tasks readiness check exploration"` returned no entries on 2026-12-24.
- **Records.** DEC-0642 (retire RFC-0026 and monitor), DEC-0583 to DEC-0594 (its open questions, moot since then).
