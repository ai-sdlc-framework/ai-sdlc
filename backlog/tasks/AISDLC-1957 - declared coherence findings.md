---
id: AISDLC-1957
title: 'feat(orchestrator): the design coherence rule reports declared findings on pull requests'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0027
  - design
  - orchestrator
  - ci
priority: medium
dependencies:
  - AISDLC-1857
  - AISDLC-1955
references:
  - spec/rfcs/RFC-0027-design-coherence-drift-detection.md
  - orchestrator/src/tessellation/rule-registry.ts
  - reference/src/policy/design-ci.ts
  - .github/workflows/ai-sdlc-gate.yml
assumes:
  - RFC-0027
dispatchable: false
dispatchableReason: >-
  RFC-0027 does not allow Part B to ship before RFC-0018 is Implemented; RFC-0018 still waits on the Design sign-off.
blocked:
  reason: >-
    RFC-0027 does not allow Part B to ship before RFC-0018 is Implemented; RFC-0018 still waits on the Design sign-off.
---

## Description

**Problem.** Nothing compares a soul's design vertex with its Design System Binding. A weaker DSB accessibility standard, an old `authoredAgainst` version or an expired component exception stays silent.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: Product asked for 90 days of shadow data before `k` is set, and that clock starts here. 2. Deleted: static and rendered evidence, and any score effect. 3. Simplified: the existing registry and dispatcher, DID and DSB input only. 4. Accelerated: no evidence tooling is needed. 5. Automated last: the CI step of AISDLC-1955 dispatches this rule too.

- New rule file in `orchestrator/src/tessellation/`: `DesignCoherenceDriftRule`, `declared` class only, with `RuleScanTarget.designCoherence` (section 6.3).
- Parse the `accessibilityAudit` gate standard; no gate means `not-applicable`.
- Every check reports `ran`, `not-run` or `not-applicable`.
- Disabled by default, configured in `.ai-sdlc/design-coherence-config.yaml` with a new schema.
- Route findings to decisions with the severities of section 5.6.
- Compute `coherence` from the declared class and append would-be values for several `k` to a shadow log. `k` is 0.

## Acceptance Criteria

- [ ] #1 Disabled or unconfigured repositories produce no finding.
- [ ] #2 A `WCAG21-AA` gate under a 2.2 AA floor gives `design-coherence-floor-mismatch` at `medium`; no gate gives `not-applicable`.
- [ ] #3 An old `authoredAgainst` gives `version-skew` and an expired exception gives `design-coherence-exception-expired`.
- [ ] #4 Admission scores are unchanged (test), and the shadow log has a would-be value per `k`.
- [ ] #5 `coherence` is null below `minChecksForScore`.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28.
- **Sequencing.** RFC-0027 says Part B cannot ship until RFC-0018 is Implemented.
- **Pending review.** All RFC-0027 open-question answers are Provisional until the Design Authority (and for OQ-5 and OQ-8 the Product Authority) confirms.
