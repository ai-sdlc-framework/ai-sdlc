---
id: AISDLC-1784
title: 'fix(pipeline-cli): an evidence ledger stays valid when the quoted code only moves'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - decisions
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/attestation-core/evidence-ledger-core.mjs
  - pipeline-cli/src/decisions/evidence-ledger.test.ts
  - ai-sdlc-plugin/skills/decision-rubric/SKILL.md
  - docs/operations/decision-authority.md
  - spec/schemas/decision-evidence-ledger.v1.schema.json
---

## Description

**Problem.** `checkFactSource` in `evidence-ledger-core.mjs` looks for a file quote only within 5 lines of the recorded line (`QUOTE_LINE_TOLERANCE`). Any commit that adds lines above the quote breaks the ledger although the fact still holds. On 2026-12-26, 5 of 11 open decision ledgers failed this way (DEC-0669, DEC-0670, DEC-0671, DEC-0672, DEC-0681): the quoted code had moved 11 to 15 lines and each claim was still true. Every one needed a new record and its own PR.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the check must prove that the quoted text exists in the named file; the line number only says which copy is meant when there are several. 2. Deleted: the failure for a quote that is unique in its file. 3. Simplified: one rule in the shared core, used by the CLI, the hook and the docs check. 4. Accelerated: no repair PR when code only moves. 5. Automated: nothing new.

- **Unique quote.** A quote that occurs exactly once in the named file passes, whatever its line.
- **Repeated quote.** A quote that occurs more than once must still have a copy within 5 lines of the recorded line, as today.
- **Missing quote.** A quote that is no longer in the file still fails. A missing file still fails.
- **Messages.** The failure text says which case applies: not in the file, or found several times with none near the recorded line.
- **Text.** The decision-rubric skill, `docs/operations/decision-authority.md` and the schema description state the new rule where they state the old one.

## Acceptance Criteria

- [ ] #1 A quote that is unique in its file passes when it moved more than 5 lines (test).
- [ ] #2 A quote that occurs several times fails when no copy is within 5 lines of the recorded line, and passes when one is (tests).
- [ ] #3 A quote that was changed or removed, and a file that is gone, still fail, each with its own message (tests).
- [ ] #4 The CLI, the evidence hook and `scripts/check-rfc-docs.mjs` give the same result, because the rule exists once in the shared core.
- [ ] #5 The skill, the operations page and the schema description state the new rule.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found while repairing the five ledgers above (#4158 to #4162). The operator approved filing this task in the planner session on 2026-12-26.
- **Control.** The quote must still be in the named file, so no unproven fact becomes acceptable; only the position rule changes, and only for a unique quote.
- **Related.** AISDLC-1451 (the evidence ledger and its 5-line rule).
