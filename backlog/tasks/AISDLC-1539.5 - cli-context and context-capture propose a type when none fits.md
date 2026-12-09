---
id: AISDLC-1539.5
title: "cli-context and context-capture propose a type when none fits"
status: To Do
priority: medium
parent_task_id: AISDLC-1539
labels:
  - knowledge
  - adopter-request
dependencies:
  - AISDLC-1539.3
references:
  - pipeline-cli/src/cli/context.ts
  - ai-sdlc-plugin/commands/context-capture.md
  - docs/operations/knowledge-store.md
---

## Description

Covers AISDLC-1539 requirement 7: writers use the proposal route instead of bending a type.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the route exists only if writers reach it. 2. Delete: no second proposal path; writers call the 1539.3 route. 3. Simplify: the create path offers the proposal when validation fails on an unknown type. 4. Accelerate: one flag on create. 5. Automate: a test covers the create-to-proposal path.

- When `cli-context create` (and the capture paths) is given an entry type, relation or trunk the store does not have, it refuses as today and, with `--propose --definition <text> --example <text>`, sends a proposal through the 1539.3 route and prints its band and outcome. If the type is created, the entry is then written; if pending or dropped, the entry is not written and the reply says why.
- `/ai-sdlc:context-capture` instructions say to propose a type, with a definition and an example, when no type fits, and never to mark the kind in the entry id.
- An adopter's own agent uses the same store method; the docs say so.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [ ] #1 `cli-context create --propose` with an unknown type sends a proposal and reports its band; tests cover created, pending and dropped.
- [ ] #2 `ai-sdlc-plugin/commands/context-capture.md` tells the writer to propose rather than bend a type or mark it in the id.
<!-- AC:END -->

## Context

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.
