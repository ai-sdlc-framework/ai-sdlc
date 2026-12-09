---
id: AISDLC-1539.2
title: "Knowledge store: add and alias routes for entry types, relation types and trunks"
status: To Do
priority: medium
parent_task_id: AISDLC-1539
labels:
  - knowledge
  - adopter-request
dependencies:
  - AISDLC-1539.1
references:
  - pipeline-cli/src/knowledge/ontology.ts
  - pipeline-cli/src/knowledge/knowledge-store.ts
  - pipeline-cli/src/knowledge/log.ts
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/cli/context.ts
  - docs/operations/knowledge-store.md
---

## Description

Covers AISDLC-1539 requirements 1 and 2 and its AC #4, under DEC-0473. The vocabulary today is a flat list of names loaded whole from `ontology.yaml`, a backend's `ontology()` or the default. This task makes it something a store can add to while it runs.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: an adopter whose data fits no type bends an existing one or marks the kind in the entry id (Arcana DEC-0208); a run-time add route removes that. 2. Delete: no separate vocabulary file; additions go into the same `ontology.yaml`. 3. Simplify: optional interface methods, like `sync` and `ontology`. 4. Accelerate: one `cli-context vocab` command group. 5. Automate: tests prove existing stores load unchanged.

- Extend the vocabulary model so each trunk, entry type and relation type can carry a one-line definition, an example, a version and aliases, and the store itself can carry aliases. A plain name list (today's `ontology.yaml` and the default) stays valid and means "no definition, example or aliases yet".
- Add optional `KnowledgeStore` methods to add a trunk, entry type or relation type (definition and example required) and to add an alias. A backend without them keeps today's behaviour; `cli-context` reports the route as not supported for it.
- The files backend writes each addition and alias into `<trackedRoot>/ontology.yaml` (creating it from the effective starting vocabulary when absent) and appends one knowledge log event per change with the new version.
- `storeOntology` returns the effective vocabulary, so validation accepts an entry under an added type at once.
- Search (`cli-context query` and the retrieval service) matches aliases of types, trunks and the store: a query for "company memory" finds results for the store when that alias is set.
- `cli-context vocab add-type|add-relation|add-trunk|alias|list`, each per store as configured (a repo with a second store overlay addresses each store separately).
- Document the routes in `docs/operations/knowledge-store.md`.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [ ] #1 Adding an entry type, a relation type and a trunk through `cli-context vocab` on the files backend writes `ontology.yaml`, logs one versioned event each, and an entry using the new type then validates.
- [ ] #2 An addition with no definition or no example is refused and nothing is written.
- [ ] #3 An alias on a type, a trunk and the store is matched by `cli-context query`; a test covers each.
- [ ] #4 A store with no `ontology.yaml`, one with today's plain-list file, and a backend without the new methods all load and validate unchanged; the seven trunks, six types and four relations stay the starting vocabulary (parent AC #4).
<!-- AC:END -->

## Context

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.
