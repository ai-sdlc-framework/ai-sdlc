---
id: AISDLC-1556
title: 'knowledge, RFC and memory read seams (RFC-0066 phase 1)'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-1
  - pipeline-cli
dependencies: []
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/knowledge/index.ts
  - pipeline-cli/src/cli/rfc.ts
  - pipeline-cli/src/memory-dream/notes.ts
  - pipeline-cli/src/memory-dream/resolve-dir.ts
  - pipeline-cli/package.json
priority: medium
---

## Description

Three of the read seams of RFC-0066 section "1. Library seams" have their functions already, but not behind a bounded, exported call.

**Scope.**

- **`./knowledge`** (exists; exposes only the store contract today): add query, related and graph, from `queryIndex`, `relatedEntries` and `buildGraph` in `knowledge/retrieval/service.ts`. The graph call is bounded by depth and by node count, both enforced in code. The store seam of RFC-0053 does not change (RFC-0066 "Assumptions"); if exporting these needs a change to that seam, stop and report it to the planner.
- **`./rfcs`** (new): registry list from `buildRfcIndex` / `resolveRfcDir` (`cli/rfc.ts`) with lifecycle and the count of open questions, and an RFC show call that returns the text of one RFC by id. No show function exists today; it is new.
- **`./memory`** (new): list and show of the memory files, from `readMemoryFolder` (`memory-dream/notes.ts`) and `resolveMemoryDir`. Read-only. The existing `./memory-dir` export stays.
- Every call takes the project root explicitly, returns pages for lists, and has a size bound on text it returns (an RFC or a memory file larger than the bound is returned in ranges, never whole in one response).
- The CLIs that print the same data (`cli-context`, `cli-rfc`) call the same functions.

## Acceptance Criteria

- [ ] #1 `./knowledge` exports query, related and graph; a test shows the graph call stops at the depth limit and at the node limit on a fixture that exceeds both.
- [ ] #2 `./rfcs` exports list and show; list returns id, title, lifecycle and open-question count for a fixture registry; show returns a typed not-found for an unknown id.
- [ ] #3 `./memory` exports list and show; a test proves neither call writes to the memory folder.
- [ ] #4 Each list is paged with a limit enforced in code; each text result has a byte bound with a test on a fixture above the bound.
- [ ] #5 Every call works with the process working directory set to an unrelated directory (test).
- [ ] #6 The existing tests of `cli-context` and `cli-rfc` pass unchanged.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "1. Library seams" and "Assumptions".
- **Decisions.** DEC-0486. RFC-0053 owns the knowledge store seam.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
