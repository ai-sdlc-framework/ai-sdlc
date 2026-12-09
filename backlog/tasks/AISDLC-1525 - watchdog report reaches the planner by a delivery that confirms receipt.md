---
id: AISDLC-1525
title: "watchdog report reaches the planner by a delivery that confirms receipt (gap watchdog RFC, phases 3 and 5)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - gap-watchdog
  - phase-3
dependencies:
  - AISDLC-1523
  - AISDLC-1524
references:
  - pipeline-cli/src/hierarchy/planner-notify.ts
  - pipeline-cli/src/hierarchy/send.ts
  - pipeline-cli/src/hierarchy/status.ts
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/commands/planner.md
  - docs/operations/cli-hierarchy.md
---

## Description

The gap watchdog RFC OQ-5 (operator, 2026-12-06): the planner loop is driven by the watchdog report. The watchdog, an operating-system job with no model, sends the planner a prompt when its report has an item marked for the planner. No clock wakes the planner, and the planner session does not start its own wake.

**What is sent.** One message per distinct gap whose outcome is `report`, repeated every 60 minutes while the gap stays open (OQ-4). The four signals that are pull-only today become pushed reports: `judgment` down, executor cap 0 with queued work, a PR held for the planner past its limit, and a stalled scheduler. A held PR whose hold date has not passed is not reported (the date arrives with AISDLC-1529; until then no hold has a date, and a hold with no date is reported). Pane text and `status` lines are not reports. The message names the row, the item, its age, the limit in force and, for a cap of 0, the limiting input, load and usage state from the report.

**Delivery that confirms receipt.** `cli-hierarchy send` delivers nothing by design, and the socket notifier can report success when nothing arrived (AISDLC-1464). This task adds a delivery from the watchdog to the planner that is confirmed: the hierarchy hooks module of the planner session records a receipt for the message id when the prompt is submitted, and the watchdog reads that receipt on its next run. `status` already prints a `delivery to <session>: ... receipt pending|consumed` line; reuse that record. A delivery with no receipt after its row's limit is recorded in the report as `unconfirmed`; AISDLC-1528 sends unconfirmed deliveries to the channel above the planner.

**The planner's part.** The planner command gains the handling rule: act on each item, and file one automation task for each gap kind the watchdog does not know, which keeps DEC-0401's filing rule. The rule is rendered from `ai-sdlc-plugin/hooks/lib/prompt-rules.js`, one line, not restated in prose.

Out of scope: superseding DEC-0401 (a planner decision record, filed when that RFC lands on `main`), the channel above the planner (AISDLC-1528), repairs.

## Context

No knowledge entries matched (`cli-context query "watchdog hand-off gap stall dispatch launchd"`). Source: the workflow gap watchdog RFC, Signed Off by Engineering and Operator on 2026-12-06, PR #3332; the text needed is restated here because the RFC file may not be on `main` when this task starts.

## Acceptance Criteria
- [ ] #1 A gap with outcome `report` produces one message to the planner, and the same open gap produces the next one only after 60 minutes (tests with an injected clock).
- [ ] #2 `judgment` down, cap 0 with queued work, a PR held past its limit and a stalled scheduler each produce a pushed report (tests).
- [ ] #3 A held PR whose hold date is in the future produces no report; one with no date or a past date does (tests).
- [ ] #4 The planner session's hooks module records a receipt for the message id, and the watchdog marks the delivery confirmed on its next run (tests).
- [ ] #5 A delivery with no receipt past the row's limit is marked `unconfirmed` in `watchdog-report.json` and shown by `status` (tests).
- [ ] #6 The watchdog sends nothing when the report has no item for the planner (test).
- [ ] #7 The planner command carries the handling rule, defined once in `prompt-rules.js` (prompt-rules test).
- [ ] #8 `docs/operations/cli-hierarchy.md` documents the report message, the receipt and the unconfirmed state.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
