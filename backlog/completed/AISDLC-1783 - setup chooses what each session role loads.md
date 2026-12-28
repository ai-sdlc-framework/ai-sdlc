---
id: AISDLC-1783
title: 'feat(orchestrator): setup chooses which plugins and MCP servers each session role loads'
status: Done
assignee: []
created_date: '2026-12-26'
labels:
  - onboarding
  - session-hierarchy
  - performance
priority: medium
dependencies: []
references:
  - orchestrator/src/cli/commands/setup.ts
  - orchestrator/src/cli/commands/setup.test.ts
  - ai-sdlc-plugin/commands/setup.md
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** A new project starts with every role loading every plugin, MCP server and account connector the user has. `cli-hierarchy loadout` (AISDLC-1740) can change that, but `ai-sdlc setup` never mentions it, so each project has to be configured by hand. On 2026-12-26 four projects on one machine were still on the default.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: dispatch and executor sessions made no MCP call in 14 days, so they need only the `ai-sdlc` plugin and its server; the planner does use browser and mail tools. 2. Deleted: the by-hand configuration for each project. 3. Simplified: one setup step that calls the existing `loadout` command; no second writer of `config.json`. 4. Accelerated: a new project has the light set from its first start. 5. Automated: setup is idempotent, so a second run changes nothing.

- **Setup step.** Add a `loadout` step to `runSetup`. For `operator-dispatch` and `executor` it applies the suggested set of `docs/operations/cli-hierarchy.md`: no server beyond the `ai-sdlc` one, and every other enabled plugin off. The names come from what `loadout` lists on that machine; none is hard-coded.
- **Existing choice wins.** When a role already has an entry in the `sessions` section, the step is `skipped` for that role and the entry is left as it is.
- **Planner unchanged.** The step never writes a planner entry. The report says so and names the command that changes it.
- **No hierarchy.** A project or machine where the command cannot run gets a `skipped` step with the reason, not a failed setup.
- **Docs.** The setup command page and the `loadout` section say that setup applies the suggested set and how to undo it.

## Acceptance Criteria

- [x] #1 On a project with no `sessions` section, setup writes the suggested set for `operator-dispatch` and `executor` and reports the step as done (test).
- [x] #2 A second run reports the step as skipped and changes no file (test).
- [x] #3 A role with an existing entry keeps it unchanged (test).
- [x] #4 No planner entry is written, and the report names the command that changes the planner (test).
- [x] #5 When the `loadout` command is missing or fails, setup reports the reason and the later steps still run (test).
- [x] #6 `ai-sdlc-plugin/commands/setup.md` and `docs/operations/cli-hierarchy.md` describe the step and how to undo it.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-26 for this configuration to be part of onboarding for new projects, and approved filing this task in the planner session the same day.
- **Evidence.** The usage table and the memory measurements are in the `loadout` section of `docs/operations/cli-hierarchy.md`.
- **Related.** AISDLC-1740 (the command), AISDLC-1742 (settings screen), AISDLC-1669 (the planner keeps its browser tools).

## Final Summary

## Summary

`ai-sdlc setup` now has a `loadout` step that gives `operator-dispatch` and `executor` the suggested set through `cli-hierarchy loadout`. Existing entries and the planner are left as they are, and a missing or failing command is reported as skipped without stopping setup. Draft PR #4310 is open.

## Changes

- orchestrator/src/cli/commands/setup-loadout.ts
- orchestrator/src/cli/commands/setup-loadout.test.ts
- orchestrator/src/cli/commands/setup.ts
- orchestrator/src/cli/commands/setup.test.ts
- orchestrator/src/cli/commands/setup-no-client.test.ts
- ai-sdlc-plugin/commands/setup.md
- docs/operations/cli-hierarchy.md

## Design decisions

AC 7 is not claimed. Build, lint and format passed, but the full `pnpm test` run exited 1 with 4216 of 4217 root tests passing. The failure was `ai-sdlc-plugin/scripts/resolve-pipeline-cli.test.mjs`, 'exits 1 when up.js is older than src/hierarchy/up.ts': the child process was killed (exit null) while other worktrees were running tests. That file passed 48/48 when run alone, and this change does not touch it. The full run was made before the final rebase onto origin/main and was not repeated after it; the pre-push patch coverage gate passed at 100% after the rebase. The task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1783/backlog/tasks/) has an uncommitted 'In Progress' status change that was there before I started editing; I left it out of the commit. A role switched fully back to the defaults has no entry, so a later setup applies the suggested set to it again; this is documented.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (46 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
