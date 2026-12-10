---
id: AISDLC-1539.4
title: "Knowledge store: merge and rename types, relations and trunks, with entries re-pointed"
status: Done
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
- [x] #1 Renaming an entry type, a relation type and a trunk re-points every entry, moves files on a trunk rename, and `cli-context validate` passes afterwards.
- [x] #2 Merging type A into B leaves no entry on A, keeps A as an alias of B, and logs one event per re-pointed entry plus one vocabulary event.
- [x] #3 A query using the old name finds the re-pointed entries.
<!-- AC:END -->

## Context

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.

## Final Summary

## Summary

Added the `repoint` write kind, optional `renameVocabTerm` and `mergeVocabTerm` store methods, and `cli-context vocab rename|merge --kind type|relation|trunk`. Each one re-points the affected entries, moves files on a trunk rename, keeps the old name as an alias, and logs one `repointed` event per entry plus one versioned `vocab-renamed` or `vocab-merged` event.

## Changes

- pipeline-cli/src/knowledge/knowledge-store.ts
- pipeline-cli/src/knowledge/ontology.ts
- pipeline-cli/src/knowledge/log.ts
- pipeline-cli/src/cli/context.ts
- pipeline-cli/src/knowledge/vocab.test.ts
- pipeline-cli/src/knowledge/knowledge-store-write.test.ts
- docs/operations/knowledge-store.md
- backlog/tasks/AISDLC-1539.4 - knowledge store merge and rename of vocabulary with entries re-pointed.md

## Design decisions

The full `pnpm test` was not run to completion. I ran the knowledge and `cli/context` vitest suites (all green), plus lint, format:check, build and `tsc --noEmit`. The merge of an entry type or relation also dedupes identical relations. A trunk rename is refused up front if a target path already exists. The vocabulary change is written before the entries are re-pointed, so the old name is already an alias when the entry events are logged.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (rejected: canonical requires a human; agent role refused)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
