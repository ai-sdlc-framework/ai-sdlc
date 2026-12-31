---
id: AISDLC-1926
title: 'fix(knowledge): a compaction rebuilds the session load ledger before the retrieval'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - plugin
  - knowledge
  - rfc-0053
dependencies: []
priority: medium
assumes: [RFC-0053]
references:
  - spec/rfcs/RFC-0053-just-in-time-context-engine.md
  - ai-sdlc-plugin/hooks/lib/context-surface.js
  - ai-sdlc-plugin/hooks/context-surface.test.mjs
  - ai-sdlc-plugin/.claude-plugin/plugin.json
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/cli/context.ts
---

## Description

**Problem.** `cli-context session-compact` has no caller. The hook returns nothing on `PreCompact`, and on the post-compaction session start it queries with the old ledger, so every entry loaded before the compaction is left out of the reload.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC section C requires entries lost in the summary to be eligible again. 2. Deleted: the `PreCompact` registration, which can do nothing. 3. Simplified: the post-compaction run rebuilds the ledger, then queries. 4. Accelerated: the summary is already read there. 5. Automated last: a failed rebuild still queries.

## Acceptance Criteria

- [x] #1 On `source: compact` the hook runs `session-compact` with the summary before `query` (test).
- [x] #2 An entry absent from the summary is returned again; one present in it is not (test).
- [x] #3 No `PreCompact` entry for the surfacing hook remains in the plugin manifest (test).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0053 Signed Off, section C (session load ledger, compaction).

## Final Summary

## Summary

On a post-compaction session start the surfacing hook now runs `cli-context session-compact` with the summary before the query, so entries the summary lost can be returned again. The `PreCompact` registration is removed, and ledger compaction keeps the rate-capped rows.

## Changes

- ai-sdlc-plugin/.claude-plugin/plugin.json
- ai-sdlc-plugin/plugin.json
- ai-sdlc-plugin/hooks/lib/context-surface.js
- ai-sdlc-plugin/hooks/context-surface.test.mjs
- codex-plugin/hooks/hooks.json
- codex-plugin/hooks/lib/context-surface.js
- pipeline-cli/src/cli/context.ts
- pipeline-cli/src/knowledge/retrieval/ledger.ts
- pipeline-cli/src/knowledge/retrieval/service.ts
- pipeline-cli/src/knowledge/retrieval/freshness.test.ts
- pipeline-cli/src/knowledge/retrieval/retrieval.test.ts

## Design decisions

The draft PR is open. `cli-verify` passed on the final code before the rebase; the rebase onto main brought in only decision-record commits, and the pre-push patch-coverage gate passed afterwards (13/13 lines). The commit scope is `pipeline-cli` because commitlint rejects `knowledge`. The task file in the worktree (`/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1926/backlog/tasks/AISDLC-1926 - rebuild the load ledger after compaction.md`) has an uncommitted status change to In Progress that was there before my edits; I left it for finalize. A profile with neither `compaction` nor `sessionStart` enabled does not rebuild the ledger. RFC-0053 section C still names `PreCompact` as the trigger; I did not edit the RFC.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (5229 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
