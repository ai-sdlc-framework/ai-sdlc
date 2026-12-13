---
id: AISDLC-1563
title: 'desktop app read-only views: Decisions, RFCs and features, Issues, Knowledge, Memories (RFC-0066 phase 4)'
status: Done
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

- [x] #1 Each of the five views has component tests against a stubbed service for: data shown, paging, refresh on the matching event, empty state and failed call.
- [x] #2 The Decisions view lists open decisions before answered ones and shows options, recommended option and ledger entries for a fixture decision.
- [x] #3 The Issues view shows the four board columns of the RFC and backlog tasks by state.
- [x] #4 A fixture RFC and a fixture memory file containing a script tag, an inline event handler and a remote image render with no script executed and no network request made (test).
- [x] #5 No view imports a Node file-system module or a Tauri file command; a lint rule or a test asserts it.
- [x] #6 A Knowledge graph result that hit a bound shows that it was cut (test).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "3. The desktop app", Implementation Plan phase 4.
- **Decisions.** DEC-0490, DEC-0488.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Added the five read-only desktop-app views (Decisions, RFCs and features, Issues, Knowledge, Memories). Each reads through contract calls only, pages 25 at a time, refreshes on change events and renders repository text as inert text. Two contract gaps remain: ledger entries and the queued and failed board items.

## Changes

- desktop-app/src/App.tsx
- desktop-app/src/service.ts
- desktop-app/src/__test-helpers/stub-api.ts
- desktop-app/src/views/use-view.tsx
- desktop-app/src/views/SafeText.tsx
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/RfcsView.tsx
- desktop-app/src/views/IssuesView.tsx
- desktop-app/src/views/KnowledgeView.tsx
- desktop-app/src/views/MemoriesView.tsx
- desktop-app/src/views/index.tsx
- desktop-app/src/views/views.test.tsx
- desktop-app/src/views/no-file-access.test.ts
- backlog/tasks/AISDLC-1563 - desktop app read-only views Decisions RFCs and features Issues Knowledge Memories RFC-0066.md

## Design decisions

Verification: I ran the desktop-app build and tests (56 passed, coverage over the 90% floor), plus eslint and prettier on the package. I did not run the repo-wide pnpm commands. Two contract gaps remain. (1) The contract has no call that returns ledger entries, since decisions.show gives only ledgerPath. DecisionsView shows ledger.entries when the service sends them and otherwise states the ledger path, so AC2's ledger display is verified against a fixture only. (2) The queued and failed board columns show counts only, because no call lists those items. In flight comes from roster entries with a task. Held comes from hierarchy.heldPrs. Change events have only three sources, so which source refreshes the RFCs, Knowledge and Memories views is my assumption: RFCs and Knowledge refresh on board, Memories on orchestrator. The first rebase attempt failed on an unstaged task-file change. I committed that change as a claim commit and the rebase then reported the branch already up to date with main.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (================================================================================)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: contract needs a call or field that returns decision ledger entries and queued and failed board items; for the planner to file
