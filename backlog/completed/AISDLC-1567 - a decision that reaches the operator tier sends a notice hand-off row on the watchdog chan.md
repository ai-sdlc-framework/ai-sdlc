---
id: AISDLC-1567
title: 'a decision that reaches the operator tier sends a notice (hand-off row on the watchdog channel)'
status: Done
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
  - pipeline-cli/src/hierarchy/desktop-notice.ts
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

- [x] #1 A new row in `HANDOFF_ROWS` is read by a reader that returns one item per open decision whose current routing tier is the operator; a decision answered, or routed to another tier, yields no item (tests on fixture event logs, including a promotion by timebox and a manual route).
- [x] #2 The watchdog sends an operating-system notice for such an item through the existing sender; a test asserts the sender is called with the decision id and summary.
- [x] #3 The notice is sent with the planner session absent and with no control service installed (test).
- [x] #4 Repeats follow the row's limit rule; the PR body states where each limit value comes from.
- [x] #5 The existing hand-off rows and their tests are unchanged.
- [x] #6 `docs/operations/gap-watchdog-runbook.md` lists the row, its limit and how to see a pending item.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), OQ-8, Implementation Plan phase 7.
- **Decisions.** DEC-0485 (the existing sender stays the only source of operating-system notices; this gap is closed first), confirmed by the operator in DEC-0493. RFC-0064 OQ-3: a notice does not depend on the component it is about.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Added a `decision-at-operator` hand-off row. Its reader returns one item per open decision whose current tier is the operator. The existing watchdog channel sends the notice through `desktopNotice`, with no new sender and no dependence on the planner, app or service. The runbook is updated.

## Changes

- pipeline-cli/src/hierarchy/handoff-readers.ts
- pipeline-cli/src/hierarchy/handoff-table.ts
- pipeline-cli/src/hierarchy/decision-at-operator.test.ts
- pipeline-cli/src/hierarchy/watchdog.test.ts
- docs/operations/gap-watchdog-runbook.md

## Design decisions

`pnpm test` was not run in full. I ran the affected suites (`pipeline-cli/src/hierarchy` and `pipeline-cli/src/decisions`: 2480 tests, all passed), plus build, lint and format:check. In `watchdog.test.ts` I changed only the row count (12 to 13), the expected row-id list and the status line text; no existing row tests changed. The first notice goes out after the row's 60-minute `person` limit, the same default as `escalation-to-answer`. The channel also sends at once when no planner is running, which is its existing rule. Repeats are every 60 minutes, the channel's existing repeat. No limit value was invented. The row has no `watchdog.limitSeconds` override, because it is not in `WATCHDOG_OVERRIDABLE_ROWS`. The backlog task file has an uncommitted modification that I left out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
