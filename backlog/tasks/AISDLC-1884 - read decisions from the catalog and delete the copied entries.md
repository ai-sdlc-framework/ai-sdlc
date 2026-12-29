---
id: AISDLC-1884
title: 'feat(knowledge): read decisions from the catalog and delete the copied entries'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - knowledge
  - rfc-0070
priority: medium
dependencies: []
assumes:
  - RFC-0070
references:
  - >-
    spec/rfcs/RFC-0070-one-home-per-fact-knowledge-store-is-the-business-ontology.md
  - pipeline-cli/src/knowledge/read-seam.ts
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/knowledge/retrieval/sqlite-index.ts
  - pipeline-cli/src/knowledge/retrieval/types.ts
  - pipeline-cli/src/knowledge/ingest-sources.ts
  - pipeline-cli/src/decisions/projection.ts
  - pipeline-cli/src/cli/context.ts
  - control-service/src/handlers.ts
drift_log:
  - date: '2026-12-29'
    type: ref-deleted
    detail: >-
      Referenced file no longer exists:
      pipeline-cli/src/knowledge/import-decisions.ts
    resolution: flagged
  - date: '2026-12-29'
    type: ref-deleted
    detail: 'Referenced file no longer exists: .ai-sdlc/knowledge/decisions'
    resolution: flagged
drift_checked: '2026-12-29'
---

## Description

**Problem.** 486 knowledge entries copy the decision catalog. Nothing updates them when a decision is superseded.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one home per fact. 2. Deleted: the copies, `import decisions` and the `decisions` ingest source. 3. Simplified: a homes table and one adapter shape. 4. Accelerated: the adapter and the deletion land together so the graph is never empty. 5. Automated last: the copy check is its own task.

- New homes table in `pipeline-cli/src/knowledge/` (kind, home path or CLI, adapter id, id namespace) with the rows of RFC section 1.
- Decision read adapter over `projectAll`: `query` indexes its records; `get`, `related` and `graph` read the catalog directly. Hits carry `layer`, a short excerpt and a citation.
- Delete the `decisions/dec-*.md` entries, `cli-context import decisions` and the `decisions` ingest source. Re-point relations of remaining entries to `DEC-NNNN`.

## Acceptance Criteria

- [ ] #1 `get DEC-0423` returns the catalog record with its layer, with no copied entry (test).
- [ ] #2 A superseded decision shows as superseded at once, without a rebuild, in `get` (test).
- [ ] #3 `query` JSON keeps its shape plus `layer` (test).
- [ ] #4 The graph read used by the desktop app still contains decision nodes (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0070, OQ-1 to OQ-5 resolved 2026-12-24 (DEC-0632 to DEC-0635, DEC-0582); approved by the operator on 2026-12-28. OQ-3 is provisional until Alexander Kline (Product Authority) confirms; OQ-4 until a privacy lawyer reviews it, and no personal-data work is in this task.
- **State on main (2026-12-28).** The tracked store is 486 decision copies and 10 rule copies; `cli-context` has no read adapter for another layer.
