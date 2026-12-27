---
id: AISDLC-1795
title: 'fix(pipeline-cli): decisions show does not put a counter-argument under another option'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - decisions
  - bug
priority: low
dependencies: []
references:
  - pipeline-cli/src/decisions/decision-support-surface.ts
  - pipeline-cli/src/decisions/decision-support-surface.test.ts
---

## Description

**Problem.** `cli-decisions show` can print a counter-argument beside a recommendation for a different option. `buildDecisionSupportView` in `decisions/decision-support-surface.ts` takes the recommendation from Stage C and the counter-argument from the record. The recorded counter-argument is against `spec.recommendedOptionId`. When Stage C recommends another option, the reader takes the text as the case against that one.

AISDLC-1767 set the rule: a counter-argument is not shown against a recommendation for another option.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the rule of AISDLC-1767 stands. 2. Deleted: nothing. 3. Simplified: one comparison of two option ids. 4. Accelerated: nothing. 5. Automated: nothing.

When the Stage C recommendation names another option than `spec.recommendedOptionId`, the recorded counter-argument is printed with a label that names its option. The Stage C counter-arguments, if any, are printed as the ones for the Stage C recommendation. When the options agree, or Stage C has no recommendation, the output is unchanged.

## Acceptance Criteria

- [ ] #1 With differing options the recorded text carries the id of its own option (test).
- [ ] #2 With matching options or no Stage C recommendation the output is as today (test).
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** A review of AISDLC-1767 noted it; its verdict names the line. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1767.
- **Control.** Display only.
