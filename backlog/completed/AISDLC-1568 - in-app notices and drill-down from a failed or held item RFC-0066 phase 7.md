---
id: AISDLC-1568
title: 'in-app notices and drill-down from a failed or held item (RFC-0066 phase 7)'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-7
  - desktop-app
  - control-service
dependencies:
  - AISDLC-1563
  - AISDLC-1564
  - AISDLC-1567
  - AISDLC-1565
  - AISDLC-1610
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
priority: medium
---

## Description

RFC-0066 section "3. The desktop app": "Notices" and "Drill-down", with OQ-8 (DEC-0485): the app shows its own in-app notices from the service's events and sends no operating-system notice in the first version.

**Scope.**

- **In-app notices.** A list and a count of items waiting for a person, across all projects: open decisions at the operator tier, escalations with no answer, held PRs. Built from contract reads and kept current from events. Selecting a notice opens the item in its view. The app calls no operating-system notification interface.
- **Drill-down.** From any failed or held item (in Tasks, in the notices list, in the project list's failure count) to its verdict, its escalation file, its log tail and its session. Add to the contract and the service the read calls this needs and that phase 1 lacks: the verdict of a task, the escalation file of an item, and a bounded log tail. Each takes a project and an item id from a list the service returned, never a path; each has a size bound. A log tail may show secrets a session printed: it goes only to the client that asked and is never put in an event.
- **As approved in the mockup (2026-12-14).** The notices list is the existing Waiting home (cross-project list, Waiting count tile on the projects rail of AISDLC-1607), not a second list. The drill-down sits in the Tasks detail of AISDLC-1610, after the task's own sections: Verdict, Escalation, Log tail and Session stacked in that order, with a section bar of anchors at the top; a held item shows why it is held and since when; a held PR shows its hold record and PR state. Selecting a notice uses the AISDLC-1607 navigation helper.
- The counts in the project list (AISDLC-1562) and the notices list come from the same reads, so they cannot disagree.

## Acceptance Criteria

- [x] #1 The notices list shows, for fixture projects, open operator-tier decisions, unanswered escalations and held PRs, with a total count; it updates on events (tests with a stubbed service).
- [x] #2 Selecting a notice opens the matching item in its view (test).
- [x] #3 A test asserts that the app bundle references no operating-system notification interface (neither the web Notification interface nor a Tauri notification plugin).
- [x] #4 The three new read calls are in the contract with size bounds; each refuses an id that is not in the project's lists and a value that looks like a path (tests).
- [x] #5 A log tail is returned only on the requesting connection and appears in no event (test with two clients).
- [x] #6 From a failed item in a fixture, the app reaches verdict, escalation file, log tail and session in at most one step each (component test).
- [ ] #7 The count shown for a project equals the number of that project's entries in the notices list (test).
- [ ] #8 The PR is reviewed by the security reviewer (the new read calls).

## Context

- **Approved mockup (operator, 2026-12-14).** The operator approved the planner's mockup walkthrough: "Consider this mockup approved and implement those changes." Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` (screenshots in `shots/`); it is the reference for layout and wording, and this task wins where they differ.
- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "3. The desktop app" (Notices, Drill-down), OQ-8, Implementation Plan phase 7.
- **Decisions.** DEC-0485, confirmed by the operator in DEC-0493. A notice that opens the item from outside the app, and notices on a phone, are not decided and not built.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Fixed the stale log tail. TaskDetail now renders DrillDown with key={task.id}, so selecting another item remounts it and resets the LogTail state. I added a regression test that shows T-8's log tail, selects T-9 and checks that T-8's log is gone and 'Show log tail' is offered again.

## Changes

- desktop-app/src/views/TaskDetail.tsx
- desktop-app/src/views/DrillDown.test.tsx

## Design decisions

Resumed round: commit only. I did not rebase or push, because the orchestrator pushes.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
