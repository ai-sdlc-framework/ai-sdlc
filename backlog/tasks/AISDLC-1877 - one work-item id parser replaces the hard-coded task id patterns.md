---
id: AISDLC-1877
title: 'refactor(pipeline-cli): one work-item id parser replaces the hard-coded task id patterns'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - dispatch
  - tracker
  - rfc-0065
priority: medium
dependencies: []
assumes: [RFC-0065]
references:
  - spec/rfcs/RFC-0065-native-tracker-issue-execution.md
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/dispatch/unland.ts
  - pipeline-cli/src/dispatch/board-recovery.ts
  - pipeline-cli/src/hierarchy/pr-state.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/usage/attribution.ts
  - pipeline-cli/src/usage/codex-attribution.ts
  - pipeline-cli/src/incremental-review/review-rounds.ts
  - pipeline-cli/src/labels/extract.ts
  - pipeline-cli/src/next-step/args.ts
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
---

## Description

**Problem.** Task id patterns are written in many places. A Jira or Linear key reads as a backlog task and `gh-issue-12` is rejected by the board.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a bare `PROJ-123` must keep meaning a backlog task, so a prefix form is needed. 2. Deleted: a configured prefix map. 3. Simplified: one exported parser. 4. Accelerated: a check finds new patterns. 5. Automated last: no behaviour change for backlog ids.

- New module under `pipeline-cli/src/dispatch/`: parse `source:key` (`gh:123`, `jira:PROJ-123`, `linear:ENG-12`) to the board id `SOURCE-KEY` and back; the lower-cased board id is used in branch and worktree names.
- `GH`, `JIRA`, `LINEAR` are reserved: a backlog prefix equal to one is refused. A Jira key the form cannot carry (underscore) is refused, not altered.
- Replace the hard-coded patterns with the parser.
- A check, run by `pnpm test`, fails on a task-id pattern outside the parser; existing exceptions are listed in a shrink-only file.

## Acceptance Criteria

- [ ] #1 Round-trip tests for all four sources and refusal tests for the reserved prefix and the underscore key.
- [ ] #2 Existing tests for backlog ids pass unchanged.
- [ ] #3 The check fails on a fixture file with a new pattern (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0065, OQ-1 to OQ-9 resolved by the operator on 2026-12-13 (DEC-0495 to DEC-0503); approved on 2026-12-28. Engineering, Operator and Security signed; Product review is pending (Alexander Kline) and the id form, adapter placement, write-back and issue form are provisional until then.
- **State on main (2026-12-28).** No tracker work-item code exists; `gh:<n>` is the only issue path, outside the board.
