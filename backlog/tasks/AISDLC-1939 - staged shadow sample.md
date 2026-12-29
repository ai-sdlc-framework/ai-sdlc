---
id: AISDLC-1939
title: 'feat(workflow): the staged shadow review honours a sample of one pull request in N'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - workflow
  - review
  - rfc-0056
dependencies: []
assumes: [RFC-0056]
references:
  - spec/rfcs/RFC-0056-composable-workflow-graph.md
  - pipeline-cli/src/workflow/execute-host.ts
  - pipeline-cli/src/workflow/graph.ts
  - pipeline-cli/src/next-step/staged-round.ts
  - pipeline-cli/src/workflow/execute-host.test.ts
  - docs/operations/workflow-engine.md
priority: low
dispatchable: true
---

## Description

**Problem.** RFC-0056 OQ-1 resolves that the staged review is a non-gating node with `sample: 1/N` (default 1), so an adopter can bound its spend. The engine honours `sample` on non-gating agent nodes, but the default document has no staged node: the staged review runs inside the `plan` step, where the only knob is on or off through `lenses`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the OQ-1 knob stands. 2. Deleted: nothing. 3. Simplified: read `sample` from the plan node's `with` block and reuse `sampleDivisor` and the engine's sample key; do not restructure the staged pipeline into nodes. 4 and 5: nothing further.

- With `plan.with.stagedSample: 1/N` the staged review runs only when the sample key is a multiple of N; a skip is written to the comparison ledger.
- Default 1. The knob never affects a run where the staged verdict gates.

## Acceptance Criteria

- [ ] #1 A test shows that with `1/3` the staged review runs for key 6 and is skipped and ledgered for key 7.
- [ ] #2 A test shows that without the knob the instruction sequence is unchanged (golden replay passes).
- [ ] #3 A test shows that the normal reviewer set runs whether or not staged is skipped.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0056 OQ-1.
- **Related.** AISDLC-679 (open) owns the comparison window and the switch decision; it does not cover sampling.
