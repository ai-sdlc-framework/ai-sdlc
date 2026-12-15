---
id: AISDLC-1628
title: 'feat(context): seed the knowledge store from the decision catalog and project rules'
status: In Progress
assignee: []
created_date: '2026-12-15'
labels:
  - knowledge
  - rfc-0053
  - desktop-app
priority: medium
dependencies: []
references:
  - pipeline-cli/src/knowledge/entry.ts
  - .ai-sdlc/knowledge/ontology.yaml
  - pipeline-cli/src/cli/context.ts
  - CLAUDE.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked (2026-12-15) for the desktop Knowledge page to show a graph of the knowledge store you can browse, and chose to seed the store so the graph has real content. This repository's store holds no entries (`.ai-sdlc/knowledge/` has only `ontology.yaml`; the index has 0 entries and 0 edges), so the view would show nothing. Adopter stores start empty the same way. 2. Deleted: hand-writing hundreds of entries; the decision catalog already holds each decision, its answer and its supersession. 3. Simplified: one import from the catalog, idempotent by decision id; a small hand-captured set for project rules only. 4. Accelerated: none. 5. Automated: the import is a `cli-context` subcommand any adopter can run, not a one-off script.

**Change.**
- **Import from the catalog.** A `cli-context` subcommand (for example `cli-context import decisions`) writes one entry per decision that is answered and not superseded: trunk `decisions`, type `decision`, value = the decision summary and chosen option in one sentence, `proof` = the decision id (proof kind `decision-id`), authority `inferred`, confidence at most 0.85, a `reverify` note, `source` naming the catalog. A decision superseded by another becomes a `supersedes` edge from the newer entry to the older, and the older entry is marked superseded. Re-running it changes nothing when the catalog has not changed (entry id derived from the decision id). It writes through the existing store writer and validator without changing `knowledge-store.ts`; it adds no new entry fields and no vocabulary.
- **Project rules.** Using the capture flow (`ai-sdlc:context-capture`), capture the always-on rules in `CLAUDE.md` as `constraint` or `procedure` entries in the `process` and `systems` trunks (for example: rebase never merge main; merges only through `cli-merge-if-eligible`; CHANGELOG owned by release-please; Pattern C parent tree read-only), each with `depends_on` or `supports` edges to the decision entries it cites.
- **Run it here** and commit the resulting entries, so this repository's store and index have content; rebuild the index with `cli-context index`.

Out of scope: the desktop graph view itself (filed separately after the operator approves its mockup); new relation types or trunks.

## Acceptance Criteria

- [ ] #1 Unit tests: the import writes one valid entry per answered, non-superseded decision; a superseded decision yields a `supersedes` edge and a superseded entry; a second run writes nothing (fixture catalog).
- [ ] #2 `cli-context validate` passes on the committed store; every imported entry has authority `inferred`, confidence at most 0.85 and a `reverify` note.
- [ ] #3 The PR body pastes the counts: entries by trunk and type, and edges by relation type, from `cli-context graph --format json` or an equivalent count.
- [ ] #4 At least one `supersedes` and one `depends_on` edge exist in this repository's store, and `cli-context related <a rule entry id>` lists the decisions it cites (output in the PR body).
- [ ] #5 `pnpm dark-code:check` passes (the import is reached from the `cli-context` command).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query` returns no entries for any text on 2026-12-15: the store is empty, which is the reason for this task.
- **Operator, 2026-12-15:** "for the knowledge page, we should show a knowledge graph of the knowledge tree that you can browse graphically"; chose "Mockup + seed the store".
- **Model.** `pipeline-cli/src/knowledge/entry.ts` (entry fields; agent-written entries capped at `inferred` and 0.85 with `reverify`); `.ai-sdlc/knowledge/ontology.yaml` (trunks, types, relations `supports | contradicts | supersedes | depends_on`, proof kinds).
- **Related.** RFC-0053 (knowledge store), AISDLC-1539 (vocabulary and graph seams), RFC-0066 (desktop Knowledge view).
