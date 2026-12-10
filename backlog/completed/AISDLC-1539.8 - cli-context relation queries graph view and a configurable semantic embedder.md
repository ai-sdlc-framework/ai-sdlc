---
id: AISDLC-1539.8
title: "cli-context relation queries, a graph view, and a configurable semantic embedder"
status: Done
priority: medium
labels:
  - feature
  - pipeline-cli
  - knowledge
dependencies: []
parent_task_id: AISDLC-1539
references:
  - pipeline-cli/src/knowledge/retrieval/sqlite-index.ts
  - pipeline-cli/src/knowledge/retrieval/registry.ts
  - pipeline-cli/src/knowledge/retrieval/embedder.ts
  - pipeline-cli/src/cli/context.ts
---

## Description

Requested by arcana-website-planner on 2026-12-09 for arcana doc-25 phase 6, which asks for export on demand (covered by AISDLC-1539.7), a graph view or relation queries, and ranked search.

What this repository has today (checked 2026-12-09):
- **Ranked search exists.** `cli-context query <text>` uses the SQLite retrieval index (`pipeline-cli/src/knowledge/retrieval/sqlite-index.ts`, RFC-0053 OQ-2). It fuses FTS5/BM25 keyword ranking with brute-force vector similarity by reciprocal rank fusion. The request's premise that search is a substring match does not hold for this path.
- **The vectors are not semantic.** The default embedder is `HashedEmbedder` (`embedder.ts`), a hashed bag of words plus character trigrams, offline and deterministic. `createRetrievalIndex` (`registry.ts`) takes any `Embedder` (the structural subset of the RFC-0019 `EmbeddingAdapter`), but no configuration selects one, so every caller gets the hashed embedder.
- **Relation edges exist but are not exposed.** The index stores typed edges (`edges(src, type, dst)`) and `SqliteRetrievalIndex.related(id, depth)` walks them with a recursive CTE. No `cli-context` subcommand calls it, and nothing filters by relation type or renders a graph.
- **Arcana does not use this index.** arcana-website-planner confirmed on 2026-12-09 that arcana runs `backend: remote` (`@ai-sdlc-enterprise/knowledge-client` against the `ai-sdlc-knowledge` Worker on D1, store `arcana`, with an outbox). DEC-0427 lets a non-files backend serve the store. That Worker lives in the enterprise repository, so ranked search, relation queries and a graph over a remote store need Worker endpoints that this repository cannot add.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: adopters need to ask "what is related to X, and how" and to get search results ordered by meaning; both mostly exist inside the index already. 2. Delete: no new store or graph database; reuse the edges table and the `Embedder` contract. 3. Simplify: expose what exists, add one configuration key for the embedder, and render the graph as text formats the docs already display. 4. Accelerate: relation queries answer from the index with no rebuild. 5. Automate: tests pin each subcommand and the embedder selection.

- **Relation queries:** `cli-context related <id> [--depth n] [--type <relation>...] [--direction out|in|both] [--json]` lists related entries with the relation type and depth of each hop. Extend `related()` to return edge types and to filter by type and direction.
- **Graph view:** `cli-context graph [<id> --depth n | --trunk <t> | --type <entry type>] --format mermaid|dot|json` prints the subgraph. No server or UI.
- **Semantic embedder:** a knowledge configuration key selects the embedder (default `local-hashed`, unchanged). Any RFC-0019 adapter already in the repository may be named. `index` records the embedder name and dimensions and refuses a query against an index built with a different embedder, naming the rebuild command.
- **Backends:** state in the PR which backends route `query`, `related` and `graph` through the retrieval index. A backend that cannot answer, including `remote`, prints a clear refusal naming the backend, never an empty result. Do not call or change the enterprise Worker from this task: the Worker endpoints for ranked query, related and graph are enterprise work, filed as enterprise task ENT-82 (2026-12-09). Keep the refusal here; routing `remote` through ENT-82's routes is a follow-up once its client ships. For that follow-up, two facts: the remote edge shape is `{from,type,to,depth}` (maps to local `src,type,dst`), and the remote query cannot match protected entries.
- **Out of scope (operator, class c):** choosing or paying for a hosted embedding provider, or adding a new dependency for one. If no suitable adapter exists in the repository, ship the configuration key with the hashed default and note the gap in the PR; do not add a provider.

## Acceptance Criteria

- [x] #1 `cli-context related <id>` prints related entries with relation type and depth; `--type`, `--direction` and `--depth` filter correctly (tests on a fixture store with supersedes and other relation edges).
- [x] #2 `cli-context graph --format mermaid|dot|json` prints the selected subgraph; the mermaid output renders in the docs site's mermaid block (test on the text shape).
- [x] #3 A configuration key selects the embedder; with it unset, `query` results are byte-identical to today's (test).
- [x] #4 Querying an index built with a different embedder is refused with the rebuild command named (test).
- [x] #5 On a backend that does not serve the retrieval index (the `remote` backend included), `related` and `graph` refuse with a message naming the backend (test).
- [x] #6 `docs/` describes `related`, `graph` and the embedder key, and states that ranked hybrid search is the default.

## Context

`cli-context query` returned no entries for "knowledge graph relation query" on 2026-12-09. Related: AISDLC-1539 (vocabulary that grows at run time; its distinctness scorer moves to vector distance "when the store has vector search"), AISDLC-1539.7 (export), RFC-0053 OQ-2 (retrieval layer), RFC-0019 (embedding adapters), DEC-0427 (non-files backends).

## Final Summary

## Summary

Added `cli-context related` and `cli-context graph` (mermaid, dot and json). Added a `retrieval.embedder` key (default `local-hashed`). The index now records the embedder it was built with, and a query against a different one is refused with `cli-context index` named. Docs updated.

## Changes

- pipeline-cli/src/cli/context.ts
- pipeline-cli/src/knowledge/config.ts
- pipeline-cli/src/knowledge/config.test.ts
- pipeline-cli/src/config-manifest/manifest.ts
- pipeline-cli/src/knowledge/retrieval/embedder.ts
- pipeline-cli/src/knowledge/retrieval/service.ts
- pipeline-cli/src/knowledge/retrieval/sqlite-index.ts
- pipeline-cli/src/knowledge/retrieval/types.ts
- pipeline-cli/src/knowledge/retrieval/retrieval.test.ts
- docs/operations/knowledge-store.md
- backlog/tasks/AISDLC-1539.8 - cli-context relation queries graph view and a configurable semantic embedder.md

## Design decisions

related() is unchanged; the typed walk is a new relatedEdges(). related and graph run only on the files backend and refuse on any other with a message naming it. The refusal test uses a fixture backend registered as 'remote'. query behaves as before on every backend. The embedder key is retrieval.embedder; only local-hashed is accepted, because pipeline-cli cannot reach the orchestrator's openai-text-embedding-3-small adapter, and an unknown name is refused. An index built before this change has no embedder record and is accepted. The full pipeline-cli suite passed (14320 tests), and the pre-push hook reported 100% patch coverage. The task file's status change to In Progress is included in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: routing remote through ENT-82 relation routes is already named as a follow-up in the task description
