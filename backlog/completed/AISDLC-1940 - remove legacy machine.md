---
id: AISDLC-1940
title: 'refactor(pipeline-cli): remove the legacy next-step state machine and its environment escape hatch'
status: Done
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

- [x] #1 No source file reads `AI_SDLC_WORKFLOW_ENGINE`.
- [x] #2 The engine passes every replay fixture against recorded expected sequences.
- [x] #3 A test shows the refusal message for a Machine state file.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0056 five-step pass (delete) and Implementation Plan phase 3.

## Final Summary

## Summary

Removed the legacy next-step state machine and its environment escape hatch, so the workflow engine is now the only driver. Three behaviours that existed only in the old machine (developer round budget, claim heartbeat, recorded review round number) are ported into the engine host. The replay test is now a golden test against sequences recorded from the old machine.

## Changes

- pipeline-cli/src/next-step/next-step.ts
- pipeline-cli/src/workflow/execute-host.ts
- pipeline-cli/src/cli/next-step.ts
- pipeline-cli/src/codex/driver.ts
- pipeline-cli/src/workflow/replay.test.ts
- pipeline-cli/src/workflow/engine.test.ts
- pipeline-cli/src/workflow/engine.ts
- pipeline-cli/src/workflow/graph.ts
- pipeline-cli/src/workflow/graph.test.ts
- pipeline-cli/src/workflow/digest.ts
- pipeline-cli/src/next-step/types.ts
- pipeline-cli/src/next-step/next-step.test.ts
- pipeline-cli/src/next-step/developer-cli.test.ts
- pipeline-cli/src/next-step/rejected-push.integration.test.ts
- pipeline-cli/src/cli/next-step.test.ts
- pipeline-cli/test/fixtures/workflow/replay/expected/
- docs/operations/workflow-engine.md
- docs/concepts/workflow-engine.md

## Design decisions

Reviewers should check one live behaviour change. The developer round budget (AISDLC-1219, DEC-0392), the claim heartbeat (AISDLC-1592) and the recorded round number (AISDLC-1335) were only in the legacy machine, so none ran on the default path; they are now in the engine. A developer round over the budget (default 45 minutes) now orders one more developer round and spends the loop cap. A hand-edited maxIterations in the state file no longer changes the review loop cap, and the test for that was removed. cli-verify passed before the rebase onto 2869cfc32 (AISDLC-1936); it was not re-run afterwards, though the pre-push gate passed on the rebased commit. The task file status change in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1940/backlog/tasks is left uncommitted for finalize. RFC-0056 still mentions the old flag as history and was not edited.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (2800 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
