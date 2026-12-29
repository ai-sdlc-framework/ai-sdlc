---
id: AISDLC-1840
title: 'feat(pipeline-cli): a late pull request alarm can be answered without an evidence ledger'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - decisions
  - pipeline-cli
priority: low
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/evidence-ledger.ts
  - pipeline-cli/src/decisions/projection.ts
  - pipeline-cli/src/kpi/pr-alarms.ts
---

## Description

**Problem.** An automatic alarm about a late pull request is stored as a decision record with the scope `kpi-alarm:late-pr`. `cli-decisions answer` (`pipeline-cli/src/cli/decisions.ts`) refuses an answer without a passing evidence ledger. The ledger exists for design choices. An alarm asks for no design choice, so writing one costs a research run for a record that closes when the pull request merges.

**Evidence.** On 2026-12-27 the records DEC-0706 to DEC-0709 were routed to the planner, and answering them was refused for a missing ledger.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: check first whether these alarms still need an answer at all, given two merged changes to alarms (#4296, #4318); if every alarm now closes by itself, report that and stop. 2. Deleted: the ledger requirement for this one scope. 3. Simplified: one exact scope match in the place that already decides whether a ledger is needed. 4. Accelerated: no research run for an alarm. 5. Automated: nothing new.

- The exemption covers exactly the scope `kpi-alarm:late-pr` and only records that the framework opened.
- The answer still needs `--by` and `--rationale`, and it is still stored in the event log.

## Acceptance Criteria

- [ ] #1 A test shows that a framework-opened record with the scope `kpi-alarm:late-pr` can be answered without a ledger.
- [ ] #2 A test shows that every other scope, including one that only starts with `kpi-alarm:late-pr`, is still refused without a ledger.
- [ ] #3 A test shows that a record with that scope which a session opened by hand is still refused without a ledger.
- [ ] #4 A test shows that `--by` and `--rationale` are still required.
- [ ] #5 The page that documents the evidence rule names this exemption.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Asked by the planner on 2026-12-27.
- **Authority.** The operator approved this in chat on 2026-12-28.
- **Control.** This loosens one control, the ledger requirement, for one scope only. Reviewers should check that the match is exact.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
