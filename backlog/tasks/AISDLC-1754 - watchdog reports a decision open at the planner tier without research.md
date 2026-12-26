---
id: AISDLC-1754
title: 'feat(pipeline-cli): the watchdog reports a decision open at the planner tier with no research started'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - session-hierarchy
  - decisions
  - watchdog
priority: medium
dependencies:
  - AISDLC-1753
references:
  - pipeline-cli/src/hierarchy/watchdog.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
  - docs/operations/cli-hierarchy.md
  - docs/operations/decision-authority.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the planner answers class a and b decisions itself (DEC-0468), so an open one at its tier is work waiting; someone must notice when it waits. Today only `orient` lists them, and it runs at session start. On 2026-12-25 DEC-0647 and DEC-0648 were listed at orientation, put behind other work and answered about five hours after they were opened. 2. Deleted: nothing. 3. Simplified: one more row in the gap watchdog, which already times escalations (`escalation-to-answer`). 4. Accelerated: the planner is reminded within the limit, not at its next clear. 5. Automated: the reminder.

**Change.**

1. A watchdog row `decision-to-research`: an open decision routed to the planner tier, or with no tier and a task scope, for which no research request is `running` and no ledger is attached. Limit 30 minutes, with the override the other rows have.
2. The report item names the decision, its age, its scope and the task it blocks, and goes to the planner like the other items.
3. A decision whose class is c (scope `dependency-limit:`, or routed to the operator) is not in this row; it waits on a person and is counted by the existing row.
4. The row is documented with the others.

## Acceptance Criteria

- [ ] #1 A test: an open planner-tier decision older than the limit with no research is one item; with research running, or a ledger attached, it is none.
- [ ] #2 A test: an operator-tier decision is not in the row.
- [ ] #3 The item names the blocked task when the scope is `task:<id>`.
- [ ] #4 The limit can be overridden where the other rows' limits are.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "Why weren't you aware of the decisions and why didn't they get answered right away?" and, on the proposal, "Okay, file those tasks".
- **Dependency on AISDLC-1753.** Order only: the reminder is delivered through the stored notices.
- **Where.** The row names, `escalation-to-answer` among them, are in `pipeline-cli/src/hierarchy/watchdog-notify.ts` and `handoff-table.ts`; the rows are read in `watchdog.ts`.
- **Knowledge store.** `cli-context query "decision automation late-pr alarm planner notice evidence draft"` returned no entries on 2026-12-25.
