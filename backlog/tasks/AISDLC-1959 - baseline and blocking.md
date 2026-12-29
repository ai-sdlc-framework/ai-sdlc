---
id: AISDLC-1959
title: 'feat(orchestrator): a new accessibility floor regression blocks the pull request against a baseline'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0027
  - design
  - orchestrator
  - ci
priority: low
dependencies:
  - AISDLC-1958
references:
  - spec/rfcs/RFC-0027-design-coherence-drift-detection.md
  - orchestrator/src/tessellation/rule-registry.ts
  - scripts/check-dark-code.mjs
  - .ai-sdlc/dark-code-baseline.json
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

**Problem.** Without a baseline every existing finding would look new, so nothing can block. RFC-0027 has one blocking case: a new attributed finding below the soul's accessibility floor.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one blocking case, deterministic and declared by the adopter. It stands. 2. Deleted: a configurable baseline location and blocking on any other finding. 3. Simplified: one sorted fingerprint file per soul under `.ai-sdlc/`. 4. Accelerated: the dark-code ratchet is a working model. 5. Automated last: a growth check in CI.

- Fingerprints without line numbers; the rule reads the baseline and never writes it.
- Report `new`, `baselined` and `baseline-prune`; a command applies accepted prunes.
- A new floor regression is `high` and fails the pull request.
- Baseline growth fails unless it cites a `design-coherence-baseline-expansion` decision answered by the Design Authority.
- `blocking.accessibilityRegression: false` is honoured only with a decision answered by the Design and Product Authorities.

## Acceptance Criteria

- [ ] #1 A new contrast failure on a baselined surface fails the run; a baselined one does not.
- [ ] #2 A fixed finding gives a prune proposal that shrinks the file when applied.
- [ ] #3 Baseline growth with no decision, or one of another kind, fails.
- [ ] #4 Turning blocking off without both answers has no effect.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28.
- **Not in this task.** Snapshot transport to the scorer, the ER4 cap, the ET expression term and the repair signal.
- **Pending review.** All RFC-0027 open-question answers are Provisional until the Design Authority (and for OQ-5 and OQ-8 the Product Authority) confirms.
