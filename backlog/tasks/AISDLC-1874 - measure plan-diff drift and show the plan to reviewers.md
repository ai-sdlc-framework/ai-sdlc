---
id: AISDLC-1874
title: 'feat(pipeline-cli): measure plan-diff drift and show the plan to reviewers'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - rfc-0055
priority: medium
dependencies:
  - AISDLC-1873
assumes: [RFC-0055, RFC-0052]
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - pipeline-cli/src/steps/07-build-review-prompts.ts
  - pipeline-cli/src/steps/08-aggregate-verdicts.ts
  - pipeline-cli/src/usage/scorecard.ts
  - pipeline-cli/src/review-plan
  - spec/schemas/dispatch-verdict.v1.schema.json
  - ai-sdlc-plugin/agents/correctness-reviewer.md
  - ai-sdlc-plugin/agents/code-reviewer.md
---

## Description

**Problem.** Without a comparison of plan and diff, an agent that built something other than what it said goes unnoticed.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: reviewers judge intent, so they need it. 2. Deleted: any blocking on drift. 3. Simplified: two set differences computed by code. 4. Accelerated: no model call. 5. Automated last: report only.

- Step 7 computes `missing`, `extra` and `ratio` from the diff and `## Files` and gives them to every reviewer of the live set.
- A labelled "Developer plan" section follows the acceptance criteria, with the rule that an unplanned file is a major finding unless justified and an `## Out of scope` entry that contradicts an AC is a finding.
- Step 8 records `plan: {accepted, wouldBlock, drift}` in the verdict (schema change) and `planDrift` in the scorecard.
- The staged review planner gets `## Files` and `## Risks` as a risk-map input when it runs.

## Acceptance Criteria

- [ ] #1 Drift numbers are tested for added, missing and matching files; the plan file itself does not count.
- [ ] #2 Review prompts contain the section after the criteria, and are unchanged without a plan (test).
- [ ] #3 A verdict with and without `plan` validates against the schema (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.
