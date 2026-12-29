---
id: AISDLC-1861
title: 'feat(orchestrator): the governance report has scoring and calibration sections'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - orchestrator
  - governance-report
  - rfc-0033
priority: low
dependencies:
  - AISDLC-1860
assumes:
  - RFC-0033
references:
  - spec/rfcs/RFC-0033-governance-reporting-layer.md
  - orchestrator/src/state/store.ts
  - orchestrator/src/signal-ingestion/governance-events.ts
  - orchestrator/src/sa-scoring/revision-proposal.ts
  - pipeline-cli/src/estimation/calibration-writer.ts
  - pipeline-cli/src/deps/snapshot.ts
---

## Description

**Problem.** The first governance report task covers quality and cost. Scoring and calibration, sections 6.1 and 6.4 of RFC-0033, are still assembled by hand.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: both sections are in the approved RFC. 2. Deleted: new logging; the report reads only what is already recorded. 3. Simplified: two more readers with the same source rows. 4. Accelerated: reuse the existing store and record types. 5. Automated: covered by fixtures.

- **Calibration.** Flywheel counts from `did_feedback_events` in the state store, and estimate variance per stage from `_estimates/calibration-YYYY-MM.jsonl`. DID revision proposals come from recorded events.
- **Scoring.** Drift events from the orchestrator event files.
- **Honest gaps.** On 2026-12-28 no code writes a log of admission composites or signal clusters, and proposals are not persisted as far as a code search showed. Where no recorded source exists, list the source as `missing` and show `no data`. Do not add a writer in this task.
- Scores are never changed by the report.

## Acceptance Criteria

- [ ] #1 A test shows flywheel counts and estimate variance for a fixture, limited to the period.
- [ ] #2 A test shows drift events read from event files.
- [ ] #3 A test shows that admission rate, mean composite and top clusters read `no data` with a `missing` source row when nothing records them.
- [ ] #4 A test shows that the state store and event files are unchanged after a run.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0033 sections 6.1 and 6.4, approved by the operator on 2026-12-28.
- **Review pending.** DEC-0610 to DEC-0614 are provisional until Alexander Kline (Product Authority) confirms.
