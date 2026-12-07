---
id: AISDLC-1504
title: "cli-hierarchy resolves the dispatch board from the git top level, not the current directory"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - fix
dependencies: []
references:
  - pipeline-cli/src/cli/hierarchy.ts
---

## Description

Reported by the arcana-website planner: run from a subdirectory (`advisory/`), `cli-hierarchy unpark-pr 518` said "no landing record for PR #518" although `<repo>/.ai-sdlc/dispatch/landing/518.json` existed. `cli/hierarchy.ts:~634` resolves the default board as `path.resolve('.ai-sdlc/dispatch')` against cwd, so every subcommand misbehaves from a subdirectory.

**Five-step review (requirements first).**
1. Question: the default board is the main checkout's `.ai-sdlc/dispatch`; cwd is never the intent.
2. Delete: the cwd-relative default.
3. Simplify: resolve from the main checkout root (the same resolution `check-repo` / the tick's "main checkout's dispatch board" check uses; `git rev-parse --show-toplevel`, mapped to the main checkout from a linked worktree). An explicit `--board-dir` still wins.
4. Accelerate: none.
5. Automate: Vitest from a subdirectory.

## Context

No knowledge entries matched. Related: the dispatch hooks module currently reports `cli-hierarchy tick: refused; --board-dir is not the main checkout's dispatch board`, which may share this resolution path; check and fix if so.

## Acceptance Criteria
- [ ] #1 With no `--board-dir`, `cli-hierarchy` resolves the board from the main checkout root; run from a subdirectory or a linked worktree, `status` and other subcommands use `<main>/.ai-sdlc/dispatch`.
- [ ] #2 A "no landing record" or missing-board error names the directory searched.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
