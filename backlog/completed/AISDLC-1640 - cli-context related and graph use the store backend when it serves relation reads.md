---
id: AISDLC-1640
title: 'feat(pipeline-cli): cli-context related and graph use the store backend when it serves relation reads'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - pipeline-cli
  - knowledge
  - rfc-0053
priority: medium
dependencies: []
references:
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/knowledge/retrieval/types.ts
  - pipeline-cli/src/knowledge/knowledge-store.ts
  - pipeline-cli/src/cli/context.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-15 the operator opened the desktop app's Knowledge graph on arcana-website and got `cli-context graph is not available on the 'remote' backend: it reads the local retrieval index, which only the 'files' backend serves`. arcana runs `backend: remote` (`@ai-sdlc-enterprise/knowledge-client`, store `arcana`). AISDLC-1539.8 deliberately kept `related` and `graph` to the `files` backend (`assertIndexBackend` in `retrieval/service.ts`) and named "routing `remote` through ENT-82's routes" as the follow-up "once its client ships". ENT-82 has landed (enterprise #344): the Worker serves `GET entries/<id>/related` and `GET graph`, and `RemoteKnowledgeStore`'s client has `related()` and `graph()`. The follow-up was never filed; this is it. The requirement stands. 2. Deleted: the hard `files`-only refusal for a backend that can answer. 3. Simplified: one optional seam on `KnowledgeStore`, not a second retrieval path per backend: optional `related?(id, opts)` and `graph?(selection)` returning the local shapes (`RelatedHit[]`, `DistancedGraph`). `relatedEntries` and `buildDistancedGraph` call the store's method when it exists and the local index when the backend is `files`; any other backend without the method keeps today's refusal naming the backend. 4. Accelerated: none. 5. Automated: tests with a fixture backend that implements the methods and one that does not.

Open source vs enterprise: the seam (an optional method on the open-source `KnowledgeStore`, like the existing optional `localPaths`/`sync`) is open source; the remote implementation is enterprise ENT-84.

## Acceptance Criteria

- [x] #1 `KnowledgeStore` gains optional `related` and `graph` methods whose results use the local shapes (`RelatedHit` with `from`/`direction`/`depth`; `DistancedGraph` with `nodes`, `edges` as `src,type,dst`, `distance`, `beyond`), exported from `@ai-sdlc/pipeline-cli/knowledge` with doc comments stating the mapping a remote implementation follows (remote edge `{from,type,to,depth}` maps to `src,type,dst`).
- [x] #2 `cli-context related` and `cli-context graph` (and the control service's `knowledge.graph`, which uses the same functions) return the backend's answer when the configured backend implements the method (test with a fixture backend registered as `remote`).
- [x] #3 The `files` backend keeps using the local retrieval index; its output is byte-identical to today (existing tests pass unchanged).
- [x] #4 A non-files backend without the method still refuses with a message naming the backend, never an empty result (existing AISDLC-1539.8 AC5 test kept).
- [x] #5 `docs/operations/knowledge-store.md` states which backends serve `related` and `graph` and how a backend module adds them.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "knowledge graph remote backend"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** graph error on the arcana-website project, "which uses the enterprise knowledge store"; operator said "yes file all three".
- **Records.** AISDLC-1539.8 (the refusal and the named follow-up), enterprise ENT-82 (Worker routes and client methods, landed in enterprise #344), enterprise ENT-84 (remote implementation of this seam; needs a published pipeline-cli carrying this task), AISDLC-1641 (app wording for the refusal), DEC-0427 (non-files backends), RFC-0053.

## Final Summary

## Summary

`cli-context related`, `cli-context graph` and the control service's relation calls now use the store backend's optional `related` and `graph` methods when it has them. The `files` backend still reads the local index, and any other backend without the methods still refuses and names itself. Draft PR #3690 is open.

## Changes

- pipeline-cli/src/knowledge/knowledge-store.ts
- pipeline-cli/src/knowledge/retrieval/service.ts
- pipeline-cli/src/knowledge/retrieval/types.ts
- pipeline-cli/src/knowledge/retrieval/relation-backend.test.ts
- pipeline-cli/src/knowledge/read-seam.ts
- pipeline-cli/src/knowledge/index.ts
- pipeline-cli/src/knowledge/package-export.test.ts
- pipeline-cli/src/cli/context.ts
- control-service/src/handlers.ts
- docs/operations/knowledge-store.md
- backlog/tasks/AISDLC-1640 - cli-context related and graph use the store backend when it serves relation reads.md

## Design decisions

The new store methods return promises because a network backend is async, so `relatedEntries`, `buildDistancedGraph` and `buildGraph` are now async. The exported `knowledgeRelated` and `knowledgeGraph` stay synchronous and read only the local index. I added `readKnowledgeRelated` and `readKnowledgeGraph`, which ask the backend, and the control service uses them. `package-export.test.ts` changed only to list the new export names; the other existing tests are unchanged. The fixture-backend tests are in their own file because the backend registry is per process. `pnpm dark-code:check` also passed. `pnpm typecheck` stops in `ai-sdlc-plugin/mods` with `Command "tsc" not found`. The task file's In Progress status is in the commit; it has not been moved to `backlog/completed/`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
