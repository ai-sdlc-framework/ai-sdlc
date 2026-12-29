---
id: AISDLC-1958
title: 'feat(orchestrator): the design coherence rule reads static and rendered evidence attributed to a soul'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0027
  - design
  - orchestrator
priority: low
dependencies:
  - AISDLC-1957
references:
  - spec/rfcs/RFC-0027-design-coherence-drift-detection.md
  - orchestrator/src/tessellation/rule-registry.ts
  - reference/src/policy/design-ci.ts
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

**Problem.** The rule sees configuration only. It cannot report a contrast, target size or catalog breach on an actual screen, because there is no evidence format and no map from a path to a soul.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: findings need implementation evidence. It stands. 2. Deleted: running browsers or scanners in the framework, and attribution in the DID. 3. Simplified: adopters write evidence files; a glob map in config attributes them. 4. Accelerated: existing tool output is reused. 5. Automated last: no scheduler here.

- New `design-coherence-evidence` schema: check ID, status, surface ID, fidelity, class, details, tool name and exact version, commit ID.
- Evidence without tool, version or commit, with a floating version, or for another commit counts as `not-run`.
- `surfaceAttribution` globs in the config; unmatched findings are `unattributed`, never scored, and counted on every run.
- Fidelity per path and per record, the stricter wins. Ignore inline waivers; central exceptions need a decision ID.
- Principle checks through `ruleRef`; target size checks apply the WCAG exceptions (`checkTouchTargets`).
- `check-not-run` is `warning` on a pull request and `medium` on the default-branch run, reusing an open record; the pull request status says when the accessibility check did not run.

## Acceptance Criteria

- [ ] #1 Evidence without a tool version or commit ID is reported as `not-run`.
- [ ] #2 An unmatched surface is `unattributed` and the count is printed.
- [ ] #3 A record cannot lower its path fidelity.
- [ ] #4 An inline link below the target size is not reported when a WCAG exception applies.
- [ ] #5 Each check has a fixture that fails.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28.
- **Pending review.** All RFC-0027 open-question answers are Provisional until the Design Authority (and for OQ-5 and OQ-8 the Product Authority) confirms.
