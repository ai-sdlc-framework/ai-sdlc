---
id: AISDLC-1539.4
title: "Knowledge store: merge and rename types, relations and trunks, with entries re-pointed"
status: In Progress
priority: medium
parent_task_id: AISDLC-1539
labels:
  - knowledge
  - adopter-request
dependencies:
  - AISDLC-1539.2
references:
  - pipeline-cli/src/knowledge/knowledge-store.ts
  - pipeline-cli/src/knowledge/log.ts
  - pipeline-cli/src/knowledge/store.ts
  - pipeline-cli/src/cli/context.ts
  - docs/operations/knowledge-store.md
---

## Description

Covers AISDLC-1539 requirement 6, under DEC-0473: an early vocabulary mistake must be cheap to fix.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: automatic creation (DEC-0474) is only safe if a wrong type can be undone. 2. Delete: no alias-only rename that leaves entries on a dead name. 3. Simplify: one new named write kind for re-pointing. 4. Accelerate: one command per merge or rename. 5. Automate: `cli-context validate` passes after each.

- Optional `KnowledgeStore` methods to rename a trunk, entry type or relation type and to merge one into another.
- Each re-points every affected entry through a new named write kind (logged once per entry, like the AISDLC-1455 writes): the entry's type, trunk or relation changes; a trunk rename also moves the entry file to the new `<trunk>/` directory.
- The old name becomes an alias of the new one, so old queries still resolve.
- The vocabulary change itself is one versioned knowledge log event naming both names and the entries re-pointed.
- `cli-context vocab rename|merge`, per store.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [ ] #1 Renaming an entry type, a relation type and a trunk re-points every entry, moves files on a trunk rename, and `cli-context validate` passes afterwards.
- [ ] #2 Merging type A into B leaves no entry on A, keeps A as an alias of B, and logs one event per re-pointed entry plus one vocabulary event.
- [ ] #3 A query using the old name finds the re-pointed entries.
<!-- AC:END -->

## Context

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.
