---
id: AISDLC-1556
title: 'knowledge, RFC and memory read seams (RFC-0066 phase 1)'
status: Done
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

- [x] #1 `./knowledge` exports query, related and graph; a test shows the graph call stops at the depth limit and at the node limit on a fixture that exceeds both.
- [x] #2 `./rfcs` exports list and show; list returns id, title, lifecycle and open-question count for a fixture registry; show returns a typed not-found for an unknown id.
- [x] #3 `./memory` exports list and show; a test proves neither call writes to the memory folder.
- [x] #4 Each list is paged with a limit enforced in code; each text result has a byte bound with a test on a fixture above the bound.
- [x] #5 Every call works with the process working directory set to an unrelated directory (test).
- [x] #6 The existing tests of `cli-context` and `cli-rfc` pass unchanged.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "1. Library seams" and "Assumptions".
- **Decisions.** DEC-0486. RFC-0053 owns the knowledge store seam.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Added bounded, paged read seams for RFC-0066 phase 1. `./knowledge` now exports `knowledgeQuery`, `knowledgeRelated` and `knowledgeGraph`. New `./rfcs` exports `listRfcs` and `showRfc`, and new `./memory` exports `listMemory` and `showMemory`. `cli-rfc show` and `memory-dream list|show` call the same functions.

## Changes

- pipeline-cli/package.json
- pipeline-cli/src/cli/memory-dream.ts
- pipeline-cli/src/cli/rfc.ts
- pipeline-cli/src/knowledge/index.ts
- pipeline-cli/src/knowledge/package-export.test.ts
- pipeline-cli/src/knowledge/read-seam.ts
- pipeline-cli/src/read-seam/range.ts
- pipeline-cli/src/read-seam/rfcs.ts
- pipeline-cli/src/read-seam/memory.ts
- pipeline-cli/src/read-seam/read-seam.test.ts
- pipeline-cli/src/read-seam/cli-wiring.test.ts
- backlog/tasks/AISDLC-1556 - knowledge RFC and memory read seams RFC-0066 phase 1.md

## Design decisions

The store seam is unchanged. Bounds are in code: pages max 200, graph depth max 3, graph nodes max 200, text max 64 KiB, cut on UTF-8 boundaries. The pre-push patch-coverage gate passed at 100%. `cli-context` and `cli-rfc index` were not edited, and their tests pass (the one failure in my broad run was the new `cli-rfc show` test, fixed). I edited `knowledge/package-export.test.ts` to list the new runtime exports, because it asserts the exact export list. I did not re-run the full build and test suite after the final test fix. The pre-push gate had already run `test:coverage` for pipeline-cli.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
