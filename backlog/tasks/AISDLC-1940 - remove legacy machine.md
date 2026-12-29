---
id: AISDLC-1940
title: 'refactor(pipeline-cli): remove the legacy next-step state machine and its environment escape hatch'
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
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/workflow/execute-host.ts
  - pipeline-cli/src/cli/next-step.ts
  - pipeline-cli/src/workflow/replay.test.ts
  - docs/operations/workflow-engine.md
  - docs/concepts/workflow-engine.md
priority: medium
dispatchable: true
---

## Description

**Problem.** RFC-0056 deletes the duplicate orchestrators. The engine has been the default since AISDLC-1077 and `docs/operations/workflow-engine.md` says the Machine and `AI_SDLC_WORKFLOW_ENGINE=0` are removed after one release. Many releases have passed and both paths still ship.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: is an escape hatch still needed? Its one-release window is over. 2. Deleted: the `nextStep` driver, the flag and the deprecation warning. 3. Simplified: collaborators the engine host imports stay, moved if that reads better. 4. Accelerated: one path to test. 5. Automated: replay fixtures stay as engine golden tests.

- Remove the Machine driver and the flag; keep the functions `execute-host.ts` imports.
- Turn the replay test into a golden test of the engine's instruction sequences and exit codes.
- A state file begun by the Machine is refused with a message to start with `--fresh`.

## Acceptance Criteria

- [ ] #1 No source file reads `AI_SDLC_WORKFLOW_ENGINE`.
- [ ] #2 The engine passes every replay fixture against recorded expected sequences.
- [ ] #3 A test shows the refusal message for a Machine state file.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0056 five-step pass (delete) and Implementation Plan phase 3.
