---
id: AISDLC-1539.7
title: "cli-context export a trunk, type or query to markdown"
status: Done
priority: medium
parent_task_id: AISDLC-1539
labels:
  - knowledge
  - adopter-request
dependencies:
  - AISDLC-1539.2
references:
  - pipeline-cli/src/cli/context.ts
  - docs/operations/knowledge-store.md
---

## Description

Covers AISDLC-1539 requirement 9. `cli-context export` today prints the shareable tracked entries as JSON, with the protected partition excluded by scope.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the adopter wants a readable copy of part of the store on demand. 2. Delete: no new export path; extend `export`. 3. Simplify: filters plus one output format. 4. Accelerate: one command. 5. Automate: a test pins the protected exclusion.

- `cli-context export` gains `--trunk`, `--type` and `--query <text>` filters and `--format markdown` (JSON stays the default).
- The markdown lists each entry with its id, type, trunk, authority, confidence and body.
- The protected partition stays excluded by scope, whatever the filter.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [x] #1 Export by trunk, by type and by query, as markdown, each covered by a test.
- [x] #2 A protected entry matching the filter is never in the output; a test proves it.
<!-- AC:END -->

## Context

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.

## Final Summary

## Summary

`cli-context export` now takes `--trunk`, `--type`, `--query` and `--format markdown`, and JSON stays the default. Markdown output lists each entry's id, type, trunk, authority, confidence and body. The protected exclusion runs before the filters, so a protected entry can't be exported under any filter.

## Changes

- pipeline-cli/src/cli/context.ts
- pipeline-cli/src/cli/context.test.ts
- docs/operations/knowledge-store.md
- backlog/tasks/AISDLC-1539.7 - cli-context export a trunk type or query to markdown.md

## Design decisions

The tests cover export by trunk, by type and by query as markdown. A second test marks an entry protected and checks it never appears. I also added a short export section to docs/operations/knowledge-store.md. The task file's status changed from To Do to In Progress and went into the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (rejected: entry 'zz' not found)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
