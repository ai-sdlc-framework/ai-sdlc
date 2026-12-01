---
id: AISDLC-1465
title: "Delete tmux pane /clear for rotation once module rotation is proven in real runs (DEC-0455 a)"
status: Done
priority: high
labels:
  - pipeline-cli
  - ai-sdlc-plugin
  - hierarchy
dependencies:
  - AISDLC-1464
references:
  - pipeline-cli/src/hierarchy/tmux.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - ai-sdlc-plugin/hooks/hierarchy/planner.ts
  - spec/rfcs/RFC-0058-session-hierarchy-on-mods.md
  - docs/operations/cli-hierarchy.md
---

## Description

DEC-0455 option a (operator, 2026-11-27) restores RFC-0058 for rotation: each session's hooks module rotates itself as code (`handoff write` via `$.process.run`, then `$.command.run({command:'clear'})`, `executor.ts` ~379-411). AISDLC-1107 moved executor clearing to tmux `/clear` typed into the pane after the 2026-10-28 incident, where the failures were model cooperation ("I can't clear my own context") and delivery, not the code-driven clear. DEC-0415 (finish-migration) requires a typed path to be deleted only after its Mods replacement is proven in real runs. AISDLC-1464 adds the rotation log that provides that proof.

**Five-step review (requirements first).**
1. Question: the requirement is "a session over its context threshold is cleared with a handoff written". It is not "dispatch types /clear". The pane path exists only as AISDLC-1107's workaround.
2. Delete: every tmux `send-keys` path used for rotation (typed `/clear`, and any rotate fallback that types), once the evidence gate below holds.
3. Simplify: one rotation path, the module's. When it fails, the log line and a status alert report it; nothing types into the pane.
4. Accelerate: none.
5. Automate: status alert when a session is over threshold with no logged rotation within one tick interval after crossing it.

**Evidence gate (do not start before it holds).** The AISDLC-1464 rotation log shows at least 5 successful module rotations in real runs, covering executor and planner roles, with handoff ok and clear ok and no fallback. The implementer quotes the log lines in the PR body. If the gate fails, stop and return `prUrl: null` with the failing log lines; the planner takes it back to the operator.

## Acceptance Criteria
- [x] #1 PR body quotes at least 5 rotation-log lines (executor and planner) showing module rotations with handoff ok, clear ok, no fallback.
- [x] #2 No rotation code path calls `tmux send-keys`; a vitest case asserts the over-threshold path performs zero `send-keys` calls.
- [x] #3 `cli-hierarchy status` alerts when a session is over its threshold and no rotation was logged within one tick interval after crossing it; tested.
- [x] #4 RFC-0058 interim exceptions for rotation are removed, and `docs/operations/cli-hierarchy.md` describes the single module rotation path.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Deleted the typed /clear that dispatch sent into an executor's tmux pane (clear.ts and tmux.ts sendLine) and the over-context hard restart, which typed /exit. Every rotation is now a rotate request handled by the session's own hooks module, including `cli-hierarchy clear` and the clear after a verdict. `cli-hierarchy status` now alerts when a session over its context threshold logs no rotation within one tick interval (300 s), and RFC-0058 and the operations docs describe the single path. The evidence gate held: the rotation log has 26 real module rotations, executor and planner, all with handoff ok, clear ok and no fallback; the PR body quotes nine of them.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/clear.ts (deleted)
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/clear.test.ts (deleted)
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/tmux.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/dispatch-loop.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/status.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/restart.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/index.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/pr-lifecycle-config.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/cli/hierarchy.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/no-send-keys.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/dispatch-loop.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/dispatch-loop-ephemeral.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/hierarchy/hierarchy.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/pipeline-cli/src/cli/hierarchy.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/spec/rfcs/RFC-0058-session-hierarchy-on-mods.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/docs/operations/cli-hierarchy.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/docs/operations/session-hierarchy.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/backlog/tasks/AISDLC-1465 - delete tmux pane clear for rotation once module rotation is proven.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1465/backlog/completed/ (17 task files: dead clear.ts references removed with backlog-drift fix)

## Design decisions

Two commits: e4e1f7059 (the code and docs change) and b7a4a4ac6 (backlog-drift fixes for 17 completed tasks that referenced clear.ts; the pre-push drift gate blocked the first push until they were fixed). Behaviour changes: (1) The tick never restarts an over-context session any more. When the grace period runs out it files the existing AISDLC-1448 escalation once, and that is all. Because of this, the `handoffProven` loop dependency and `rotationProven` had no remaining use and were removed. (2) The verdict report's clear status is now `rotate-requested` instead of `cleared`. (3) `cli-hierarchy clear` and `tick` no longer accept `--settle-ms`. (4) The tick now records `overSince` in the loop state and drops a rotate request once a later rotations.jsonl line answers it. Items left in place: `.ai-sdlc/pr-lifecycle.yaml` still has the `clear.handshakeCeilingMs` key. Nothing acts on it, but it stays parsed because the yaml key-reader registry needs a reader for every committed key, and the task does not name that governance file. RFC-0058 §Backward Compatibility says the `clear` subcommand is removed once the keystroke path is deleted; I kept it as the thin rotate-request call, because `restart`'s refusal text and the planner command name it. `sendExit` and the exit-dialog answer stay for `down` and an explicit `restart`, since neither is rotation. The orchestrator events type `ExecutorContextCleared` still exists but is no longer emitted.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: removing clear.handshakeCeilingMs from .ai-sdlc/pr-lifecycle.yaml needs a maintainer-named governance change
- declined: removing the cli-hierarchy clear subcommand per RFC-0058 Backward Compatibility is out of this task's scope
