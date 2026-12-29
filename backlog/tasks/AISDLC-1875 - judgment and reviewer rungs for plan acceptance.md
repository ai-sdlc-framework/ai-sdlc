---
id: AISDLC-1875
title: 'feat(pipeline-cli): judgment and reviewer rungs for plan acceptance'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - plugin
  - rfc-0055
priority: medium
dependencies:
  - AISDLC-1873
assumes: [RFC-0055, RFC-0049]
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - reference/src/judgment/catalog/index.ts
  - ai-sdlc-plugin/commands/execute.md
  - ai-sdlc-plugin/agents/developer.md
---

## Description

**Problem.** A plan the deterministic checks cannot accept has no next step, and accepting it by default would make the gate advisory (OQ-3).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: abstain must not mean accept. 2. Deleted: a person in the routine path. 3. Simplified: two more rungs behind the same `accept` command. 4. Accelerated: the judgment rung avoids a model call when configured. 5. Automated last: the planner sees only a second reject.

- Rung 2: two judgments, "implementable from alone?" and "does the plan cover AC n?"; act accepts or rejects, abstain falls through.
- Rung 3: a Sonnet reviewer subagent with a pinned model, distinct from the developer. First reject blocks and allows one rewrite; a second reject goes to the planner through the board, never `AskUserQuestion`.
- The sentinel records `by: deterministic | judgment | reviewer | planner`.
- Only a rung 1 failure that is about plan content falls through; a missing heading stays a plain reject.

## Acceptance Criteria

- [ ] #1 Fake provider and fake reviewer tests cover act, abstain, first reject, second reject and each `by` value.
- [ ] #2 With no provider the path goes from rung 1 to rung 3 (test).
- [ ] #3 No path in this task asks the operator (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.
