---
id: AISDLC-1886
title: 'feat(knowledge): read RFCs, tasks and memory in place and stop writing copies of them'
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
assumes: [RFC-0070, RFC-0053]
references:
  - spec/rfcs/RFC-0070-one-home-per-fact-knowledge-store-is-the-business-ontology.md
  - pipeline-cli/src/knowledge/ingest-sources.ts
  - pipeline-cli/src/knowledge/ingest-memory.ts
  - pipeline-cli/src/knowledge/read-seam.ts
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/knowledge/retrieval/ledger.ts
  - pipeline-cli/src/cli/context.ts
  - ai-sdlc-plugin/hooks/lib/context-surface.js
---

## Description

**Problem.** The ingest commands copy RFCs, tasks, review logs, events and memory notes into the store.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: each already has a home. 2. Deleted: the `rfc`, `tasks`, `reviews`, `events` sources and `ingest-memory`. 3. Simplified: one adapter per home. 4. Accelerated: existing parsers. 5. Automated last: `generated` and `data-room` stay.

- Adapters with ids `RFC-0053#OQ-5`, `AISDLC-1539`, `memory:<file>`; memory keeps its protected handling and never reaches tracked files, PR text or a third party.
- Remove the listed writers. A ledger row id names the layer.
- Join graph nodes by the references each layer carries (`references`, `assumes`, decision `scope`).
- Measure adapter read time; keep the context hook inside its deadline.

## Acceptance Criteria

- [ ] #1 Each adapter has read and citation tests, including a missing memory folder.
- [ ] #2 Memory records are absent from any tracked or exported output (test).
- [ ] #3 The removed sources are refused with a message naming the adapter or saying there is none.
- [ ] #4 The PR body records hook timing on this repository.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0070, OQ-1 to OQ-5 resolved 2026-12-24 (DEC-0632 to DEC-0635, DEC-0582); approved by the operator on 2026-12-28. OQ-3 is provisional until Alexander Kline (Product Authority) confirms; OQ-4 until a privacy lawyer reviews it, and no personal-data work is in this task.
- **State on main (2026-12-28).** The tracked store is 486 decision copies and 10 rule copies; `cli-context` has no read adapter for another layer.
- **Gap.** The homes table of the RFC has no row for review logs or orchestrator events. This task only stops copying them and adds no home for them.
