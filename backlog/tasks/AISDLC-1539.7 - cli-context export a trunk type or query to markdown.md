---
id: AISDLC-1539.7
title: "cli-context export a trunk, type or query to markdown"
status: In Progress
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
- [ ] #1 Export by trunk, by type and by query, as markdown, each covered by a test.
- [ ] #2 A protected entry matching the filter is never in the output; a test proves it.
<!-- AC:END -->

## Context

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.
