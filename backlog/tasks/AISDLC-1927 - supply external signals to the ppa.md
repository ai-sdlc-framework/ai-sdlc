---
id: AISDLC-1927
title: 'feat(orchestrator): a configured external signal export reaches the priority score'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - orchestrator
  - knowledge
  - rfc-0053
dependencies: []
priority: low
assumes: [RFC-0053, RFC-0008]
dispatchable: false
dispatchableReason: >-
  The planner first names the priority path that consumes the signals: the only
  caller of computePriority is the watch loop, and triage uses the admission composite.
references:
  - spec/rfcs/RFC-0053-just-in-time-context-engine.md
  - orchestrator/src/external-signals.ts
  - orchestrator/src/priority.ts
  - orchestrator/src/watch.ts
  - orchestrator/src/admission-composite.ts
  - orchestrator/src/external-signals.test.ts
---

## Description

**Problem.** `computePriority` accepts external signals and a CSV adapter exists, but no caller passes any, so an adopter cannot supply them.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: phase 4 says signals flow into the priority score as inputs. 2. Deleted: per-source adapters, which are the adopter's. 3. Simplified: one optional file path read by the existing CSV adapter. 4. Accelerated: the existing uplift. 5. Automated last: signals are inputs only.

## Acceptance Criteria

- [ ] #1 With a configured fixture export, the named priority path returns a higher score for the signalled item (test).
- [ ] #2 With none configured the score is unchanged (test).
- [ ] #3 An unreadable file is reported and changes no score (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0053 Signed Off, human surface and phase 4; Product note of 2026-11-25: inputs only.
