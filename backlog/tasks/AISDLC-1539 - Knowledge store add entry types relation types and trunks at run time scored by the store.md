---
id: AISDLC-1539
title: "Knowledge store: add entry types, relation types and trunks at run time, scored by the store"
status: To Do
priority: medium
dispatchable: false
labels:
  - knowledge
  - adopter-request
dependencies: []
references:
  - pipeline-cli/src/knowledge/ontology.ts
  - pipeline-cli/src/knowledge/knowledge-store.ts
  - pipeline-cli/src/knowledge/store.ts
  - docs/operations/knowledge-store.md
---

## Description

The knowledge store's vocabulary is fixed (7 trunks, 6 entry types, 4 relation types) and there is no route to add to it, so an adopter whose data fits no type has to bend an existing one or mark the kind in the entry id.

**Framework state today (planner note).** A repo can replace the default vocabulary wholesale with `<trackedRoot>/ontology.yaml`, and a store backend can supply it through the optional `KnowledgeStore.ontology?()` (AISDLC-1435); every caller resolves it through `storeOntology(store, trackedRoot)` in `knowledge-store.ts`. Both are edit-the-whole-file, deploy-time routes. There is no run-time add route, no proposal flow, no aliases, no score and no merge/rename. The open-source side owns the `KnowledgeStore` interface, `cli-context` and the `files` backend; a remote backend's Worker (closed source) implements the same interface methods, so requirement 1's "through the Worker" means the interface methods a backend implements.

**Umbrella, never dispatched (`dispatchable: false`).** Split on 2026-12-09 under DEC-0473 and DEC-0474; the work runs in the child tasks below. This task closes when they have all landed.

## Split

| Task | Covers | Depends on |
|---|---|---|
| AISDLC-1539.1 | RFC-0053 amendment and docs (DEC-0473, DEC-0474) | - |
| AISDLC-1539.2 | Requirements 1 and 2: add and alias routes; AC #4 | 1539.1 |
| AISDLC-1539.3 | Requirements 3, 4 and 5: proposals, store score, bands, log; AC #1, #2, #3 | 1539.2 |
| AISDLC-1539.4 | Requirement 6: merge and rename with entries re-pointed | 1539.2 |
| AISDLC-1539.5 | Requirement 7: writers propose | 1539.3 |
| AISDLC-1539.6 | Requirement 8: monthly hygiene report | 1539.3, 1539.4 |
| AISDLC-1539.7 | Requirement 9: export to markdown | 1539.2 |

## Where this comes from

Arcana (adopter, repo `arcana-concept/arcana-website`) ruled on 2026-12-08 that its store's vocabulary grows with its data. The source records are in that repo: RFC `backlog/docs/doc-25` (requirements S-4, S-5, S-6, S-10 and phase 2), DEC-0224 (the ruling and the confidence bands), DEC-0226 (who computes the score). DEC-0208 there records the workaround this replaces: CRM kinds marked in the entry id because no type could be added.

## Requirements

1. **Add routes.** The store exposes a way to add an entry type, a relation type and a trunk, through the Worker and through `cli-context`. Each addition carries a one-line definition and an example, is versioned, and is written to the store's log.
2. **Aliases.** A type, a trunk and the store itself can carry aliases, and search matches them. (Arcana needs "forest", "knowledge forest", "company memory" and "knowledge repository" to find "knowledge store".)
3. **Proposals with a confidence score.** When a writer's data fits no existing type, the writer proposes one. The proposal is created by band:
   - above the upper band (default 90%): created automatically;
   - between the bands (default 70% to 90%): held for a human in the existing proposals queue; nothing in this band is created by a lapse of time;
   - below the lower band (default 70%): dropped, with a log line.
   The bands are settings per store, not constants. Setting the upper band to 100% sends every proposal to a human.
4. **The store computes the score.** The proposer may send its own score; it is stored with the proposal, and the band is decided on the lower of the store's score and the proposer's. The store's score combines:
   - **Completeness:** no definition or no example means the proposal is refused and gets no score.
   - **Distinctness:** how far the proposed name and definition are from every existing type, alias and pending proposal. A close match lowers the score and the reply names the type to reuse. A text comparison is acceptable first; it moves to vector distance when the store has vector search.
   - **Demand:** how many entries are waiting for the type and from how many different writers.
   The weights are settings beside the bands.
5. **Recomputable.** Every proposal, score, input and outcome is written to the store's log, so a score can be recomputed and audited.
6. **Merge and rename.** Types can be merged and renamed, with entries re-pointed, so an early mistake is cheap to fix.
7. **Writers propose.** `cli-context` (and through it `/ai-sdlc:context-capture`) proposes a type when none fits. The adopter's own agent writes through the same route.
8. **Monthly report.** The context-hygiene run reports new types, each automatically created type that was later merged, renamed or removed, and merge candidates. No band moves by itself; the operator moves it from the report.
9. **Export on demand.** Any trunk, type or query can be exported to markdown.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [ ] #1 The completeness refusal and the scorer are run on these eight proposed types before shipping, and the scores are in the PR: company, contact, opportunity, person profile, vote, ask, signal, domain.
- [ ] #2 A proposal that duplicates an existing type under another name is shown to score below the upper band.
- [ ] #3 A proposal in the middle band stays pending across the timebox machinery; a test proves no lapse creates it.
- [ ] #4 Existing stores keep working with no migration step by the adopter; the seven trunks, six types and four relations stay as the starting vocabulary.
<!-- AC:END -->

## Notes from the adopter

- Arcana's bands are provisional until its co-founder is briefed, which is why they must be settings.
- The adopter's deploy carries an overlay for a second store (`arcana-crm`); the routes must work per store.
- Whether the store has vector search today was not confirmed from the adopter's side; the first scorer does not depend on it.

## Context

- Knowledge store reference: `docs/operations/knowledge-store.md` (RFC-0053; ontology section; store backend DEC-0427; backend-supplied ontology AISDLC-1435).
- `cli-context query` returned no knowledge entries for "knowledge store", "context store trunk" or "entry type relation" on 2026-12-08.
- Requested by arcana-website-planner (adopter `arcana-concept/arcana-website`) on 2026-12-08; title and first line approved by the operator on 2026-12-08.
