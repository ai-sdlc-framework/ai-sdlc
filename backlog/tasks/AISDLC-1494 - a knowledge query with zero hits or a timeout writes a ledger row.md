---
id: AISDLC-1494
title: "A knowledge query with zero hits or a timeout writes a ledger row"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - knowledge
  - rfc-0053
dependencies: []
references:
  - ai-sdlc-plugin/hooks/lib/context-surface.js
  - pipeline-cli/src/knowledge/retrieval/ledger.ts
  - pipeline-cli/src/knowledge/retrieval/service.ts
---

## Description

Reported by the ai-sdlc-enterprise planner, whose live end-to-end check (ENT-74) must tell "queried, nothing found" apart from "never queried".

On main, a timeout or spawn error returns null (`lib/context-surface.js:161-163`), as do a non-zero exit (164-169) and zero hits (171). `recordLoaded` returns early on `hits.length === 0` (`retrieval/ledger.ts:148`). So no load row is written. `ensureLedger` may still create the session file with premark rows only (`retrieval/service.ts:~66`).

**Five-step review (requirements first).**
1. Question: the requirement is "every query attempt leaves one ledger row saying what happened".
2. Delete: no separate log file.
3. Simplify: the same load row, with an `outcome` field: `hits`, `empty`, `timeout` or `error`. For `empty`, `recordLoaded` writes the row instead of returning early. For a timeout or error the hook records the row itself, because the CLI never returned.
4. Accelerate: `cli-context` ledger reports count the outcomes.
5. Automate: written on every query.

## Acceptance Criteria
- [ ] #1 A zero-hit query writes one load row with `outcome: empty`, the moment and the query key. A test covers it.
- [ ] #2 A timeout or failed CLI call at the hook writes one row with `outcome: timeout` or `outcome: error`. Tests cover both.
- [ ] #3 Existing rows with hits get `outcome: hits`. Readers of older rows that have no `outcome` treat them as `hits`.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
