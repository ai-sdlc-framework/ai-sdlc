---
id: AISDLC-1948
title: 'feat(orchestrator): the calibration coefficient carries an interval from recorded feedback'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-2
  - calibration
priority: low
dependencies: []
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - orchestrator/src/calibration.ts
  - orchestrator/src/sa-scoring/feedback-store.ts
  - orchestrator/src/admission-composite.ts
  - dogfood/src/cli-admit.ts
  - dogfood/src/cli-sa-feedback.ts
assumes:
  - RFC-0062
---

## Description

**Problem.** The calibration coefficient is a clamped point ratio with a minimum sample of 1, ignores `override` events, has no interval, and `buildCategoryCoefficients` has no production caller. Admission uses only a hand-set scalar.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one feedback event can move a score by the full range. 2. Deleted: the point-ratio formula once the estimate replaces it. 3. Simplified: one beta-binomial estimate per category. 4. Accelerated: read the feedback store that exists. 5. Automated last: shadow only.

- Replace the formula with beta-binomial shrinkage toward the category prior, count override events, and return the estimate with its 90 percent interval. Keep the 0.7 to 1.3 bounds and the neutral 1.0 with no data.
- The prior strength is one named constant.
- `cli-admit` computes the category coefficient from the feedback store and records it beside the scalar in its result. The scalar still decides.

## Acceptance Criteria

- [ ] #1 No feedback gives 1.0 and an interval that spans the prior.
- [ ] #2 One accept moves the estimate less than twenty accepts, and the interval narrows (test).
- [ ] #3 An override event changes the counts.
- [ ] #4 Admission output shows both values, and the composite score is unchanged.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Phase 2, calibration row; calibration lands first in Phase 2.
