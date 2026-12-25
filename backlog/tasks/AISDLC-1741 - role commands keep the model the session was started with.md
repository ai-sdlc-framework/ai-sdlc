---
id: AISDLC-1741
title: 'fix(plugin): a hierarchy session keeps the model it was started with'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - ai-sdlc-plugin
  - session-hierarchy
  - performance
priority: medium
dependencies:
  - AISDLC-1724
references:
  - ai-sdlc-plugin/commands/planner.md
  - ai-sdlc-plugin/commands/operator-dispatch.md
  - ai-sdlc-plugin/commands/executor.md
  - pipeline-cli/src/routing/role-model.ts
  - docs/operations/agent-governance-reference.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: every command pins a model so that it never inherits an unknown one. A hierarchy session has no unknown model: `cli-hierarchy` starts it with an explicit `--model`. 2. Deleted: the second pin in the three role commands. 3. Simplified: the routing table and the launch flags are the only place that sets the model. 4. Accelerated: startup writes the context once. 5. Automated: a test holds it.

**Problem.** `up` starts the planner on the model of the `planner-session` cell (default `fable`), then the first prompt runs `/ai-sdlc planner`, whose frontmatter says `model: opus`. The first turn runs on Opus, the next on Fable, and the whole context is written to the cache again. The pins in `operator-dispatch.md` and `executor.md` match today's default, but override `--dispatch-model` and `--executor-model` in the same way.

**Change.** Remove `model:` from the three role commands and name them as the only exception wherever the pin rule is checked or documented, with the reason: the launch pins the model. Every other command and agent keeps its pin. When a role command is run by hand in a session that `cli-hierarchy` did not start, it runs on that session's model; say so in the operations page.

## Acceptance Criteria

- [ ] #1 A planner started by `up` answers its first and second turn on the same configured model.
- [ ] #2 `--dispatch-model` and `--executor-model` hold from the first turn.
- [ ] #3 The step-down for an unavailable planner model still works.
- [ ] #4 The pin check still fails for any other command or agent without `model:`; a test covers the exception and the rule.
- [ ] #5 The PR shows the cache written in the first two turns of a planner, before and after.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Operator, 2026-12-25:** approved the task after the planner reported the double start cost.
- **Measured, 2026-12-25.** After a restart the arcana-website planner ran its first turn on Opus, then wrote 71,649 tokens on its first Fable call; the ai-sdlc-io planner wrote 58,106.
- **Knowledge store.** `cli-context query "mcp servers plugins loaded per session role model"` returned no entries on 2026-12-25.
- **Records.** AISDLC-1364 (planner model fallback), RFC-0050 (model routing), AISDLC-1740 (what a session loads).
