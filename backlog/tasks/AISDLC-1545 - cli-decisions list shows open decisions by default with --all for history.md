---
id: AISDLC-1545
title: "cli-decisions list shows open decisions by default, --all for history"
status: To Do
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

- [ ] #1 `cli-decisions list` (any `--route`, any `--format`) prints only decisions whose lifecycle is not answered or superseded by default (test).
- [ ] #2 `--all` prints every decision, as today (test).
- [ ] #3 A count line names how many settled decisions were hidden and the flag that shows them.
- [ ] #4 Callers that need every decision (scripts, tests, other commands) pass `--all`; a search of the repository finds none left relying on the old default.

## Context

No knowledge entries matched. Source: request from arcana-website-planner 2026-12-09 (measured on plugin 0.51.0: planner starts at ~72k tokens, ~54k before its first command, +12.5k from Steps 1-3 orientation, +6k from a forced stale-handoff recall). The framework-owned share is about 15k; this is one of four tasks (AISDLC-1544..1547) that cut it.
