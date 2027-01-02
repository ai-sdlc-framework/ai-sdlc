---
id: AISDLC-1924
title: 'chore(orchestrator): the Codex paths that the driver replaces are deleted'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - orchestrator
  - pipeline-cli
  - cleanup
  - codex
  - rfc-0074
priority: low
dependencies:
  - AISDLC-1920
assumes:
  - RFC-0074
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - orchestrator/src/harness/index.ts
  - orchestrator/src/index.ts
  - pipeline-cli/src/cli/execute.ts
  - pipeline-cli/src/orchestrator/loop.ts
  - pipeline-cli/src/review-staged/probe-spawner.ts
  - scripts/codex-spawn-agent-bridge.mjs
  - docs/operations/cross-harness-review.md
drift_status: flagged
drift_checked: '2027-01-02'
drift_log:
  - date: '2027-01-02'
    type: ref-deleted
    detail: >-
      Referenced file no longer exists:
      orchestrator/src/harness/adapters/codex.ts
    resolution: flagged
  - date: '2027-01-02'
    type: ref-deleted
    detail: >-
      Referenced file no longer exists:
      pipeline-cli/src/runtime/spawners/codex-harness.ts
    resolution: flagged
  - date: '2027-01-02'
    type: dep-resolved
    detail: Dependency AISDLC-1920 has been completed
    resolution: flagged
---

## Description

**Problem.** After the driver there are three ways to run Codex. The adapter of the orchestrator throws "not wired into dispatch yet". `--spawner codex` uses short built-in prompts and has no preflight, so it would stay as a way around the guards.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one guarded way to run a task in Codex is enough. 2. Deleted: the unwired adapter and `--spawner codex`; this task is that step. 3. Simplified: one driver remains. 4. Accelerated: less code to keep in step with Codex. 5. Automated last: nothing.

- Remove `CodexAdapter` and its registration and exports from the orchestrator, after a search shows no caller of `invoke`. If the registry needs an entry for the name `codex`, keep only what is read.
- Remove `--spawner codex` from `execute.ts` and `loop.ts`, with `codex-harness.ts`. The old value gives an error that names the driver.
- The staged review also uses `CODEX_SPAWN_AGENT_BIN` (`probe-spawner.ts`). Keep the bridge script while that has a user, and say so in its header; otherwise delete it too.
- Remove the old path from the documents that name it.

**Not in this task.** The `-codex` reviewer agents, which a Claude Code run uses to ask Codex for a review. They stay.

## Acceptance Criteria

- [ ] #1 `--spawner codex` and the same value in the orchestrator setting fail with a message that names the driver (test).
- [ ] #2 A search finds no "not wired into dispatch yet" and no import of a removed module.
- [ ] #3 The tests of the staged review and of the `-codex` reviewers pass without edits to their expectations.
- [ ] #4 `pnpm dark-code:check` passes without a new baseline entry.
- [ ] #5 The PR body lists the public exports that were removed.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). Step 2 (Delete) of the five-step review in the Proposal. The RFC says "the unwired orchestrator adapter, or the separate bridge, once the new path replaces them".
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
