---
id: AISDLC-1744
title: 'feat(pipeline-cli): decision research records links, option effects and undo cost as checked fields'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - decisions
  - pipeline-cli
  - decision-map
priority: medium
dependencies:
  - AISDLC-1726
references:
  - spec/schemas/decision-evidence-ledger.v1.schema.json
  - pipeline-cli/attestation-core/evidence-ledger-core.mjs
  - pipeline-cli/src/decisions/evidence-ledger.ts
  - pipeline-cli/src/cli/decisions-ledger.ts
  - pipeline-cli/src/cli/decisions.ts
  - ai-sdlc-plugin/skills/decision-rubric/SKILL.md
  - docs/operations/decision-authority.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator approved the decision map mockup on 2026-12-25. The map needs, for each decision, which other decisions it settles or rests on, and for each option what it builds, what it costs to undo and which decisions it changes. Today these exist only as prose in the research draft; the mockup's author wrote all 34 links and 61 effects by hand, and the drafts gave no undo cost for 38 of 56 options and no "what gets built" for 31. The requirement stands. 2. Deleted: no new store and no new command; the fields travel in the evidence ledger beside the draft, written by the same research step. The unused record fields (`spec.dependsOn`, option `dependents`, `subDecisions`) are not used, because a record's opening event is written before the research exists. 3. Simplified: one optional block; a ledger without it stays valid. 4. Accelerated: the check runs inside the existing `cli-decisions evidence check`. 5. Automated: the decision-rubric skill tells the research step to write the block; the check refuses a block with a gap.

**Change.**

1. **Schema.** `decision-evidence-ledger.v1` gets one optional property, `structure`:
   - `situation`: one short paragraph in plain words, a concrete case in which the question comes up.
   - `links`: a list of `{ to, type, basis, quote, note? }`. `to` is a decision id (`DEC-NNNN`). `type` is one of `settles` (an answer here can make that question fall away), `shapes` (an answer here changes that question), `relates`, `rests-on` (this question applies that settled decision). `basis` is `quoted` or `inferred`.
   - `options`: one entry for each option id of the record: `{ id, builds: { text, quote }, undo: { level, text, quote }, effects: [ { kind, target?, text, basis, quote } ] }`. `undo.level` is `easy`, `hard` or `person` (only the operator may choose it). `effects.kind` is `moot`, `changes` or `opens`; `moot` and `changes` need a decision id in `target`.
2. **Check.** When `structure` is present, `evidence check` fails, naming each item, when: a `quote` is not found word for word (white space normalised) in the ledger's `draft`; a `to` or `target` names no decision in the catalog; an option of the record has no entry, or its entry lacks `builds` or `undo`; an entry names an option the record does not have. A ledger without `structure` is checked as today.
3. **Writing it.** `cli-decisions add`, `answer` and `evidence attach` take `--structure <file>` next to `--draft` and store the block in the ledger. `--structure` without `--draft` is refused, because the quotes are checked against the draft.
4. **Reading it.** `showDecisionEvidence` returns the block unchanged.
5. **Skill.** The decision-rubric skill's research step writes `structure.json` beside `draft.md`, and the draft states undo cost and what gets built for every option, so each field has a sentence to quote. An `inferred` item needs a `note` or `text` saying what was inferred.
6. **Docs.** The fields and the check are described where the ledger is described.

**Not in this task.** No display (AISDLC-1745, AISDLC-1746). No backfill of the 143 filed ledgers: a decision without the block is shown as today.

**Reference.** The approved mockup's data shows the shape and real values: `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/decision-map/graph.json` and `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/decision-map/build.mjs` (git-ignored, readable by absolute path from a worktree). Field names in this task win where they differ.

## Acceptance Criteria

- [x] #1 A ledger with a valid `structure` block passes `cli-decisions evidence check`; every one of the 143 ledgers under `.ai-sdlc/decisions/evidence/` gives the same result as before the change.
- [x] #2 The check fails and names the item for each of: a quote not in the draft, an unknown decision id, an option without `builds`, an option without `undo`, an entry for an option the record lacks. One test for each.
- [x] #3 `--structure` on `add`, `answer` and `evidence attach` stores the block; without `--draft` it is refused with a message that says why.
- [x] #4 `showDecisionEvidence` returns the stored block; a test reads one back.
- [x] #5 The skill text names the file, every field and the rule for `inferred`.
- [x] #6 Ledger files written by this code pass `pnpm format:check`.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "Okay, the mockup is approved". Standing requirement, 2026-12-24, for every decision map task: "we need to make sure we aren't removing information we already show. we need to be able to drill into the details of the decision".
- **Order.** First of three: this task, AISDLC-1745 (previews and drill-down), AISDLC-1746 (the map).
- **Dependency on AISDLC-1726.** Order only: both change `pipeline-cli/src/cli/decisions.ts`.
- **Knowledge store.** `cli-context query "decision draft evidence ledger structured fields"` returned no entries on 2026-12-25.
- **Records.** DEC-0468 (the planner answers class a and b questions with a passing ledger), RFC-0066 (control service and desktop app).

## Final Summary

## Summary

The decision evidence ledger now takes an optional `structure` block (situation, links between decisions, and each option's build, undo cost and effects). `evidence check` refuses a block with a gap, `add`, `answer` and `evidence attach` take `--structure`, and `showDecisionEvidence` returns the block. Draft PR #4108 is open.

## Changes

- spec/schemas/decision-evidence-ledger.v1.schema.json
- reference/src/core/generated-schemas.ts
- pipeline-cli/attestation-core/evidence-ledger-core.mjs
- pipeline-cli/attestation-core/evidence-ledger-core.d.mts
- pipeline-cli/src/decisions/evidence-ledger.ts
- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-answer.ts
- pipeline-cli/src/cli/decisions-ledger.ts
- pipeline-cli/src/cli/decisions-evidence.test.ts
- ai-sdlc-plugin/skills/decision-rubric/SKILL.md
- docs/operations/decision-authority.md

## Design decisions

`pnpm dark-code:check` passed, and the pre-push patch coverage was 127/127 lines. AC1: all 180 ledgers in the evidence directory (the task says 143), none with `structure`, give identical results with the old and new checker.

Three limits for reviewers:
- Option coverage is checked only when the record is known. It is skipped for a research-time ledger with no record yet, for the governance gate's RFC scan, and for `--file` on a decision that exists only on origin.
- Options added by a free-text answer need no `structure` entry.
- The `decisions.evidence` response schema in `control-contract` is unchanged, so a client that parses with it drops `structure`. AISDLC-1745 and AISDLC-1746 need to add it.

`npx backlog-drift check` exits 1 locally; the output I inspected showed warnings and info lines, and a search for error markers found none.

/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1744/backlog/tasks/AISDLC-1744 - decision research records links and option effects as fields.md has an uncommitted status change (To Do to In Progress) that I did not make and left out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (3502 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
