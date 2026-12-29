---
id: AISDLC-1888
title: 'feat(knowledge): check that no tracked file copies a fact from another home'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - knowledge
  - rfc-0070
  - ci
priority: medium
dependencies:
  - AISDLC-1885
  - AISDLC-1886
assumes: [RFC-0070]
references:
  - spec/rfcs/RFC-0070-one-home-per-fact-knowledge-store-is-the-business-ontology.md
  - pipeline-cli/src/knowledge/scope-check.ts
  - pipeline-cli/src/knowledge/entry.ts
  - pipeline-cli/src/cli/context.ts
  - scripts/check-knowledge-scope.sh
  - scripts/check-knowledge-scope.test.mjs
  - ai-sdlc-plugin/hooks/lib/prompt-rules.js
---

## Description

**Problem.** Once the copies are deleted nothing stops them from returning.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the source check catches every known copy. 2. Deleted: similarity scoring and rule ids. 3. Simplified: extend `knowledge:check`. 4. Accelerated: the homes table gives the layers. 5. Automated last: the text match only reports.

- Blocking: a tracked entry whose `source` names another layer of the homes table. `proof` may cite a decision.
- Report only: a rule sentence found word for word, after normalising, in a layer that is not its home. A pointer line (citing an id) is not a copy.
- Existing violations go in a shrink-only baseline.
- For adopters, `cli-context check` lists such entries and prints the removal command; it deletes nothing.

## Acceptance Criteria

- [ ] #1 A fixture entry with `source: CLAUDE.md` fails; one citing a decision as `proof` passes (test).
- [ ] #2 A repeated sentence is reported with both paths and exit 0 (test).
- [ ] #3 A baseline entry that no longer matches fails until removed (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0070, OQ-1 to OQ-5 resolved 2026-12-24 (DEC-0632 to DEC-0635, DEC-0582); approved by the operator on 2026-12-28. OQ-3 is provisional until Alexander Kline (Product Authority) confirms; OQ-4 until a privacy lawyer reviews it, and no personal-data work is in this task.
- **State on main (2026-12-28).** The tracked store is 486 decision copies and 10 rule copies; `cli-context` has no read adapter for another layer.
