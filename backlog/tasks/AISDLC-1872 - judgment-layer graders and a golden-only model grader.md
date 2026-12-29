---
id: AISDLC-1872
title: 'feat(evals): judgment-layer graders and a golden-only model grader'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - evals
  - rfc-0055
priority: low
dependencies:
  - AISDLC-1869
assumes: [RFC-0055, RFC-0049, RFC-0052]
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - reference/src/judgment/catalog/index.ts
  - reference/src/judgment/catalog/ac-coverage.ts
  - pipeline-cli/src/review-staged
---

## Description

**Problem.** Deterministic graders cannot tell whether a diff addresses an acceptance criterion.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the three reviewer verdicts stay the main signal. 2. Deleted: a new model client. 3. Simplified: reuse `dev.ac-coverage` and add only the case-specific closed questions. 4. Accelerated: judgment abstains are recorded, not retried. 5. Automated last: graders report and do not gate.

- Run `dev.ac-coverage` per criterion and the `expect.judgment` yes-no questions of `case.yaml` through the judgment runtime; abstain is shown as unknown, never as pass or fail.
- For cases tagged `golden` only, run the staged review in report-only mode and record its findings.

## Acceptance Criteria

- [ ] #1 With a fake provider, answers appear in the result record; with none configured the grader reports unknown (test).
- [ ] #2 The model grader runs only for `golden` cases (test).
- [ ] #3 No judgment or model grade changes a case from fail to pass (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.
