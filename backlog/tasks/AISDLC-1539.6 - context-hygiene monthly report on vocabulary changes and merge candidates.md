---
id: AISDLC-1539.6
title: "context-hygiene monthly report on vocabulary changes and merge candidates"
status: To Do
priority: medium
parent_task_id: AISDLC-1539
labels:
  - knowledge
  - adopter-request
dependencies:
  - AISDLC-1539.3
  - AISDLC-1539.4
references:
  - ai-sdlc-plugin/commands/context-hygiene.md
  - pipeline-cli/src/knowledge/log.ts
  - pipeline-cli/src/cli/context.ts
---

## Description

Covers AISDLC-1539 requirement 8: the operator sees what the vocabulary did in a month and moves the bands from that.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: automatic creation needs a regular human look. 2. Delete: no automatic band moves. 3. Simplify: read the knowledge log; no new store. 4. Accelerate: one report command the monthly hygiene run calls. 5. Automate: the hygiene run includes it.

- `cli-context vocab report [--since <date>]` lists from the knowledge log: new types (with origin, score and band), each automatically created type later merged, renamed or removed, and merge candidates (pairs of types whose distinctness score is below the upper band).
- The context-hygiene run includes the report. Nothing in it moves a band; the docs say the operator moves bands.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [ ] #1 The report lists new types, auto-created types later merged, renamed or removed, and merge candidates; a test builds a log with each.
- [ ] #2 `ai-sdlc-plugin/commands/context-hygiene.md` runs the report and states that no band moves by itself.
<!-- AC:END -->

## Context

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.
