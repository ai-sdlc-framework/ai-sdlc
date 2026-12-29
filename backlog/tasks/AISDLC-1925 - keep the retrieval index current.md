---
id: AISDLC-1925
title: 'fix(knowledge): the files backend keeps its retrieval index current so surfacing returns entries'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - knowledge
  - rfc-0053
dependencies: []
priority: high
assumes: [RFC-0053, RFC-0070]
references:
  - spec/rfcs/RFC-0053-just-in-time-context-engine.md
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/knowledge/retrieval/sqlite-index.ts
  - pipeline-cli/src/cli/context.ts
  - ai-sdlc-plugin/hooks/lib/context-surface.js
  - pipeline-cli/src/knowledge/retrieval/retrieval.test.ts
---

## Description

**Problem.** Surfacing injects nothing. On 2026-12-29 the session ledgers of this repository held over 22,000 load rows and none with a token count above zero. `.ai-sdlc/context-index.db` in the main checkout was dated 2026-12-10 and held 0 entries; after `cli-context index` on a copy, the same query returned entries. Only the `index` command and a remote backend's sync rebuild the index, so the `files` backend never does.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a retrieval layer that needs a manual step is not surfacing. 2. Deleted: a schedule or daemon. 3. Simplified: compare the index with what it indexes and rebuild when behind. 4. Accelerated: the rebuild stays outside the hook deadline. 5. Automated last: a failed rebuild is reported and blocks nothing.

- Detect a missing, empty or older index and rebuild it, detached from the hook.
- A worktree without its own index is covered the same way.
- `cli-context` and `doctor` say when the index is behind.

## Acceptance Criteria

- [ ] #1 After an entry is added on the `files` backend, a later query returns it with no manual command (test).
- [ ] #2 With no index file, the first session-start run starts a rebuild and returns inside the hook deadline (test).
- [ ] #3 An up-to-date index is not rebuilt (test).
- [ ] #4 The PR body shows non-empty hits from this repository.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0053 Signed Off, sections B and C. Gap found by audit; no open task covers it.
- **Related.** AISDLC-1886 edits the same retrieval service.
