---
id: AISDLC-1949
title: 'feat(pipeline-cli): expected task cost is estimated from the usage ledger'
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
  - pipeline-cli/src/dispatch/ranking.ts
  - pipeline-cli/src/usage/scorecard-sources.ts
  - pipeline-cli/src/estimation/log-writer.ts
  - orchestrator/src/scheduling/calibration.ts
  - reference/src/usage/types.ts
assumes:
  - RFC-0062
---

## Description

**Problem.** The rank counts every task as cost 1, so critical-path length is a count of tasks. The token EWMA in `scheduling/calibration.ts` averages outliers in and has had no production caller since the subscription ledger was deleted.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the rank needs a cost estimate, the old store does not. 2. Deleted: `CalibrationStore` and its exports. 3. Simplified: one model, fed by the usage ledger that already records tokens per task. 4. Accelerated: no new recording. 5. Automated last: shadow comparison first.

- New module `pipeline-cli/src/estimation/cost-model.ts` (new): log-normal model on the ratio of actual cost to the size midpoint, median and P90, with a Huber-weighted update.
- Fallbacks: size midpoint with no data, 1 with no estimate.
- The rank can use the median as cost. It first runs in shadow: log where the cost-weighted order differs from the count order.
- Delete `orchestrator/src/scheduling/calibration.ts` and its exports.

## Acceptance Criteria

- [ ] #1 A single large outlier moves the median less than it moves a mean (test).
- [ ] #2 Median and P90 are returned for a fixture ledger; both fallbacks are tested.
- [ ] #3 The claim order is unchanged and one shadow line names the first divergence or says identical.
- [ ] #4 `pnpm dark-code:check` passes.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Phase 2, token estimate row and Design Details `c(u)`.
