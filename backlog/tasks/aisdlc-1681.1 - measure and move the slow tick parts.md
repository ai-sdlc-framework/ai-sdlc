---
id: AISDLC-1681.1
title: 'fix(hierarchy): measure the timed tick parts on live lines and move the slow ones out of the tick'
status: To Do
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - hierarchy
priority: high
dependencies: []
parent_task_id: AISDLC-1681
references:
  - pipeline-cli/src/hierarchy/tick-log.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/cli/hierarchy.ts
---

## Description

AISDLC-1681 landed the per-part timing only (AC 1, 4, 5). This task does the rest (its AC 2 and 3) under DEC-0558 (`measure`).

**Precondition:** the timing change is on `main` and the running hierarchy has written live `tick-log.jsonl` lines with it. If there are none, stop and say so. The 30000 ms limit and the tick period stay unchanged.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The PR body gives per-part p50, p99 and max from live tick-log lines written with the timing on, and names the slow parts. No part is moved without such a measurement.
- [ ] #2 Each part measured as the cause of ticks over 30 s no longer blocks the tick (detached or made cheaper); results the dispatch module reads keep their content, at most one tick later (test per moved part).
- [ ] #3 The 30000 ms limit and the tick period are unchanged.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.
<!-- AC:END -->
