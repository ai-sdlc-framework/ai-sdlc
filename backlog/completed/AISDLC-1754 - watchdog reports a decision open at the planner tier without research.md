---
id: AISDLC-1754
title: 'feat(pipeline-cli): the watchdog reports a decision open at the planner tier with no research started'
status: Done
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

- [x] #1 A test: an open planner-tier decision older than the limit with no research is one item; with research running, or a ledger attached, it is none.
- [x] #2 A test: an operator-tier decision is not in the row.
- [x] #3 The item names the blocked task when the scope is `task:<id>`.
- [x] #4 The limit can be overridden where the other rows' limits are.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "Why weren't you aware of the decisions and why didn't they get answered right away?" and, on the proposal, "Okay, file those tasks".
- **Dependency on AISDLC-1753.** Order only: the reminder is delivered through the stored notices.
- **Where.** The row names, `escalation-to-answer` among them, are in `pipeline-cli/src/hierarchy/watchdog-notify.ts` and `handoff-table.ts`; the rows are read in `watchdog.ts`.
- **Knowledge store.** `cli-context query "decision automation late-pr alarm planner notice evidence draft"` returned no entries on 2026-12-25.

## Final Summary

## Summary

Added the watchdog row `decision-to-research`, which reports to the planner an open planner-tier decision (or one with no tier and a task scope) that has had no research running and no evidence ledger for more than 30 minutes. It is documented in three operations pages and opened as draft PR 4163.

## Changes

- pipeline-cli/src/hierarchy/handoff-readers.ts
- pipeline-cli/src/hierarchy/handoff-table.ts
- pipeline-cli/src/hierarchy/pr-lifecycle-config.ts
- pipeline-cli/src/hierarchy/decision-to-research.test.ts
- pipeline-cli/src/hierarchy/watchdog.test.ts
- docs/operations/cli-hierarchy.md
- docs/operations/gap-watchdog-runbook.md
- docs/operations/decision-authority.md

## Design decisions

`pnpm dark-code:check` passed, and pre-push patch coverage was 42/42 lines. The full verify run came before the final rebase, which added only commits already on main (the ones shown were decision records). Assumptions: "planner tier" means the `design` tier, so an `operational`-tier decision enters the row once it moves to `design`. "Ledger attached" means the ledger file exists in the board's checkout, so a `--file` attach counts once it lands. A `requested` or `failed` research record does not count as started. `npx backlog-drift check` exited 1 with 43 reported issues; I saw no error marker in its output, and the only AISDLC-1754 entry is an informational dependency note. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1754/backlog/tasks/ still has an uncommitted status change to In Progress that was there before I started; I left it unstaged and did not move the task to backlog/completed.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1766 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
