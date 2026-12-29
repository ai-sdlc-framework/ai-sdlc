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

- CUSUM or Page-Hinkley on the shadow scores, with a configured false-alarm rate.
- Poisson or negative-binomial test on windows of equal length.
- Both are logged beside the current result, which still decides.

## Acceptance Criteria

- [ ] #1 A step change in a fixture score series is found; a noisy stable series is not.
- [ ] #2 A baseline with zero variance gives a finite result.
- [ ] #3 Hourly counts are compared with hourly baseline windows.
- [ ] #4 Decisions filed are unchanged by the shadow.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Phase 2, drift and flood rows.
- Depends on the task that gives drift detection a caller.
