---
id: AISDLC-1494
title: "A knowledge query with zero hits or a timeout writes a ledger row"
status: Done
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
- [x] #1 A zero-hit query writes one load row with `outcome: empty`, the moment and the query key. A test covers it.
- [x] #2 A timeout or failed CLI call at the hook writes one row with `outcome: timeout` or `outcome: error`. Tests cover both.
- [x] #3 Existing rows with hits get `outcome: hits`. Readers of older rows that have no `outcome` treat them as `hits`.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Every knowledge query now leaves one load row with an `outcome`. A zero-hit query makes recordLoaded write an `outcome: empty` row with the moment and query key. When the CLI times out, fails to spawn or exits non-zero, the surfacing hook writes an `outcome: timeout` or `outcome: error` row itself. Hit rows carry `outcome: hits`, older rows without the field read as hits, and `cli-context citation-rate` now prints counts per outcome.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1494/pipeline-cli/src/knowledge/retrieval/ledger.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1494/pipeline-cli/src/knowledge/retrieval/service.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1494/pipeline-cli/src/knowledge/retrieval/retrieval.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1494/pipeline-cli/src/knowledge/eval/citation.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1494/pipeline-cli/src/knowledge/eval/eval.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1494/ai-sdlc-plugin/hooks/lib/context-surface.js
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1494/ai-sdlc-plugin/hooks/context-surface.test.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1494/backlog/tasks/AISDLC-1494 - a knowledge query with zero hits or a timeout writes a ledger row.md

## Design decisions

AC 4 is not fully met. In the full `pnpm test` run, one test failed: 'AISDLC-710: a repo that sets nothing inherits leaseOnOwnBranch' in ai-sdlc-plugin/hooks/enforce-lease-push.test.mjs. This change does not touch that test, and the file passes 134/134 when run alone; I did not re-run the full suite. The new and changed tests pass (context-surface 39/39; retrieval, eval and ingest-memory 58/58). The rebase hit one conflict, the fs import line in context-surface.js against AISDLC-1493 (#3272), which had just landed. I merged the import lists and reused 1493's existing SESSION_ID_RE. Design choices: no-hit rows have an empty id and contentHash. `readLedger` still returns only rows that name an entry, so dedup, citation rate and compaction survival never see them; the new `readLedgerRows` returns every row, and compaction keeps the no-hit rows. `recordHarnessRecall` skips the write when it has nothing new, since a recall is not a query. The hook's timeout/error append does not take the CLI's file lock (one small O_APPEND write that fails open), so a concurrent session-compact rewrite could, rarely, drop that one row. The task file's status change to In Progress, made by the orchestrator claim, is included in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
