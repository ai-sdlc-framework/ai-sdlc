---
id: AISDLC-1496
title: "cli-context ingest stores RFC and task bodies and ingests a directory of docs"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - knowledge
  - rfc-0053
dependencies: []
references:
  - pipeline-cli/src/knowledge/ingest-sources.ts
  - pipeline-cli/src/cli/context.ts
  - docs/operations/knowledge-store.md
---

## Description

Reported by the ai-sdlc-enterprise planner. `--source rfc` stores `body: ''` and a one-line value for each RFC (`ingest-sources.ts:~120-160`; OQ Resolution rows do carry their paragraph). `--source tasks` stores `body: ''` and "id: title [status]" (`ingest-sources.ts:210-232`). There is no `docs/operations` source, and `ingest-sections <file>` (`cli/context.ts:531`) takes a single file. Enterprise ENT-73 loops `ingest-sections` per file until this ships.

**Five-step review (requirements first).**
1. Question: the requirement is "retrieval can match and inject the substance of RFCs, tasks and runbooks, not just their titles".
2. Delete: no new docs source type. A directory form of the existing `ingest-sections` covers `docs/operations`.
3. Simplify: the `rfc` and `tasks` adapters store the markdown body (frontmatter stripped) in `body`. `ingest-sections` accepts a directory and ingests every `*.md` under it, with the same per-file behaviour as today.
4. Accelerate: re-ingest stays idempotent. Unchanged files produce no new entries.
5. Automate: none beyond the existing ingest runs.

## Acceptance Criteria
- [ ] #1 `--source rfc` and `--source tasks` entries carry the document body without frontmatter. Tests cover both.
- [ ] #2 `ingest-sections <dir>` ingests every `*.md` under the directory, recursively, in sorted order. A single file still works. Tests cover both.
- [ ] #3 Re-running either command on unchanged inputs adds no entries.
- [ ] #4 `docs/operations/knowledge-store.md` documents the body ingest and the directory form.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
