---
id: AISDLC-1936
title: 'fix(pipeline-cli): the per-PR spend report reads the usage ledger instead of a ledger nothing writes'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - cost
  - kpi
  - rfc-0054
dependencies:
  - AISDLC-1935
assumes: [RFC-0054]
references:
  - spec/rfcs/RFC-0054-pr-lifecycle-event-driven-dispatch.md
  - pipeline-cli/src/kpi/spend.ts
  - pipeline-cli/src/kpi/spend.test.ts
  - pipeline-cli/src/cli/kpi.ts
  - pipeline-cli/src/usage/report.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - docs/operations/agent-governance-reference.md
priority: medium
dispatchable: true
---

## Description

**Problem.** RFC-0054 OQ-14 requires per-PR, per-rung spend, developer round included, from Phase 1. AISDLC-885 shipped `cli-kpi spend` over `.ai-sdlc/kpi/spend.jsonl`, but only the manual `cli-kpi record-spend` appends to it, so the report and the digest block are empty. `docs/operations/agent-governance-reference.md` says so under `Wiring status`. The RFC-0050 usage ledger already holds every call with role and task.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the measurement stands; a second ledger does not. 2. Deleted: `record-spend`, `recordSpendEvent` and `spend.jsonl`. 3. Simplified: one reader over the usage ledger. 4. Accelerated: history is reported at once. 5. Automated: ingestion already is.

- Build the report from usage records: rung from the `rung:` frontmatter of the record's agent role (a role with none is shown as `unrated`, judgment roles as rung 2), PR and task from the `landing/<pr>.json` records, PR state from their history at the record time.
- Keep the command `cli-kpi spend` and the operator digest block. Report only: no cap.
- Rung-3 outcomes stay in the judgment log; say so in the docs and remove the `Wiring status` paragraph.

## Acceptance Criteria

- [ ] #1 A test with a fixture ledger and landing record shows developer and reviewer tokens for one PR, each with its rung and PR state.
- [ ] #2 A test shows that a record of a role without a rung is listed as `unrated` and counted in the total.
- [ ] #3 A test shows the operator digest block non-empty from the same fixture.
- [ ] #4 `record-spend` and `recordSpendEvent` no longer exist.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0054 OQ-14.
- **Related.** AISDLC-885 (its review ledger records the unwired acceptance criterion), AISDLC-884.
