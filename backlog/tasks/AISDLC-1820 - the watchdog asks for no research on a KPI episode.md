---
id: AISDLC-1820
title: 'fix(pipeline-cli): the watchdog asks for no research on a KPI episode'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - pipeline-cli
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/kpi/episode.ts
---

## Description

**Problem.** The watchdog reported `decision-to-research/DEC-0702 1824s old: scope kpi:time-to-land` to the planner on 2026-12-27, and it repeats the report while the record is open. DEC-0702 is a KPI breach episode. Its owner (`operator-dispatch`) records a cause and a mitigation with `cli-decisions kpi-ack`; the planner never answers it and no research draft or evidence ledger belongs to it. The report asks for work nobody should do, and an episode can stay open for a week.

**Cause.** `readDecisionToResearch` in `pipeline-cli/src/hierarchy/handoff-readers.ts` takes every open decision at the planner tier without a research run or a ledger. The timebox had moved the episode to the planner tier, and the reader does not look at the scope prefix `kpi:`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: research before an answer is worth asking for on design questions; an episode is not a question. 2. Deleted: the report for a `kpi:` scope. 3. Simplified: one scope check that uses the existing `KPI_SCOPE_PREFIX`. 4. Accelerated: real gaps are no longer mixed with this one. 5. Automated: nothing new.

- `readDecisionToResearch` skips a decision whose scope starts with `KPI_SCOPE_PREFIX`.
- Do not change the KPI acknowledge window, its notices to the owner or the `KPI` line in `status`.
- Correct the description of the row in the documentation when it says which decisions count.

## Acceptance Criteria

- [ ] #1 A test shows that an open decision with scope `kpi:time-to-land` at the planner tier, older than the limit and without research, gives no `decision-to-research` item.
- [ ] #2 A test shows that an open decision with another scope at the planner tier in the same state is still reported.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Watchdog report 1798401623760-pw1e5z of 2026-12-27.
- **Related.** AISDLC-1754 added the row; AISDLC-1533 added KPI episodes and `kpi-ack`.
- **Knowledge store.** `cli-context query` was run on 2026-12-27; no entry is cited.
- **Control.** The owner is still told about a breach through the KPI notices, so no alert is lost.
