---
id: AISDLC-1862
title: 'feat(orchestrator): the governance report lists dated decision records for research claims'
status: Done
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

- [x] #1 A test shows that the section lists matching records inside the period with id, both dates and a quote equal to the source text.
- [x] #2 A test shows that records outside the period or outside the rule are not listed, including an alarm record that has a ledger, a superseded record and an RFC question with no ledger, and that the count of left-out records is printed.
- [x] #3 A test fails when a signal cluster entry carries any field other than cluster id and signal count.
- [x] #4 A test shows that no model is called.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Rule.** DEC-0736 (planner, 2026-12-29), provisional until Alexander Kline (Product Authority) confirms.
- **Origin.** RFC-0033 section 6.5, approved by the operator on 2026-12-28.
- **Review pending.** DEC-0610 and DEC-0613 are provisional until Alexander Kline (Product Authority) confirms. Customer-level data is out; allowing it later is a class (c) question for the operator.

## Final Summary

## Summary

The governance report has a new `rd` section, included by default, that lists and quotes dated decision records matching the DEC-0736 rule and prints the rule and how many records it left out. Signal clusters allow only cluster id and signal count and read `no data`. Opened as draft PR #4652.

## Changes

- docs/operations/governance-report.md
- orchestrator/src/cli/commands/governance-report.ts
- orchestrator/src/governance-report/generate.ts
- orchestrator/src/governance-report/governance-report.test.ts
- orchestrator/src/governance-report/output.ts
- orchestrator/src/governance-report/research.ts
- orchestrator/src/governance-report/research.test.ts
- orchestrator/src/governance-report/sources.ts
- orchestrator/src/governance-report/types.ts
- pipeline-cli/src/governance-inputs.ts
- reference/src/core/generated-schemas.ts
- spec/schemas/governance-report.v1.schema.json

## Design decisions

cli-verify passed before the rebase, which brought in one new main commit (#4651); it was not re-run afterwards, though the pre-push patch-coverage gate passed (77/77 lines). Record status and ledger presence are read as they are now, so a record withdrawn or superseded after the period is left out of a later run over the same period; the PR body and docs say so. 'Left out' counts records first answered in the period that are not listed; never-answered records are not counted. The backlog task file in the worktree still has an uncommitted status change (To Do to In Progress) that I did not make and did not commit; the pre-push task-move step reported it found nothing to move, so the move to backlog/completed/ is still open.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (2361 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
