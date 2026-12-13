---
id: AISDLC-1567
title: 'a decision that reaches the operator tier sends a notice (hand-off row on the watchdog channel)'
status: To Do
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-7
  - pipeline-cli
  - watchdog
  - decisions
dependencies: []
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pipeline-cli/src/decisions/escalation-chain.ts
  - pipeline-cli/src/decisions/event-log.ts
  - pipeline-cli/src/hierarchy/handoff-table.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/stall-notice.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
  - docs/operations/gap-watchdog-runbook.md
priority: high
---

## Description

RFC-0066 OQ-8 (DEC-0485, confirmed in DEC-0493): "One gap is closed first: a decision that reaches the operator tier sends no notice today, so a hand-off row is added for it on the watchdog channel."

**The gap.** `promoteExpiredDecisions` (`pipeline-cli/src/decisions/escalation-chain.ts`) appends a `routing-changed` event when a decision's tier timebox lapses. For the operator tier, `notifyTier` returns that the operator has no session, so nothing tells the operator. A decision routed to the operator by hand (`cli-decisions --route`, or at filing) is in the same position.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The operator is the last tier; a decision waiting there with no notice waits until the operator happens to look. The requirement (tell the operator) is the operator's own, confirmed in DEC-0493.
2. **Delete.** Nothing to delete: there is no notice to remove, and the app's in-app notices (AISDLC-1568) do not replace an operating-system notice, by OQ-8.
3. **Simplify.** One row in `HANDOFF_ROWS` (`hierarchy/handoff-table.ts`) with one reader in `handoff-readers.ts`: an open decision whose current tier is the operator and that has no answer. The watchdog's existing channel sends the notice through the existing sender (`desktopNotice` in `hierarchy/stall-notice.ts`); no second sender, no new channel.
4. **Accelerate.** The row is read on the watchdog's existing schedule.
5. **Automate.** The row is the automation.

**Scope.** The row's outcome is a notice to the operator (not a repair, and not a report to the planner, who cannot answer it). Its limit rule decides when the first notice goes out and when it repeats; take the values from the existing configuration of operator-facing rows and say in the PR body where each value comes from. A value that no existing record or configuration supplies is not invented: stop and ask the planner. The notice names the decision id and its summary and never depends on the app, the service or the planner session (RFC-0064 OQ-3).

## Acceptance Criteria

- [ ] #1 A new row in `HANDOFF_ROWS` is read by a reader that returns one item per open decision whose current routing tier is the operator; a decision answered, or routed to another tier, yields no item (tests on fixture event logs, including a promotion by timebox and a manual route).
- [ ] #2 The watchdog sends an operating-system notice for such an item through the existing sender; a test asserts the sender is called with the decision id and summary.
- [ ] #3 The notice is sent with the planner session absent and with no control service installed (test).
- [ ] #4 Repeats follow the row's limit rule; the PR body states where each limit value comes from.
- [ ] #5 The existing hand-off rows and their tests are unchanged.
- [ ] #6 `docs/operations/gap-watchdog-runbook.md` lists the row, its limit and how to see a pending item.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), OQ-8, Implementation Plan phase 7.
- **Decisions.** DEC-0485 (the existing sender stays the only source of operating-system notices; this gap is closed first), confirmed by the operator in DEC-0493. RFC-0064 OQ-3: a notice does not depend on the component it is about.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
