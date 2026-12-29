---
id: AISDLC-1930
title: 'fix(ucvg): the drift and resource-limit decisions reach the Decision Catalog'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - ci
  - security
  - rfc-0043
dependencies: []
priority: medium
assumes: [RFC-0043, RFC-0035]
dispatchable: false
dispatchableReason: >-
  The planner first picks how a CI job hands a catalog event to main; the RFC
  does not say, and a write permission on a scheduled job is part of the choice.
references:
  - spec/rfcs/RFC-0043-untrusted-contributor-pr-verification.md
  - .github/workflows/trusted-reviewers-drift.yml
  - .github/workflows/untrusted-pr-gate.yml
  - pipeline-cli/src/pipeline/sandbox-runner.ts
  - docs/operations/untrusted-contributor-pr-verification.md
---

## Description

**Problem.** OQ-1 and OQ-3 route two events to the Decision Catalog. The drift job runs `cli-decisions add` with `contents: read`, so the event file is discarded with the runner. A resource-limit breach raises no decision: `RESOURCE_EXHAUSTED_DECISION_SUMMARY` has no caller, although the runbook says the event is emitted.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: an operator must see drift and repeated breaches. 2. Deleted: `buildResourceBreachComment`, which the status comment replaced. 3. Simplified: one hand-off for both events. 4. Accelerated: the existing `cli-decisions add`. 5. Automated last: no automatic change to the allowlist or the limits.

- Use the route the planner records to carry the event to main.
- Raise the breach decision from the trusted job that reads the report, never from the sandbox job's untrusted output as text.
- Do not raise a second decision while one for the same subject is open.

## Acceptance Criteria

- [ ] #1 A detected drift leaves one open decision readable from main (workflow test of the hand-off).
- [ ] #2 A report with `sandboxStop.outcome: resource-breach` leads to the breach decision; a passing run leads to none (test).
- [ ] #3 A repeated event adds no duplicate (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0043 OQ-1 and OQ-3 resolutions (2026-06-02).
