---
id: AISDLC-1539.3
title: "Knowledge store: vocabulary proposals scored by the store, decided by per-store bands"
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
  - pipeline-cli/src/knowledge/ontology.ts
  - pipeline-cli/src/knowledge/log.ts
  - pipeline-cli/src/cli/context.ts
  - docs/operations/knowledge-store.md
---

## Description

Covers AISDLC-1539 requirements 3, 4 and 5 and its AC #1, #2 and #3, under DEC-0473 and DEC-0474.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: a writer whose data fits no type needs a route that does not let a near-duplicate or an unsupported type in. 2. Delete: no model call in the scorer; a text comparison first. 3. Simplify: one score, one pair of bands, one log. 4. Accelerate: the band decision is immediate except for the middle band. 5. Automate: tests pin each band and the no-lapse rule.

- An optional `KnowledgeStore` propose method takes a kind (entry type, relation type or trunk), a name, a definition, an example, the entries waiting for it and an optional proposer score.
- **Completeness:** no definition or no example is refused with no score.
- **Distinctness:** distance of the name and definition from every existing type, alias and pending proposal, by text comparison. A close match lowers the score and the reply names the type to reuse.
- **Demand:** number of entries waiting and number of distinct writers.
- Score = weighted distinctness and demand; the weights and the two bands (defaults: upper 0.90, lower 0.70) are settings stored beside the vocabulary (in `ontology.yaml` for files), per store. The developer picks default weights and shows them with the AC #1 results.
- Band on min(store score, proposer score): above upper, create through the 1539.2 add route, recording origin `proposal`, the score and inputs; between, hold as pending; below lower, drop with a log line. An upper band of 1.0 sends every proposal to a human.
- Pending proposals are listed and accepted or rejected by a human (`cli-context vocab proposals|accept|reject`). Nothing in the middle band is created by any timebox, decision lapse or schedule.
- Every proposal, score, input and outcome is a knowledge log event; `cli-context vocab rescore <proposal>` recomputes a score from the log and matches the recorded one.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [ ] #1 The completeness refusal and the scorer are run on these eight proposed types against the default vocabulary, and the scores and bands are in the PR: company, contact, opportunity, person profile, vote, ask, signal, domain (parent AC #1).
- [ ] #2 A proposal that duplicates an existing type under another name scores below the upper band and the reply names the existing type (parent AC #2).
- [ ] #3 A middle-band proposal stays pending across the timebox machinery; a test advances the clock past every timebox window and proves no lapse creates it (parent AC #3).
- [ ] #4 The band uses the lower of the store and proposer scores; tests cover the upper, middle and lower bands and an upper band of 1.0.
- [ ] #5 A proposal for a proof kind is refused: `promotion.proofKinds` never grows at run time (RFC-0053 amendment of 2026-12-09).
- [ ] #6 `rescore` reproduces a logged score from the log alone.
<!-- AC:END -->

## Context

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.
