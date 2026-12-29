---
id: AISDLC-1960
title: 'feat(orchestrator): expensive work ranks lower when the pipeline budget runs short'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - orchestrator
  - ppa
  - cost-governance
  - rfc-0032
priority: low
dependencies: []
assumes:
  - RFC-0032
references:
  - spec/rfcs/RFC-0032-cost-governance-seam.md
  - orchestrator/src/admission-composite.ts
  - orchestrator/src/admission-score.ts
  - orchestrator/src/cost-tracker.ts
  - orchestrator/src/defaults.ts
  - spec/schemas/pipeline.schema.json
  - dogfood/src/cli-admit.ts
  - docs/api-reference/priority.md
blocked:
  reason: 'RFC-0032 does not say how a single work item is estimated, what happens with no estimate or budget, or what happens over budget while no ER6 gate exists. The planner settles these before dispatch.'
---

## Description

**Problem.** Two items that both fit the budget score the same, whether one costs ten times the other or not. RFC-0032 adds a multiplier, `ER_cost_effort`, that lowers the score of work that takes a large share of the remaining budget.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: today only `cli-admit`, run by hand, uses the score, and no pipeline configuration in this repository has a budget. The operator approved the RFC, and DEC-0605 keeps this modifier. 2. Deleted: the burst request, its approvals and escalation (DEC-0605 to DEC-0609), and the per-shard path, since no shard budgets exist (DEC-0606). 3. Simplified: one pure function and one extra field in the output. 4. Accelerated: reuse the price table and the cost ledger. 5. Automated last: nothing sorts or dispatches on the new figure.

- **New file `orchestrator/src/admission-cost.ts`.** Given the estimated cost and the remaining budget: up to 30 percent of the remainder gives 1.0, up to 70 percent gives 0.8, up to 100 percent gives 0.5 (RFC section 5.1).
- **Single-product budget (section 5.3).** Remaining is `costPolicy.budget.amount` of the pipeline minus the spend recorded by `CostTracker` in the budget period.
- **Estimate.** Sum over stages of estimated tokens times the price of the stage model. Stage `estimatedTokens` is the same for every item, so it cannot change the order of items; the source of a per-item estimate must be settled first.
- **Output.** The admission result gives the composite, the modifier with its band, and the adjusted composite (`composite x modifier`). The `composite` field and the admission thresholds do not change.
- Document it in `priority.md`.

## Acceptance Criteria

- [ ] #1 A table test covers the three bands and their exact edges (30, 70 and 100 percent).
- [ ] #2 A test shows that the adjusted composite is the composite times the modifier and that `composite` and `admitted` are unchanged.
- [ ] #3 A test shows the result for a pipeline without a budget and for an item without an estimate, as settled before dispatch, with a stated reason in the output.
- [ ] #4 A test shows the result when the estimate is above the remaining budget, as settled before dispatch.
- [ ] #5 `priority.md` describes the modifier and its inputs.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0032 sections 5.1 to 5.3, approved by the operator on 2026-12-28.
- **Review pending.** DEC-0605 to DEC-0609 are provisional until Alexander Kline (Product, RFC author) reviews.
- **Facts checked on 2026-12-28.** No code computes `ER_cost_effort`, and no ER6 cost gate exists. `HC_cost` (RFC-0009) is a separate, opt-in lever in `pipeline-cli/src/orchestrator/hc-cost.ts` and is not changed here.
