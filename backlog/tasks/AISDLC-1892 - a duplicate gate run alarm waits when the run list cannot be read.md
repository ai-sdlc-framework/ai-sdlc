---
id: AISDLC-1892
title: 'fix(kpi): a duplicate gate run alarm waits when the run list cannot be read'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - kpi
priority: low
dependencies: []
references:
  - pipeline-cli/src/kpi/pr-alarms.ts
  - pipeline-cli/src/kpi/pr-alarms.test.ts
  - docs/operations/kpi.md
---

## Description

**Problem.** `judgeDuplicate` raises the alarm at once when `gh run list` fails. It then skips both checks that tell a real repeat from a harmless one: runs whose jobs were all skipped (AISDLC-1722), and the push and ready pair (AISDLC-1677). One failed read becomes a design decision that a planner must look up by hand.

**Evidence.** Two false alarms on 2026-12-29, both with the text "Event and action not read": DEC-0728 (PR #4349, runs 52420202427 and 52420212185) and DEC-0753 (PR #4368, runs 52460613005 and 52460625633). In all four runs every job was skipped, so no gate work ran twice.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a real repeat must still be reported when GitHub cannot be read, but not within the same minute; the runs do not change while we wait. 2. Deleted: the alarm on the first failed read. 3. Simplified: a failed read uses the existing `wait` verdict. 4. Accelerated: nothing. 5. Automated last: nothing.

- When `gh run list` fails, return `wait`, so the next tick reads again. Keep the time of the first failed read for that key in the alarm state.
- When the reads for one key have failed for 60 minutes, raise the alarm as today, with the same text. The alarm is delayed, never lost.
- A successful read removes the stored time.
- Describe the wait in the `duplicate-gate-run` row of `docs/operations/kpi.md`.

## Acceptance Criteria

- [ ] #1 One failed `gh run list` raises no alarm, and the next tick reads the runs again (test).
- [ ] #2 A failed read followed by a good read of two runs with only skipped jobs raises nothing (test).
- [ ] #3 A failed read followed by a good read of two runs that did real work raises the alarm (test).
- [ ] #4 Reads that fail for 60 minutes raise the alarm with the "not read" text (test).
- [ ] #5 `docs/operations/kpi.md` describes the wait.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- Found by the planner while answering DEC-0753.
- Earlier work: AISDLC-1594 added the alarm, AISDLC-1677 and AISDLC-1722 added the two exemptions (DEC-0639).
- Knowledge store: no entry found for this subject.
