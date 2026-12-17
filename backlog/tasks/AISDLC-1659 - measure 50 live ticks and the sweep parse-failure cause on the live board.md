---
id: AISDLC-1659
title: 'chore(hierarchy): measure 50 live ticks and the sweep parse-failure cause on the live board (DEC-0504)'
status: To Do
assignee: []
created_date: '2026-12-17'
labels:
  - hierarchy
  - measurement
priority: low
dependencies: []
references:
  - pipeline-cli/src/hierarchy/tick-log.ts
  - pipeline-cli/src/hierarchy/tick-failures.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1577 landed with AC1, AC2 and AC4 unmet because they need live-board data; DEC-0504 (answered `accept-split` by the planner, 2026-12-16) moves them here. Tick failures still need a named cause, so the requirement stands. 2. Deleted: nothing. 3. Simplified: read the tick log AISDLC-1577 added instead of adding new instrumentation. 4. Accelerated: nothing. 5. Automated: nothing new.

**Change.**

1. On the live board, collect at least 50 consecutive ticks from `<board>/tick-log.jsonl` while the board has 20 or more open PRs. If the board stays under 20, measure what exists and say so in the PR body.
2. Report the duration of each tick step (median, p90, max) and name any step that passes 30 s.
3. Name the cause of the 2026-12-12 `[step-0-sweep]` parse failures with a test that reproduces it, and fix it if the fix is local.
4. For a slow step: fix it in the PR, or link a `dependency-limit` escalation and leave the limit alone. No timeout, sleep, cap or tick-period change without an operator decision record.

## Acceptance Criteria

- [ ] #1 PR body has the per-step duration table over at least 50 ticks, with the open-PR count during the sample, naming any step over 30 s.
- [ ] #2 The slow step is fixed, or the PR links the `dependency-limit` escalation; no throttle, sleep, cap or tick-period change is added.
- [ ] #3 The `[step-0-sweep]` parse-failure cause is named in the PR body with a reproducing test.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "tick timing"` checked on 2026-12-17; no entries cited.
- **Records.** DEC-0504 (answer `accept-split`), AISDLC-1577 (AC1, AC2, AC4 moved here).
- **Operator, 2026-12-17:** approved this title.
