---
id: AISDLC-1514
title: "Dispatch host module pins --board-dir and --work-dir to the project instead of inheriting the session's working directory"
status: In Progress
priority: high
labels:
  - ai-sdlc-plugin
  - hierarchy
  - fix
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/hierarchy/dispatch-caller.ts
---

## Description

The ai-sdlc dispatch tick was refused for about 68 hours (2026-12-03T20:53Z to 2026-12-06T17:10Z) with `cli-hierarchy tick: refused; --board-dir is not the main checkout's dispatch board`. Root cause: at 2026-12-03T20:02:27Z the dispatch session ran a Bash call starting `cd .worktrees/aisdlc-1499 && ...`. Claude Code keeps a `cd` inside the project, so every later `$.process.run` child of the hooks module started in that worktree. The module passes no `--board-dir` (`hooks.json` gives the module no options, so `state.boardDir` is undefined and `boardArgs` returns `[]`, `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts:207`). The CLI then defaults to `path.resolve('.ai-sdlc/dispatch')` (`pipeline-cli/src/cli/hierarchy.ts:~634`), which is the worktree's board, and `checkDispatchCaller` refuses it (`pipeline-cli/src/hierarchy/dispatch-caller.ts:149`). The message blames a flag that was never passed. Reconcile, sweep and wake from the module were all down with it. The interim fix was restarting the dispatch session.

**Five-step review (requirements first).**
1. Question: the requirement is that the host's ticks always act on the main checkout's board. Nothing requires the tick to follow the session's working directory.
2. Delete: the dependence on the session cwd. Drop the implicit cwd default for every module-driven CLI call.
3. Simplify: the module resolves the board once (`resolveBoardDir(run, state.boardDir, state.projectDir)`, i.e. `CLAUDE_PROJECT_DIR/.ai-sdlc/dispatch`) and passes an absolute `--board-dir` and, where the CLI checks it, `--work-dir <projectDir>` on every `runCli` call (tick and the others in `dispatch.ts`, about 288, 443, 514, 570, 580, 796, 895, 907). When the refusal at `dispatch-caller.ts:149` comes from a defaulted board, it says the board was taken from the working directory `<cwd>` and names the trusted board.
4. Accelerate: when the module records `failing` for the same refusal on N consecutive ticks, it sends one line to the planner (the hold-reporting rule: a blocker is reported, pane text is not a report).
5. Automate: tests in the plugin's hierarchy module tests with the session cwd set to a linked worktree; Vitest for the new refusal wording.

## Context

No knowledge entries matched (`cli-context query "dispatch board cwd worktree refused"`). Diagnosed 2026-12-06 from the dispatch transcript `02d41a11-ba9d-445e-b1a7-c10dbe39e958.jsonl`. Related: the flow-KPI RFC draft in PR #3299, its first open question (operator-dispatch is described as model-less but has a model and acted on conversation, which is how the `cd` happened; that is that RFC's to settle, not this task's).

## Acceptance Criteria
- [ ] #1 Every CLI call the dispatch hooks module makes passes an absolute `--board-dir` resolved from the project directory, and tick also passes `--work-dir`.
- [ ] #2 With the session cwd inside `.worktrees/<id>`, a module tick succeeds against the main checkout's board (test).
- [ ] #3 A refusal caused by a defaulted board names the cwd it was taken from and the trusted board.
- [ ] #4 After 3 consecutive identical tick refusals the module sends the planner one line naming the refusal, once per episode.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
