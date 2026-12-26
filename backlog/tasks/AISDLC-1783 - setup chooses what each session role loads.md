---
id: AISDLC-1783
title: 'feat(orchestrator): setup chooses which plugins and MCP servers each session role loads'
status: To Do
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

- [ ] #1 On a project with no `sessions` section, setup writes the suggested set for `operator-dispatch` and `executor` and reports the step as done (test).
- [ ] #2 A second run reports the step as skipped and changes no file (test).
- [ ] #3 A role with an existing entry keeps it unchanged (test).
- [ ] #4 No planner entry is written, and the report names the command that changes the planner (test).
- [ ] #5 When the `loadout` command is missing or fails, setup reports the reason and the later steps still run (test).
- [ ] #6 `ai-sdlc-plugin/commands/setup.md` and `docs/operations/cli-hierarchy.md` describe the step and how to undo it.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-26 for this configuration to be part of onboarding for new projects, and approved filing this task in the planner session the same day.
- **Evidence.** The usage table and the memory measurements are in the `loadout` section of `docs/operations/cli-hierarchy.md`.
- **Related.** AISDLC-1740 (the command), AISDLC-1742 (settings screen), AISDLC-1669 (the planner keeps its browser tools).
