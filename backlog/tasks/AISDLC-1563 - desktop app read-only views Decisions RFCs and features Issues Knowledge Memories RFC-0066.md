---
id: AISDLC-1563
title: 'desktop app read-only views: Decisions, RFCs and features, Issues, Knowledge, Memories (RFC-0066 phase 4)'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-4
  - desktop-app
dependencies:
  - AISDLC-1562
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
priority: medium
---

## Description

Five of the eight per-project views of RFC-0066 section "3. The desktop app", read-only. The frame, the connection and the menu exist after AISDLC-1562; every view gets its data through contract calls and refreshes on events, never by reading a file.

**Scope.**

- **Decisions.** Open decisions first; each with its summary, options, recommended option, routing tier and evidence ledger (the ledger's entries, readable). Answered decisions are listed after the open ones. No answer control yet (AISDLC-1565).
- **RFCs and features.** The registry with lifecycle and the count of open questions; the text of one RFC, rendered.
- **Issues.** Backlog tasks by state, and the board: queued, in flight, held, failed, each item with its task and PR where there is one.
- **Knowledge.** Search, one entry, its related entries. The graph call is used with its bounds; a result that was cut says so.
- **Memories.** The memory files, read-only.
- Every list pages (loads more on demand) and never asks for more than a page. Rendered text from the repository (RFC, memory file, decision text) is rendered as untrusted content: no script runs, no remote resource loads, a link opens nothing by itself inside the web view.
- An empty list, a call that fails and a project that is unavailable each have a stated appearance.

## Acceptance Criteria

- [ ] #1 Each of the five views has component tests against a stubbed service for: data shown, paging, refresh on the matching event, empty state and failed call.
- [ ] #2 The Decisions view lists open decisions before answered ones and shows options, recommended option and ledger entries for a fixture decision.
- [ ] #3 The Issues view shows the four board columns of the RFC and backlog tasks by state.
- [ ] #4 A fixture RFC and a fixture memory file containing a script tag, an inline event handler and a remote image render with no script executed and no network request made (test).
- [ ] #5 No view imports a Node file-system module or a Tauri file command; a lint rule or a test asserts it.
- [ ] #6 A Knowledge graph result that hit a bound shows that it was cut (test).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "3. The desktop app", Implementation Plan phase 4.
- **Decisions.** DEC-0490, DEC-0488.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
