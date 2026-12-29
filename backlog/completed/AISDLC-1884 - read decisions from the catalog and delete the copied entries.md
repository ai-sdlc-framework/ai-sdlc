---
id: AISDLC-1884
title: 'feat(knowledge): read decisions from the catalog and delete the copied entries'
status: Done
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

- [x] #1 `get DEC-0423` returns the catalog record with its layer, with no copied entry (test).
- [x] #2 A superseded decision shows as superseded at once, without a rebuild, in `get` (test).
- [x] #3 `query` JSON keeps its shape plus `layer` (test).
- [x] #4 The graph read used by the desktop app still contains decision nodes (test).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0070, OQ-1 to OQ-5 resolved 2026-12-24 (DEC-0632 to DEC-0635, DEC-0582); approved by the operator on 2026-12-28. OQ-3 is provisional until Alexander Kline (Product Authority) confirms; OQ-4 until a privacy lawyer reviews it, and no personal-data work is in this task.
- **State on main (2026-12-28).** The tracked store is 486 decision copies and 10 rule copies; `cli-context` has no read adapter for another layer.

## Final Summary

## Summary

Decisions are now read from the catalog at call time, so `get`, `related`, `graph` and the desktop reads show supersession without a rebuild. The 486 copied entries, `cli-context import decisions` and the `decisions` ingest source are deleted, and draft PR 4428 is open.

## Changes

- pipeline-cli/src/knowledge/homes.ts
- pipeline-cli/src/knowledge/layers.ts
- pipeline-cli/src/knowledge/layers.test.ts
- pipeline-cli/src/knowledge/read-seam.ts
- pipeline-cli/src/knowledge/retrieval/service.ts
- pipeline-cli/src/knowledge/retrieval/sqlite-index.ts
- pipeline-cli/src/knowledge/retrieval/types.ts
- pipeline-cli/src/knowledge/retrieval/retrieval.test.ts
- pipeline-cli/src/knowledge/eval/eval.test.ts
- pipeline-cli/src/knowledge/ingest-sources.ts
- pipeline-cli/src/knowledge/ingest-sources.test.ts
- pipeline-cli/src/knowledge/ingest-memory.ts
- pipeline-cli/src/knowledge/human.ts
- pipeline-cli/src/knowledge/human.test.ts
- pipeline-cli/src/knowledge/import-decisions.ts
- pipeline-cli/src/knowledge/import-decisions.test.ts
- pipeline-cli/src/cli/context.ts
- control-contract/src/calls.ts
- desktop-app/src/gallery/sample-api.ts
- docs/operations/knowledge-store.md
- .ai-sdlc/knowledge/decisions/ (486 entries deleted)
- .ai-sdlc/knowledge/process/rule-*.md
- .ai-sdlc/knowledge/systems/rule-*.md
- backlog/tasks/AISDLC-1884 - read decisions from the catalog and delete the copied entries.md

## Design decisions

Verification: the full cli-verify run passed build, tests, gates and lint, and failed only format:check on desktop-app/src/gallery/sample-api.ts. I formatted that file and format:check then passed. Later fixes added `layer` to two test fixtures and removed two deleted paths from the task's references; the final push passed the pre-push hook.

Choices for reviewers: (1) Search, tree and graph list answered decisions, plus those superseded by an answered or superseded one. Open and withdrawn decisions answer `get` only. (2) Catalog query hits carry `excerpt` as well as `layer`. (3) `coverage` no longer requires a `decisions` trunk. (4) `query` still needs `cli-context index` to see a new decision. (5) The 10 rule entries stay, re-pointed to DEC-NNNN.

The task file is committed as In Progress and was not moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (5082 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
