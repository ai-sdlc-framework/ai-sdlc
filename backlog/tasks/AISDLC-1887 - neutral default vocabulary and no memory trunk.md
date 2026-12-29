---
id: AISDLC-1887
title: 'feat(knowledge): neutral default vocabulary and no memory trunk'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - knowledge
  - rfc-0070
priority: medium
dependencies:
  - AISDLC-1884
  - AISDLC-1886
assumes: [RFC-0070]
references:
  - spec/rfcs/RFC-0070-one-home-per-fact-knowledge-store-is-the-business-ontology.md
  - pipeline-cli/src/knowledge/ontology.ts
  - pipeline-cli/src/knowledge/data-room.ts
  - pipeline-cli/src/knowledge/ingest-memory.ts
  - pipeline-cli/src/cli/context.ts
  - .ai-sdlc/knowledge/ontology.yaml
  - docs/operations/knowledge-store.md
---

## Description

**Problem.** The default vocabulary is a guess, ships a `decision` type and trunk, and the code and file disagree about a `memory` trunk.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the first capture still needs terms to match. 2. Deleted: the `decisions` and `memory` trunks and the `decision` type. 3. Simplified: file and code hold one list. 4. Accelerated: existing vocabulary routes grow it. 5. Automated last: nothing in adopter stores is changed for them.

- Seed: trunks `systems`, `products`, `process`; types `fact`, `constraint`, `procedure`; the four relations. `people`, `customers`, `person` stay as today, because DEC-0582 does not settle them. The `system` type is not in the seed.
- Before the upgrade takes effect, `cli-context check` lists entries whose trunk or type would fail and prints the command that declares the term.
- Data-room facts go under `process` by default (DEC-0737): change both defaults in `data-room.ts`. `cli-context capture` gets a `--trunk` option that refuses a trunk the store does not declare. Then drop the `memory` trunk.
- Entries already under `memory` are listed by the check above. Nothing moves until the adopter acts.
- Declaring a term in the store keeps it valid.

## Acceptance Criteria

- [ ] #1 `ontology.yaml` and `DEFAULT_ONTOLOGY` are equal (test).
- [ ] #2 A store with a `decision` entry is listed with the fix and nothing is deleted (test).
- [ ] #3 A store that declares the term validates (test).
- [ ] #4 Data-room capture without `--trunk` files under `process` and passes `cli-context validate`; with a declared trunk it files there; with an undeclared one it is refused (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0070, OQ-1 to OQ-5 resolved 2026-12-24 (DEC-0632 to DEC-0635, DEC-0582); approved by the operator on 2026-12-28. OQ-3 is provisional until Alexander Kline (Product Authority) confirms; OQ-4 until a privacy lawyer reviews it, and no personal-data work is in this task.
- **State on main (2026-12-28).** The tracked store is 486 decision copies and 10 rule copies; `cli-context` has no read adapter for another layer.
- **Trunk for data-room entries.** DEC-0737 (planner, 2026-12-29), provisional until Alexander Kline (Product Authority) confirms.
