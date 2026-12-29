---
id: AISDLC-1880
title: 'feat(dispatch): per-source tracker configuration and a trust gate that fails closed'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - dispatch
  - tracker
  - rfc-0065
  - security
priority: high
dependencies:
  - AISDLC-1879
assumes: [RFC-0065]
references:
  - spec/rfcs/RFC-0065-native-tracker-issue-execution.md
  - pipeline-cli/src/dispatch/enqueue.ts
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/hierarchy/scheduler-hook.ts
  - .ai-sdlc/trusted-reviewers.yaml
  - spec/schemas
---

## Description

**Problem.** No source except GitHub has a trust signal, and there is no place to say which tracker accounts may write work that agents execute.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: issue text becomes the specification, so a gate cannot be deleted. 2. Deleted: label-based approval for other trackers. 3. Simplified: one file on `main`, per source. 4. Accelerated: the same read that makes the snapshot feeds the gate. 5. Automated last: empty means refuse.

- One configuration file read from `main` only (schema, loader): per source the permitted accounts, the name of the token environment variable, and `agentMerge` (default never).
- A source with no list refuses every issue; a tracker that cannot report the creator is refused. GitHub keeps its present rule as the default.
- Editors of the description are checked against the list where the tracker reports them.
- The gate runs at enqueue and again at claim. The token value is never stored or logged.

## Acceptance Criteria

- [ ] #1 Missing file, empty list, unknown creator and unlisted editor are each refused (test).
- [ ] #2 A configuration changed on a task branch has no effect (test).
- [ ] #3 An account removed from the list between enqueue and claim is refused at claim (test).
- [ ] #4 The PR body records a run of the gate against real GitHub issues, allowed and refused.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0065, OQ-1 to OQ-9 resolved by the operator on 2026-12-13 (DEC-0495 to DEC-0503); approved on 2026-12-28. Engineering, Operator and Security signed; Product review is pending (Alexander Kline) and the id form, adapter placement, write-back and issue form are provisional until then.
- **State on main (2026-12-28).** No tracker work-item code exists; `gh:<n>` is the only issue path, outside the board.
- **Security.** DEC-0499 and DEC-0503 are signed by the Security owner.
