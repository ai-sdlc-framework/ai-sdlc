---
id: AISDLC-1951
title: 'feat(pipeline-cli): size estimate bias is a probability per bucket'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-2
  - estimation
priority: low
dependencies: []
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - pipeline-cli/src/estimation/bias.ts
  - pipeline-cli/src/cli/estimate.ts
  - pipeline-cli/src/estimation/types.ts
assumes:
  - RFC-0062
---

## Description

**Problem.** T-shirt bias is the arithmetic mean of ordinal bucket misses, which treats buckets as equal steps and gives no uncertainty.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: sizes are ordered categories. 2. Deleted: the arithmetic mean. 3. Simplified: one proportional-odds fit per class. 4. Accelerated: same calibration records. 5. Automated last: shadow beside the current value.

- Fit a proportional-odds model per task class and report probability mass per bucket.
- Keep the existing uncalibrated, warming and calibrated states; below the data threshold report no distribution.
- `cli-estimate` prints the distribution beside the current bias.

## Acceptance Criteria

- [ ] #1 For a fixture biased one bucket low, most mass is on the next bucket up.
- [ ] #2 Probabilities sum to 1.
- [ ] #3 With fewer than 5 pairs no distribution is printed.
- [ ] #4 The chosen estimate does not change.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Phase 2, T-shirt bias row.
- **Not covered.** The same row leaves open whether Stage B of the estimate is run or deleted; this task does not decide it.
