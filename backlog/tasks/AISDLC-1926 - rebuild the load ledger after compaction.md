---
id: AISDLC-1926
title: 'fix(knowledge): a compaction rebuilds the session load ledger before the retrieval'
status: To Do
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

- [ ] #1 On `source: compact` the hook runs `session-compact` with the summary before `query` (test).
- [ ] #2 An entry absent from the summary is returned again; one present in it is not (test).
- [ ] #3 No `PreCompact` entry for the surfacing hook remains in the plugin manifest (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0053 Signed Off, section C (session load ledger, compaction).
