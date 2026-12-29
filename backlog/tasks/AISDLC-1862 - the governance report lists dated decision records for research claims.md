---
id: AISDLC-1862
title: 'feat(orchestrator): the governance report lists dated decision records for research claims'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - orchestrator
  - governance-report
  - privacy
  - rfc-0033
priority: low
dependencies:
  - AISDLC-1860
assumes:
  - RFC-0033
references:
  - spec/rfcs/RFC-0033-governance-reporting-layer.md
  - pipeline-cli/src/decisions/event-log.ts
  - pipeline-cli/src/decisions/decision-record.ts
  - orchestrator/src/signal-ingestion/clustering-types.ts
---

## Description

**Problem.** A tax or audit reader needs dated evidence of what was uncertain. The decision records hold it, but nothing lists them for a period.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0610 and DEC-0613 did that. 2. Deleted: the written narrative, templates, model calls and any override of the customer field list. 3. Simplified: list and quote records; a person writes the claim. 4. Accelerated: reuse the decision event log reader. 5. Automated: a test fails on any field outside the list.

- **Records (DEC-0610).** For each research-type decision in the period: id, date opened, date answered and a verbatim quote from the record. The rule is DEC-0736: `source` is `rfc-open-question`, the record is answered and not withdrawn or superseded, and `.ai-sdlc/decisions/evidence/<id>.json` exists. The quote is the `summary` field as recorded. The date of the first answer decides the period. The section prints the rule and how many answered records in the period it left out.
- **Signal clusters (DEC-0613).** Cluster id and signal count only, from one fixed list of allowed fields, with no override. No recorded cluster source exists on 2026-12-28, so it reads `no data` until one does.

## Acceptance Criteria

- [ ] #1 A test shows that the section lists matching records inside the period with id, both dates and a quote equal to the source text.
- [ ] #2 A test shows that records outside the period or outside the rule are not listed, including an alarm record that has a ledger, a superseded record and an RFC question with no ledger, and that the count of left-out records is printed.
- [ ] #3 A test fails when a signal cluster entry carries any field other than cluster id and signal count.
- [ ] #4 A test shows that no model is called.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Rule.** DEC-0736 (planner, 2026-12-29), provisional until Alexander Kline (Product Authority) confirms.
- **Origin.** RFC-0033 section 6.5, approved by the operator on 2026-12-28.
- **Review pending.** DEC-0610 and DEC-0613 are provisional until Alexander Kline (Product Authority) confirms. Customer-level data is out; allowing it later is a class (c) question for the operator.
