---
id: AISDLC-1722
title: 'fix(pipeline-cli): duplicate gate run alarm ignores runs whose jobs were all skipped'
status: To Do
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - kpi
priority: medium
dependencies: []
references:
  - pipeline-cli/src/kpi/pr-alarms.ts
  - pipeline-cli/src/kpi/pr-alarms.test.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the `duplicate-gate-run` alarm exists to show gate work done twice. A run in which every job was skipped did no gate work. 2. Deleted: a false alarm, and the decision each one opens. 3. Simplified: no new setting and no list of workflow names. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** Since the Actions policy of DEC-0639, `untrusted-pr-gate.yml` starts on every pull request event and skips all its jobs on a same-repository pull request. A push followed by the ready flip therefore makes two runs on one head. `judgeDuplicate` leaves out only a finished run whose single non-skipped job is `Detect Changes`, so a run with no non-skipped job is counted. Observed: DEC-0641 (PR #3973) and DEC-0643 (PR #3977, runs 51650050438 and 51650057969, both skipped).

**Change.** In `judgeDuplicate`, do not count a finished run whose job list was read, is not empty, and holds only skipped jobs. A run whose jobs could not be read, or whose job list is empty, is still counted. A run that is still going is handled as today. Update the comment at the top of the file.

## Acceptance Criteria

- [ ] #1 Two finished runs of one workflow on one head, with every job skipped in both, raise no alarm.
- [ ] #2 Two runs that each ran a gate job still raise the alarm.
- [ ] #3 A run whose jobs are unreadable, or whose job list is empty, is still counted.
- [ ] #4 One all-skipped run plus one run that did gate work raises no alarm; one all-skipped run plus two that did gate work does.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** DEC-0639 (the Actions policy), DEC-0563 (draft runs are not counted), DEC-0641 and DEC-0643 (the false alarms), AISDLC-1594, AISDLC-1668 and AISDLC-1677 (earlier work on this alarm).
