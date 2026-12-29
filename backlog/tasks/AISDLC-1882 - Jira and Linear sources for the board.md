---
id: AISDLC-1882
title: 'feat(pipeline-cli): Jira and Linear sources for the board'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - dispatch
  - tracker
  - rfc-0065
priority: medium
dependencies:
  - AISDLC-1880
  - AISDLC-1881
assumes: [RFC-0065]
references:
  - spec/rfcs/RFC-0065-native-tracker-issue-execution.md
  - reference/src/adapters/jira/index.ts
  - reference/src/adapters/linear/index.ts
  - reference/src/adapters/resolve-secret.ts
  - pipeline-cli/src/dor/types.ts
  - pipeline-cli/src/dor/composite.ts
---

## Description

**Problem.** Only GitHub can be read through the board contract.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator direction names all three. 2. Deleted: tracker links, feeds, ServiceNow and ADO. 3. Simplified: two wrappers, no contract change. 4. Accelerated: reuse the reference clients. 5. Automated last: live run by hand.

- Jira and Linear wrappers with creator, editors where reported, description and comment calls; where a reference client cannot report them, the wrapper calls the tracker API and the contract does not change.
- Parse the "Acceptance criteria" checklist from each tracker description format.
- Definition-of-Ready `IssueInput.source` gains `jira` and `linear`.
- Token from the environment variable named in the source configuration; missing is an error.

## Acceptance Criteria

- [ ] #1 Recorded-fixture tests for read, creator, criteria and comments for both trackers.
- [ ] #2 A missing token gives a clear refusal (test).
- [ ] #3 A live run against each tracker, with the gate allowing and refusing, is recorded in the PR body; where no token was supplied the PR says so and the run is escalated to the operator.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0065, OQ-1 to OQ-9 resolved by the operator on 2026-12-13 (DEC-0495 to DEC-0503); approved on 2026-12-28. Engineering, Operator and Security signed; Product review is pending (Alexander Kline) and the id form, adapter placement, write-back and issue form are provisional until then.
- **State on main (2026-12-28).** No tracker work-item code exists; `gh:<n>` is the only issue path, outside the board.
- **Operator need.** A Jira and a Linear token for the live run are credentials (class (c)).
