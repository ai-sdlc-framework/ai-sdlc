---
id: AISDLC-1953
title: 'feat(orchestrator): drift and flood detection use change-point and count tests'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-2
  - detection
priority: low
dependencies:
  - AISDLC-1944
  - AISDLC-1984
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - orchestrator/src/sa-scoring/drift-monitor.ts
  - orchestrator/src/signal-ingestion/significance.ts
  - orchestrator/src/signal-ingestion/pipeline.ts
  - docs/operations/signal-ingestion.md
assumes:
  - RFC-0062
---

## Description

**Problem.** Drift fires on fixed mean and deviation cut-offs, and flood detection applies a Gaussian z-score to counts, compares an hourly count with daily samples, and returns infinity on zero variance.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: both detectors must have a stated false-alarm rate. 2. Deleted: the mismatched window comparison. 3. Simplified: one CUSUM and one count test. 4. Accelerated: same inputs. 5. Automated last: shadow beside the current rules.

- CUSUM or Page-Hinkley on the layer scores of the shadow rows, with a configured false-alarm rate. Do not use `composite_score` of a phase 2a row: its weights are (0, 0), so SA-1 is always 0 and SA-2 never exceeds 0.5. Use the Layer 2 result that every row stores (`score` for SA-1, `overallCoverage` for SA-2), and the Layer 3 result as a second series when a row has one.
- Poisson or negative-binomial test on windows of equal length.
- Both are logged beside the current result, which still decides.

## Acceptance Criteria

- [ ] #1 A step change in the Layer 2 scores of phase 2a fixture rows is found; a noisy stable series is not.
- [ ] #2 A baseline with zero variance gives a finite result.
- [ ] #3 Hourly counts are compared with hourly baseline windows.
- [ ] #4 Decisions filed are unchanged by the shadow.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Phase 2, drift and flood rows.
- Depends on the task that gives drift detection a caller.
- Which score to read was settled with DEC-0797 (2026-12-31); this task only logs, it files no decision.
