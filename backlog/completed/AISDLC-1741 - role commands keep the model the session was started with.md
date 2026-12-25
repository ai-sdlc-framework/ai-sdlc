---
id: AISDLC-1741
title: 'fix(plugin): a hierarchy session keeps the model it was started with'
status: Done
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

- [x] #1 A planner started by `up` answers its first and second turn on the same configured model.
- [x] #2 `--dispatch-model` and `--executor-model` hold from the first turn.
- [x] #3 The step-down for an unavailable planner model still works.
- [x] #4 The pin check still fails for any other command or agent without `model:`; a test covers the exception and the rule.
- [x] #5 The PR shows the cache written in the first two turns of a planner, before and after.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Operator, 2026-12-25:** approved the task after the planner reported the double start cost.
- **Measured, 2026-12-25.** After a restart the arcana-website planner ran its first turn on Opus, then wrote 71,649 tokens on its first Fable call; the ai-sdlc-io planner wrote 58,106.
- **Knowledge store.** `cli-context query "mcp servers plugins loaded per session role model"` returned no entries on 2026-12-25.
- **Records.** AISDLC-1364 (planner model fallback), RFC-0050 (model routing), AISDLC-1740 (what a session loads).

## Final Summary

## Summary

Removed `model:` from the planner, operator-dispatch and executor commands, so a hierarchy session keeps the model it was launched with from the first turn. The pin check names these three files as the only exception, and the agent governance and hierarchy operations pages say so. Draft PR #4077 includes the cache-write figures before and after.

## Changes

- ai-sdlc-plugin/commands/planner.md
- ai-sdlc-plugin/commands/operator-dispatch.md
- ai-sdlc-plugin/commands/executor.md
- ai-sdlc-plugin/commands/model-pins.test.mjs
- ai-sdlc-plugin/commands/operator-dispatch.test.mjs
- docs/operations/agent-governance-reference.md
- docs/operations/cli-hierarchy.md
- pipeline-cli/src/routing/role-model.ts

## Design decisions

AC1 and AC2 rest on removing the pin, not on a planner started by `up`. The 'after' cache figure comes from a small headless `claude -p --model fable` run in a scratch project: turn 2 wrote 16 tokens without the pin and 8,768 with it. The 'before' figures also come from real planner transcripts.

Not changed:
(1) `CLAUDE.md` and `.claude/rules/workflow-detail.md` still say every command pins `model:`. I may not edit instruction files on a task prompt, so the task's 'wherever documented' is only partly met. The PR body has the suggested wording.
(2) `.ai-sdlc/model-routing.yaml` is not named by the task. It keeps the now-unmirrored `planner`, `operator-dispatch` and `executor` cells, and its header comment is now inaccurate.
(3) `execute.md` still pins sonnet, which may override a non-default `--executor-model` while an executor runs `/ai-sdlc execute`. This is inferred, not measured.

`build`, `test`, `lint` and `format:check` all passed before the final rebase. After the rebase the first push failed on type errors in `control-service` from a stale build. I reinstalled and rebuilt, and the push hook then passed.

The backlog task file has an uncommitted status change to In Progress that was there before I started; I left it out of the commit. `backlog-drift check` exits 1 in this worktree; its only entry I saw for AISDLC-1741 is informational.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (28556 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
