---
id: AISDLC-1775
title: 'fix(orchestrator): priority labels score by one shared rule that ignores case'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - orchestrator
  - ppa
  - bug
priority: low
dependencies: []
assumes:
  - RFC-0040
references:
  - orchestrator/src/admission-hc.ts
  - orchestrator/src/admission-hc.test.ts
  - orchestrator/src/backlog-adapter.ts
  - orchestrator/src/admission-score.ts
---

## Description

**Problem.** `deriveHcExplicit` in `admission-hc.ts` counts only the exact labels `high`, `P0`, `critical`, `low` and `backlog`. `p0` and `priority:p0` score zero, as if the item had no priority. DEC-0682 settled the rule; no task carries it out.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0682 did that. 2. Deleted: the exact-case comparison. 3. Simplified: one shared rule for both trackers, without configuration. 4. Accelerated: nothing to do. 5. Automated: a table test covers every spelling.

- **Rule (DEC-0682).** Ignoring case, `p0` to `p3`, `priority:pN` and `priority/pN` score 1, 0.5, 0 and -0.5.
- **Words.** `critical` and `high` stay 1, `low` and `backlog` stay -1, and `medium` is 0, so no item scored today changes. The task priority field uses the same values.
- **Several labels.** The highest score wins, as today.

## Acceptance Criteria

- [ ] #1 Every spelling in the rule gives the stated score, in upper and lower case, from a label and from the priority field (table test).
- [ ] #2 Each label that scores today keeps its score (test).
- [ ] #3 An item without a priority label scores 0 (test).
- [ ] #4 The operator documentation of the score lists the rule.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** DEC-0682, RFC-0040 (draft; only its answered first question is used), RFC-0008.
