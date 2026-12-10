---
id: AISDLC-1546
title: "Planner orientation is one budgeted cli-hierarchy orient call"
status: In Progress
priority: medium
labels:
  - feature
  - pipeline-cli
  - hierarchy
dependencies:
  - AISDLC-1545
references:
  - ai-sdlc-plugin/commands/planner.md
  - pipeline-cli/src/hierarchy/handoff.ts
  - docs/operations/cli-hierarchy.md
---

## Description

`/ai-sdlc:planner` runs `handoff read`, then Steps 2-3: `status`, `brief-status`, `cli-dispatch peek`, `cli-decisions list --route design`, `operator-digest` and `digest-status`. Measured on 2026-12-09 these added about 12.5k tokens; in this repository the same run printed 67k characters. Much repeats `handoff read` (roster, board, open decisions), and most lines need no action: every open PR, `brief-status` rows for long-stale briefs, BUDGET, webhook, scheduler, gh-call and slow-span lines when healthy. The command text itself (`ai-sdlc-plugin/commands/planner.md`) is about 2.5k tokens, much of it the plugin-root preamble and the filing and rotation reference.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: orientation must show what needs the planner now (held-for-planner PRs, unhealthy parts, open decisions, pending asks) and where to look for the rest. 2. Delete: drop healthy-state lines and everything `handoff read` already prints. 3. Simplify: one command, `cli-hierarchy orient --role planner`, replaces Steps 2-3; counts replace lists except for items needing action. 4. Accelerate: one call, a fixed budget. 5. Automate: a test pins the budget and the always-shown items.

- `orient --role planner`: one-line roster and board counts; every held-for-planner line; open PR count with only the PRs needing action; health lines (scheduler, dispatch module, webhook, budget, executors finished-not-stopped) only when unhealthy; open decision count plus open design decisions (AISDLC-1545 filter); digest status; brief count with work outstanding. Nothing that `handoff read` prints.
- Output stays under 8,000 characters (about 2k tokens) on this repository's board; when over, it truncates the lowest-priority section and says which, never a held-for-planner line.
- `planner.md` Steps 2-3 become the one call. Move the filing and rotation reference into `docs/operations/cli-hierarchy.md` behind a pointer; keep the Open Questions rule, the prompt-rules block and the decision-authority section in the command.

## Acceptance Criteria

- [ ] #1 `cli-hierarchy orient --role planner` exists and prints the sections above (test with a fixture board).
- [ ] #2 A held-for-planner PR, a stalled scheduler, a failing dispatch module and a finished-not-stopped executor each appear; healthy ones print nothing (test).
- [ ] #3 Output is at most 8,000 characters on a fixture with 400 decisions, 50 briefs and 20 open PRs, and never drops a held-for-planner line (test).
- [ ] #4 `planner.md` runs `handoff read` and `orient` only; its text is at least 40% shorter; `planner.test.mjs` is updated.
- [ ] #5 `docs/operations/cli-hierarchy.md` holds the moved filing and rotation reference.

## Context

No knowledge entries matched. Source: request from arcana-website-planner 2026-12-09 (measured on plugin 0.51.0: planner starts at ~72k tokens, ~54k before its first command, +12.5k from Steps 1-3 orientation, +6k from a forced stale-handoff recall). The framework-owned share is about 15k; this is one of four tasks (AISDLC-1544..1547) that cut it.
