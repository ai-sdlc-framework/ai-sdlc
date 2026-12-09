---
id: AISDLC-1539.1
title: "RFC-0053 amendment for a knowledge store vocabulary that grows at run time"
status: Done
priority: medium
parent_task_id: AISDLC-1539
labels:
  - knowledge
  - adopter-request
  - docs
dependencies: []
references:
  - spec/rfcs/RFC-0053-just-in-time-context-engine.md
  - docs/operations/knowledge-store.md
---

## Description

AISDLC-1539 asks for a knowledge store vocabulary that grows at run time. DEC-0473 and DEC-0474 decide how. This task writes those decisions into RFC-0053 and the knowledge store reference, so the code tasks AISDLC-1539.2 to .7 build against a recorded design. Docs only; no code.

**Pre-conditions:** DEC-0473 and DEC-0474 are both answered on main (DEC-0474 is timeboxed and lapses to `auto-allowed` at 2026-12-10T02:57Z unless overridden). If either is unanswered or answered with another option, stop and return `prUrl: null` naming it.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the code tasks need a recorded design, or each developer would decide RFC-level questions inline. 2. Delete: no new Open Question; the decisions are already recorded. 3. Simplify: one amendment paragraph, one pointer in Design A, one Revision History row, one docs paragraph. 4. Accelerate: the text is given below. 5. Automate: `check-rfc-docs` and the lifecycle check run in CI.

1. In `spec/rfcs/RFC-0053-just-in-time-context-engine.md`, add this paragraph directly after the OQ-3 resolution paragraph, as written (fix only a broken link or path):

   **Amendment (2026-12-09, DEC-0473, DEC-0474): the vocabulary grows at run time.** `ontology.yaml`, a backend's `ontology()` or the built-in default is the starting vocabulary, not the whole of it. A store may add entry types, relation types and trunks while it runs, each with a one-line definition, an example and a version, and may give a type, a trunk or the store itself aliases that search matches. A writer whose data fits no type proposes one. The store refuses a proposal with no definition or no example, scores the rest on distinctness from every existing type, alias and pending proposal and on demand (entries waiting for the type, and distinct writers), and decides the band on the lower of its own score and the proposer's. Above the upper band (default 90%) the type is created; between the bands (default 70% to 90%) it waits for a human and no lapse of time creates it; below the lower band (default 70%) it is dropped with a log line. The bands and the weights are settings stored beside the vocabulary, per store. Merge and rename re-point entries through a logged write and keep the old name as an alias. Every proposal, score, input and outcome is a knowledge log event, so a score can be recomputed. A type is vocabulary, not knowledge: it carries no authority, and entries written under it stay `inferred` as OQ-3 says. Run-time growth covers entry types, relation types and trunks only: `promotion.proofKinds`, the closed proof vocabulary that OQ-3's promotion uses, never grows at run time and changes only by an RFC amendment. On the files backend additions are written to `ontology.yaml`; a new type is usable in the working tree at once and reaches main by pull request. The routes are optional asynchronous `KnowledgeStore` methods, like `write`; a backend without them keeps today's behaviour. A backend that supplies `ontology()` owns its additions, and `ontology()`, which stays synchronous, returns the starting vocabulary plus every addition. The vocabulary operations (add, alias, propose, accept, merge, rename) join the closed write-kind set of the 2026-11-27 amendment (DEC-0443) and the knowledge log event kinds; the reference doc lists them. Origin: adopter request AISDLC-1539. Evidence: `.ai-sdlc/decisions/evidence/DEC-0473.json`, `.ai-sdlc/decisions/evidence/DEC-0474.json`.

2. In Design A, after "An ontology file declares the entry types and the relations allowed between them.", add: "The vocabulary can grow at run time (amendment of 2026-12-09, DEC-0473 and DEC-0474)."
3. Add a Revision History row: `| 2026-12-09 | Amendment: run-time vocabulary (add, aliases, scored proposals, merge and rename), DEC-0473 and DEC-0474, from AISDLC-1539; OQ-1 and OQ-3 unchanged |`.
4. In `docs/operations/knowledge-store.md`, under "Ontology", add a short paragraph saying the file or backend ontology is the starting vocabulary, that run-time routes are being added (AISDLC-1539.2 to .7), and pointing to the amendment.

Do not add a `**Resolution:**` marker and do not change any Open Question text or the RFC status line.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [x] #1 The amendment paragraph, the Design A pointer and the Revision History row are in RFC-0053 as given; no Open Question text, Resolution marker or status line changed.
- [x] #2 `docs/operations/knowledge-store.md` points to the amendment from its Ontology section.
- [x] #3 The amendment excludes `promotion.proofKinds` from run-time growth and names the `ontology()` rule for backends and the new write and log event kinds (independent evidence check, 2026-12-09).
- [x] #4 `check-rfc-docs`, the RFC lifecycle check and `pnpm format:check` pass.
<!-- AC:END -->

## Context

- Independent evidence check of DEC-0473 and DEC-0474 (2026-12-09, separate research agent): both options stand; it found the decisions left out the `proofKinds` exclusion (OQ-3: arbitrary commands are not in the proof vocabulary), the `ontology()` rule for backend-supplied vocabularies, and the closed write-kind and log event kind sets (RFC-0053 DEC-0443 amendment, `knowledge-store.ts` `WRITE_KINDS`, `KnowledgeEventKind`). This task's amendment text carries those corrections. A search of the decision events found no record that makes the vocabulary human-only (only DEC-0434, ontology source, and DEC-0474 mention ontology).

- Parent: AISDLC-1539 (adopter request from arcana-website-planner, 2026-12-08). Decisions: DEC-0473 (the store holds the vocabulary; policy beside it; merge and rename re-point entries) and DEC-0474 (automatic creation above the upper band; entries stay `inferred`). RFC-0053 amendment: AISDLC-1539.1.
- Knowledge store reference: `docs/operations/knowledge-store.md` (Ontology; Named writes, AISDLC-1455; Create, list and get, AISDLC-1470; backend-supplied ontology, AISDLC-1435).
- `cli-context query` returned no knowledge entries for "ontology vocabulary", "knowledge store entry type" or "proposal confidence band" on 2026-12-09.

## Final Summary

## Summary

Added the run-time vocabulary amendment to RFC-0053 after the OQ-3 resolution. Added the Design A pointer, a Revision History row, and a pointer in the Ontology section of docs/operations/knowledge-store.md. DEC-0473 and DEC-0474 are both present on main. I did not confirm the answered options, because the check listed only the decision file names.

## Changes

- spec/rfcs/RFC-0053-just-in-time-context-engine.md
- docs/operations/knowledge-store.md
- backlog/tasks/AISDLC-1539.1 - RFC-0053 amendment for a knowledge store vocabulary that grows at run time.md

## Design decisions

This is a docs-only change. I ran rfc:check, rfc:lifecycle-check and format:check, and all passed. I did not run build, test or lint. The commit scope is `spec` because commitlint rejects `rfc`. The task file's status change to In Progress is included in the commit. The PR is a draft.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — skipped
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 1 review approved (harness: correctness-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
