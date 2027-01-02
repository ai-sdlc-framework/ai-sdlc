---
id: AISDLC-1924.1
title: 'fix(pipeline-cli): close the review findings left from the Codex path removal'
status: To Do
assignee: []
created_date: '2027-01-02'
labels:
  - pipeline-cli
  - cleanup
  - codex
  - follow-up
priority: low
dependencies:
  - AISDLC-1924
  - AISDLC-1999
references:
  - pipeline-cli/src/runtime/spawners/copilot-harness.ts
  - pipeline-cli/src/usage/replay-codex.ts
  - pipeline-cli/src/cli/execute.test.ts
  - pipeline-cli/src/cli/orchestrator.test.ts
  - pipeline-cli/src/orchestrator/loop.umbrella.test.ts
  - pipeline-cli/README.md
  - docs/operations/copilot-execution-path.md
  - docs/operations/codex-execution-path.md
  - docs/operations/cross-harness-review.md
  - orchestrator/src/runtime/attestations.ts
---

## Description

**Problem.** The reviewers of PR 4659 approved it with minor findings that were not fixed.
`replay-codex.ts` now imports `tryParseJson` from `copilot-harness.ts`, whose fence regex
backtracks polynomially on an unclosed fence followed by a long whitespace run. The deleted
Codex copy had a hardened regex. Some tests and documents also lag behind the removal.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the regex fix and the
lost test assertions are real; the rest is stale text. 2. Deleted: stale references to the
removed spawner. 3. Simplified: one hardened JSON extractor. 4. Accelerated: none. 5.
Automated last: none.

- In `tryParseJson` use the deleted Codex pattern (no `\s*` beside the lazy group) and trim.
- Restore tests with `copilot`: a `--spawner` value reaches the umbrella executor on `start`
  and `tick`; a missing `COPILOT_SPAWN_AGENT_BIN` fails before any worktree or task change;
  `execute <id> --spawner codex` parsed through the command names the driver.
- Remove `--spawner codex` from the `pipeline-cli/README.md` `execute` row and the
  `subprocessCodexSpawnAgent()` mention in `copilot-execution-path.md`.
- Reword the "Needs Codex adapter" rows in `codex-execution-path.md`, use one Codex CLI
  version floor in `cross-harness-review.md`, and fix the backticked prose in
  `attestations.ts`.

## Acceptance Criteria

- [ ] #1 An unclosed fence followed by a long whitespace run is parsed in linear time (test).
- [ ] #2 The three restored test cases exist and pass.
- [ ] #3 No document presents `--spawner codex` or a removed function as usable.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Dependency on AISDLC-1923 removed (planner, 2027-01-02).** AISDLC-1923 is blocked on a paid Codex plan (class c, DEC-0751). No fix in this task runs Codex, so it does not wait for that task. Both edit `docs/operations/codex-execution-path.md`; the later one rebases.
