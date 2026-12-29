---
id: AISDLC-1915
title: 'feat(plugin): one generator writes the Codex plugin from the Claude Code plugin'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - plugin
  - codex
  - rfc-0074
priority: high
dependencies:
  - AISDLC-1914
  - AISDLC-1917
  - AISDLC-1965
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - ai-sdlc-plugin/plugin.json
  - ai-sdlc-plugin/scripts/sync-prompt-rules.mjs
  - ai-sdlc-plugin/scripts/mcp-server-launcher.sh
  - ai-sdlc-plugin/commands/model-pins.test.mjs
  - CLAUDE.md
  - package.json
creates:
  - ai-sdlc-plugin/scripts/generate-codex-plugin.mjs
  - ai-sdlc-plugin/scripts/generate-codex-plugin.test.mjs
  - AGENTS.md
---

## Description

**Problem.** Codex cannot use the plugin as it is. An imported copy on the surveyed machine was old, held five retired stubs and lacked the task command. Two plugins kept by hand would drift, and a guard fixed in one could stay open in the other.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a user needs the working commands, not all 27. 2. Deleted: the five retired commands and the four that only drive the hierarchy. 3. Simplified: the Claude Code plugin stays the only source. 4. Accelerated: one command writes everything. 5. Automated last: the generator runs by hand, with `--check` in CI, like `sync-prompt-rules.mjs`.

- **Output.** A generated folder with `.codex-plugin/plugin.json`, one skill folder with a `SKILL.md` per command, the three skills, the MCP server entry and the guard hooks. Every generated file says that it is generated and from what. The PR body names the folder.
- **Left out, by an explicit list with a reason each.** Retired: `dispatch-worker`, `execute-parallel`, `execute-parallel-status`, `execute-parallel-cleanup`, `orchestrator-tick`. Hierarchy only: `hierarchy`, `planner`, `operator-dispatch`, `executor`. `execute` waits for the Codex driver (AISDLC-1920). A new command that is neither generated nor listed fails the check.
- **Tool names.** `rebase`, `resolve-conflicts`, `setup` and two skills name the Agent or question tool of Claude Code. Word the source so that both CLIs can follow it, or fail the generation; never ship a skill that tells Codex to use a tool it does not have.
- **Agents.** Use the form that the Phase 0 record names, with the same instructions and the model from the Codex table of AISDLC-1917.
- **Rules.** Write `AGENTS.md` from `CLAUDE.md`, below 32 KiB.
- **Version.** The Codex manifest takes its version from `ai-sdlc-plugin/plugin.json`, so a release cannot leave it behind.

**Not in this task.** The guard adapter (AISDLC-1916), the installation (AISDLC-1918), and publishing to a public marketplace.

## Acceptance Criteria

- [ ] #1 The generator run twice gives no difference, and `--check` exits 1 after a change to a source command, agent, skill, hook registration or `CLAUDE.md` (test per kind).
- [ ] #2 `--check` runs in the tests that CI runs.
- [ ] #3 A test fails when a command is neither generated nor in the list of left-out commands.
- [ ] #4 A test finds no Claude Code tool name and no unresolved `CLAUDE_PLUGIN_ROOT` in the generated skills.
- [ ] #5 Every generated agent carries a model from the Codex table (test).
- [ ] #6 A test fails when `AGENTS.md` reaches 32 KiB.
- [ ] #7 The PR body shows the real Codex CLI, with a temporary `CODEX_HOME`, installing the folder and listing the skills and the MCP server.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). Goal 2 and Phase 1; the models follow OQ-4 (DEC-0751).
- **State on main (2026-12-29).** No generator, no `.codex-plugin` folder and no `AGENTS.md` exist. Codex plugins sampled on the machine use `.codex-plugin/plugin.json` and `skills/`.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
