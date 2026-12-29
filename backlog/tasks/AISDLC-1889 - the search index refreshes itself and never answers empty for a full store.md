---
id: AISDLC-1889
title: 'fix(knowledge): the search index refreshes itself and never answers empty for a full store'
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
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/knowledge/retrieval/sqlite-index.ts
  - pipeline-cli/src/knowledge/read-seam.ts
  - ai-sdlc-plugin/hooks/lib/context-surface.js
---

## Description

**Problem.** An agent can read a stale or empty index as "no results".

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: ranking needs an index, so it stays. 2. Deleted: manual rebuild as a precondition. 3. Simplified: one fingerprint per layer. 4. Accelerated: refresh only changed layers. 5. Automated last: refresh happens on query, with no daemon.

- Store a source fingerprint per layer; `query` refreshes changed layers first.
- An empty index beside a non-empty store or layer is an error, not an empty result.
- Keep within the 4-second hook limit; when a refresh cannot finish, say the results are stale.

## Acceptance Criteria

- [ ] #1 A changed source file appears in the next query (test).
- [ ] #2 An empty index with entries fails with a message (test).
- [ ] #3 A slow refresh returns a stale notice within the deadline (test).
- [ ] #4 The PR body records the full rebuild time over all layers.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0070, OQ-1 to OQ-5 resolved 2026-12-24 (DEC-0632 to DEC-0635, DEC-0582); approved by the operator on 2026-12-28. OQ-3 is provisional until Alexander Kline (Product Authority) confirms; OQ-4 until a privacy lawyer reviews it, and no personal-data work is in this task.
- **State on main (2026-12-28).** The tracked store is 486 decision copies and 10 rule copies; `cli-context` has no read adapter for another layer.
