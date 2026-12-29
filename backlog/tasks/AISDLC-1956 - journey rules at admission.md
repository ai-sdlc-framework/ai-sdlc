---
id: AISDLC-1956
title: 'feat(orchestrator): admission applies journey accessibility rules to work that targets a journey'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0018
  - journey
  - orchestrator
  - admission
priority: medium
dependencies:
  - AISDLC-1955
references:
  - spec/rfcs/RFC-0018-in-soul-journey-pattern.md
  - orchestrator/src/journey-sa2-router.ts
  - orchestrator/src/journey/metric-snapshot.ts
  - orchestrator/src/admission-composite.ts
  - orchestrator/src/admission-score.ts
  - orchestrator/src/backlog-adapter.ts
  - dogfood/src/cli-admit.ts
  - spec/schemas/work-item.schema.json
  - spec/schemas/metric-snapshot.v1.schema.json
  - spec/schemas/accessibility-audit.v1.schema.json
  - docs/operations/journey-metrics.md
assumes:
  - RFC-0018
dispatchable: false
dispatchableReason: >-
  Waits on Morgan Hirtle (Design) to sign RFC-0018, and on the operator's merge of that sign-off (DEC-0440).
blocked:
  reason: >-
    Waits on Morgan Hirtle (Design) to sign RFC-0018, and on the operator's merge of that sign-off (DEC-0440).
---

## Description

**Problem.** `computeJourneyScopedScores`, the metric snapshot reader and the audit due-date rules have no production caller. `computeAdmissionComposite` has no journey input, so `targetedJourneys` on a work item changes nothing and an overdue accessibility audit never affects admission.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC-0018 sections 5.4 and 6.2 and OQ-6 require these effects at admission. It stands for compliance; the boost has no magnitude yet. 2. Deleted: a journey-level vibe coherence scorer, which nothing defines, and any non-zero boost. 3. Simplified: one optional journey context on the composite. 4. Accelerated: operators see the would-be boost in the admission output before it counts. 5. Automated last: nothing new is scheduled.

- Read `targetedJourneys` from the backlog task in `backlog-adapter.ts` (same names as `work-item.schema.json`).
- In `cli-admit`, load the journeys of the targeted souls, their `MetricSnapshot` and `AccessibilityAudit` resources, the release tags and merges the due-date functions need, and any compliance posture.
- Add an optional journey context to `computeAdmissionComposite`.
- ER5: apply the graduated audit-overdue degradation and its three decisions, and report elevation against the parent floor.
- CK boost: shadow mode only. Report `boosted` and `triggeredBy` in the output; the score does not change. The magnitude waits for the PPA amendment (Product condition 1).
- Emit `journey-metric-stale` for stale snapshots; a stale or missing value never counts.
- soul-alignment (SA-2) stays at soul or variant level.
- Update `journey-metrics.md` to say what admission applies today.

## Acceptance Criteria

- [ ] #1 A work item without `targetedJourneys`, and a journey without `successMetrics`, score exactly as before (conformance test, Product condition 2).
- [ ] #2 A journey audit 45 days overdue lowers ER5 by 25 percent and one 90 days overdue blocks, with the matching decision.
- [ ] #3 A fresh metric past its threshold is reported as `boosted` and leaves the composite score unchanged.
- [ ] #4 A stale snapshot reports `journey-metric-stale` and no boost.
- [ ] #5 An unknown journey reference is reported by name and does not crash admission.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28.
- **Pending review.** Design Authority review of the v0.4.1 Engineering amendment is listed as pending in the RFC.
- **Product conditions (2026-11-24).** The boost is applied in shadow first and its magnitude comes from a PPA amendment.
