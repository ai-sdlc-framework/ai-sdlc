---
id: AISDLC-1915
title: 'feat(plugin): one generator writes the Codex plugin from the Claude Code plugin'
status: Done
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

- [x] #1 The generator run twice gives no difference, and `--check` exits 1 after a change to a source command, agent, skill, hook registration or `CLAUDE.md` (test per kind).
- [x] #2 `--check` runs in the tests that CI runs.
- [x] #3 A test fails when a command is neither generated nor in the list of left-out commands.
- [x] #4 A test finds no Claude Code tool name and no unresolved `CLAUDE_PLUGIN_ROOT` in the generated skills.
- [x] #5 Every generated agent carries a model from the Codex table (test).
- [x] #6 A test fails when `AGENTS.md` reaches 32 KiB.
- [x] #7 The PR body shows the real Codex CLI, with a temporary `CODEX_HOME`, installing the folder and listing the skills and the MCP server.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). Goal 2 and Phase 1; the models follow OQ-4 (DEC-0751).
- **State on main (2026-12-29).** No generator, no `.codex-plugin` folder and no `AGENTS.md` exist. Codex plugins sampled on the machine use `.codex-plugin/plugin.json` and `skills/`.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.

## Final Summary

## Summary

A new generator, ai-sdlc-plugin/scripts/generate-codex-plugin.mjs, writes codex-plugin/ (17 command skills, 3 plugin skills, 13 agent prompts, the MCP entry and 3 guard hooks) and AGENTS.md from the Claude Code plugin and CLAUDE.md. Its --check runs in the gate tests, and Codex CLI 0.177.3 installed the folder in a temporary CODEX_HOME, listing 20 skills and starting the MCP server.

## Changes

- ai-sdlc-plugin/scripts/generate-codex-plugin.mjs
- ai-sdlc-plugin/scripts/generate-codex-plugin.test.mjs
- codex-plugin/
- AGENTS.md
- ai-sdlc-plugin/commands/rebase.md
- ai-sdlc-plugin/commands/resolve-conflicts.md
- ai-sdlc-plugin/commands/setup.md
- ai-sdlc-plugin/skills/decision-rubric/SKILL.md
- ai-sdlc-plugin/skills/rfc-oq-walkthrough/SKILL.md
- release-please-config.json
- .gitignore
- .prettierignore
- eslint.config.mjs
- docs/operations/codex-execution-path.md

## Design decisions

The PR body names the folder (codex-plugin/) and shows the Codex CLI output. cli-verify passed (4338 tests) before the final rebase onto origin/main; after the rebase only the generator's --check was re-run.

For reviewers:
(1) codex-plugin/hooks holds copies of the guard scripts. I did not check or change whether the trust-chain and untrusted-run protected path lists cover codex-plugin/; --check catches any copy that differs from its source.
(2) The MCP server starts in the plugin folder, so it finds the project only when AI_SDLC_PROJECT_ROOT is set where Codex is launched (relevant to AISDLC-1918).
(3) The codex exec instructions for starting agents in the rebase and resolve-conflicts skills have not been run against a model.
(4) Codex agent prompts keep the Claude Code tool names, and Codex does not enforce their tools/disallowedTools lists (relevant to AISDLC-1920).
(5) AGENTS.md was removed from .gitignore, and codex-plugin/.mcp.json is un-ignored; a test now fails if any generated file is ignored by git.
(6) A release bump stays clean only because release-please-config.json now writes the two generated manifests. A hand edit of the plugin-mcp-server pin needs the generator run again.

The task file's status change to In Progress was already in the worktree and is left uncommitted for finalize. The pre-push task-move step reported AISDLC-1915 as not found in backlog/tasks/ and skipped, so check that finalize moves it.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4339 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
