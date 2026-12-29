---
id: AISDLC-1938
title: 'feat(workflow): the engine runs human nodes and the n and quorum(k) join rules'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - workflow
  - rfc-0056
dependencies: []
assumes: [RFC-0056]
references:
  - spec/rfcs/RFC-0056-composable-workflow-graph.md
  - pipeline-cli/src/workflow/engine.ts
  - pipeline-cli/src/workflow/execute-host.ts
  - pipeline-cli/src/workflow/engine.test.ts
  - spec/schemas/workflow.schema.json
  - orchestrator/src/cli/commands/doctor-checks.ts
  - docs/operations/workflow-engine.md
priority: low
dispatchable: true
---

## Description

**Problem.** RFC-0056 defines five node kinds and `expect: all, n, or quorum(k)`. The schema accepts all of them. The engine refuses any `expect` other than `all` and fails on a `human` node with `not supported by the engine yet`, so a document that validates cannot run. The schema description and the doctor message also still say the document is not read at run time.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: both are approved design; removing them from the schema would need a decision. 2. Deleted: the two refusals and the stale text. 3. Simplified: the human node reuses the decision catalog and the existing resume of a saved run. 4 and 5: nothing further.

- `human`: file a decision for the operator, record the pause in the run state, report it to the dispatch tier, and continue from the same node on resume once the decision is answered.
- `expect: n` and `quorum(k)`: the join passes with at least that many returns and fails closed below it. The frozen rule that `expect` cannot be loosened on the default review node is unchanged.
- Correct the schema description and the doctor text.

## Acceptance Criteria

- [ ] #1 A test shows that a run with a human node files one decision, stops, and continues after the answer without repeating earlier nodes.
- [ ] #2 A test shows that `quorum(2)` over three children passes with two returns and fails with one.
- [ ] #3 A test shows that an overlay changing `expect` on the frozen review node is still refused.
- [ ] #4 The golden replay test passes unchanged.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0056 Proposal, node kinds table, and OQ-3 (join rule).
- **Not in this task.** Enforcing `budget`; the RFC does not say what happens when it is exceeded.
