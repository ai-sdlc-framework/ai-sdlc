---
id: AISDLC-1545
title: "cli-decisions list shows open decisions by default, --all for history"
status: Done
priority: medium
labels:
  - fix
  - pipeline-cli
  - decisions
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - ai-sdlc-plugin/commands/planner.md
---

## Description

`cli-decisions list --route design --format table`, run by every planner orientation (Step 3 of `ai-sdlc-plugin/commands/planner.md`), prints every decision on the route. In this repository on 2026-12-09 that was 383 rows: 367 `answered`, 2 `superseded`, 12 `open`. The planner acts only on the open ones; the rest is several thousand tokens of history per orientation.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: orientation needs the decisions still waiting for an answer; answered ones are reachable on demand. 2. Delete: drop answered, superseded and historical-import rows from the default output. 3. Simplify: the default filter is lifecycle not settled; `--all` restores today's output. 4. Accelerate: orientation reads a handful of rows. 5. Automate: a test pins the default filter and `--all`.

## Acceptance Criteria

- [x] #1 `cli-decisions list` (any `--route`, any `--format`) prints only decisions whose lifecycle is not answered or superseded by default (test).
- [x] #2 `--all` prints every decision, as today (test).
- [x] #3 A count line names how many settled decisions were hidden and the flag that shows them.
- [x] #4 Callers that need every decision (scripts, tests, other commands) pass `--all`; a search of the repository finds none left relying on the old default.

## Context

No knowledge entries matched. Source: request from arcana-website-planner 2026-12-09 (measured on plugin 0.51.0: planner starts at ~72k tokens, ~54k before its first command, +12.5k from Steps 1-3 orientation, +6k from a forced stale-handoff recall). The framework-owned share is about 15k; this is one of four tasks (AISDLC-1544..1547) that cut it.

## Final Summary

## Summary

`cli-decisions list` now hides answered and superseded decisions by default, and `--all` shows every decision as before. Table output ends with a count line naming the hidden rows and the flag. JSON output carries a `hiddenSettled` count. The PR is open as a draft.

## Changes

- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions.test.ts
- pipeline-cli/src/cli/decisions-import.test.ts

## Design decisions

I did not run the full `pnpm build && pnpm test` suite. I ran the vitest files `src/cli/decisions.test.ts`, `src/cli/decisions-import.test.ts` and `src/decisions` (176 tests passed in the first two after the fixes), then `tsc --noEmit`, eslint on `decisions.ts` and `decisions.test.ts`, and prettier on all three files. The pre-commit hook also ran prettier and eslint on the staged files. The orchestrator's re-run is the full check.

Two existing tests relied on the old default, so they now pass `--all`: the supersede test in `decisions.test.ts` and the import test in `decisions-import.test.ts`. New tests pin the default filter and `--all`. The count line is checked in table mode.

I searched the repository for callers that depend on the old default and found none. The only code caller is the demo's `cli-decisions list`, which runs before any decision is answered. Docs and `planner.md` keep the plain `list`, which is the intended open-only view. I did not update the docs that call `list` to say it now shows open decisions only.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (* [new branch]      HEAD -> main)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
