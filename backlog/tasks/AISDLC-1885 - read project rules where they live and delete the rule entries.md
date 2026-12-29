---
id: AISDLC-1885
title: 'feat(knowledge): read project rules where they live and delete the rule entries'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - knowledge
  - rfc-0070
priority: medium
dependencies:
  - AISDLC-1884
assumes: [RFC-0070]
references:
  - spec/rfcs/RFC-0070-one-home-per-fact-knowledge-store-is-the-business-ontology.md
  - pipeline-cli/src/knowledge/read-seam.ts
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - pipeline-cli/src/cli/context.ts
  - CLAUDE.md
  - .claude/rules
  - .ai-sdlc/knowledge/process
  - .ai-sdlc/knowledge/systems
---

## Description

**Problem.** Ten knowledge entries restate `CLAUDE.md` rules and can drift from them.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: rules already have a home. 2. Deleted: the ten `rule-*.md` entries. 3. Simplified: split files by heading and bullet. 4. Accelerated: reuse the adapter shape. 5. Automated last: no rewrite of rule files.

- Rule read adapter over `CLAUDE.md` and `.claude/rules/*.md`, ids `rule:<file>#<anchor>`.
- Delete the ten entries; re-point anything that names them.

## Acceptance Criteria

- [ ] #1 `query` finds a rule sentence and `get` returns it with file and anchor (test).
- [ ] #2 Anchors stay stable when an unrelated bullet is added (test).
- [ ] #3 `pnpm knowledge:check` passes with the entries removed.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0070, OQ-1 to OQ-5 resolved 2026-12-24 (DEC-0632 to DEC-0635, DEC-0582); approved by the operator on 2026-12-28. OQ-3 is provisional until Alexander Kline (Product Authority) confirms; OQ-4 until a privacy lawyer reviews it, and no personal-data work is in this task.
- **State on main (2026-12-28).** The tracked store is 486 decision copies and 10 rule copies; `cli-context` has no read adapter for another layer.
