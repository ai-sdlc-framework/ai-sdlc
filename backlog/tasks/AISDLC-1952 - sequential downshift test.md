---
id: AISDLC-1952
title: 'feat(pipeline-cli): a model downshift needs an always-valid non-inferiority test'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-2
  - model-routing
priority: low
dependencies: []
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - pipeline-cli/src/routing/evaluate-cell.ts
  - pipeline-cli/src/usage/route-commands.ts
  - pipeline-cli/src/usage/route-apply.ts
  - spec/schemas/model-routing.v1.schema.json
  - docs/operations/model-routing.md
assumes:
  - RFC-0062
---

## Description

**Problem.** A cell downshifts on a point-rate gap with at least 30 tasks and no interval, and the check can run repeatedly, so the false-downshift rate is unknown.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: routing cheaper on noise costs rework. 2. Deleted: nothing until shadow ends. 3. Simplified: one confidence sequence on the rate difference. 4. Accelerated: same scorecard rows. 5. Automated last: the proposal still needs a decision and a commit.

- Add an always-valid confidence sequence for incumbent rate minus candidate rate; the candidate qualifies when the upper bound is below the margin (default 5 points).
- The false-downshift rate is a config value with a stated default.
- Report both rules; the current rule decides.

## Acceptance Criteria

- [ ] #1 A simulation with equal rates, checked after every task, downshifts no more often than the configured rate.
- [ ] #2 A clearly better candidate qualifies; 30 tasks with a near-margin gap does not.
- [ ] #3 The proposal output is unchanged except for the added shadow result.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Phase 2, routing row and Design Details.
