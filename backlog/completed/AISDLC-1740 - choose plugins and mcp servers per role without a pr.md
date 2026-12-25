---
id: AISDLC-1740
title: 'feat(pipeline-cli): choose the plugins and MCP servers each role loads, without a PR'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - session-hierarchy
  - performance
priority: high
dependencies:
  - AISDLC-1730
  - AISDLC-1733
  - AISDLC-1735
references:
  - pipeline-cli/src/hierarchy/up.ts
  - pipeline-cli/src/hierarchy/thresholds.ts
  - pipeline-cli/src/hierarchy/preflight.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a session loads every plugin, MCP server and account connector the operator has, whatever its role; dispatch runs as code and needs few of them. 2. Deleted: `AI_SDLC_EXECUTOR_MCP_CONFIG` and `AI_SDLC_EXECUTOR_MCP`, which do this for executors only and by hand. 3. Simplified: one section in a file that already exists and is read at launch. 4. Accelerated: a change takes effect at the next session start, with no PR. 5. Automated: every start and restart applies it.

**Change.**

1. A `sessions` section in `<board>/config.json` (local to the project on this machine, not in git, like `executors.max`), with one entry for each role: `planner`, `operator-dispatch`, `executor`. Each entry has three optional settings:
   - `mcpServers`: the names of the servers to load;
   - `plugins`: a map of plugin name to on or off;
   - `connectors`: whether claude.ai account connectors load.
   A setting that is absent keeps today's behaviour, so a project without the section does not change.
2. `up`, `spawn`, `restart` and the watchdog restart all apply it through `buildClaudeCommand`: `--strict-mcp-config` with a generated `--mcp-config` holding only the named servers, and `--settings` with only `enabledPlugins` and `disableClaudeAiConnectors`. No other settings key is ever passed: AISDLC-664.5 refused a `--settings` override because it could change tool approvals and held messages, and that reason still holds.
3. The file holds names only. Server definitions are copied from the project's `.mcp.json`, the user's configuration and the enabled plugins. With `--strict-mcp-config` the `ai-sdlc` plugin's own server is dropped too, so it is always added. The generated file can hold credentials from a definition: mode 0600, outside the work tree, never logged.
4. The `ai-sdlc` plugin cannot be switched off, because the governance hooks are in it. An unknown name or a malformed section is reported by name and stops that start; it never falls back to loading everything in silence.
5. A command: `cli-hierarchy loadout` shows, for each role, what is on, what is available and what running sessions were started with. `cli-hierarchy loadout set <role> --mcp <name>=on|off`, `--plugin <name>=on|off` and `--connectors on|off` change it. With `--apply` it restarts idle sessions of that role now and busy ones at their task boundary, by the rules `restart` has. Without it, the output says which sessions still run the old set. An executor session cannot run `set`. Each change is recorded with who made it and when.
6. Before suggesting a set, count from recent transcripts which servers and plugins each role really called, and put the table in the PR and a suggested set in the operations page. The planner keeps browser tools (AISDLC-1669) unless the operator switches them off.

## Acceptance Criteria

- [x] #1 A project without the section launches with the same command line as before, except for the two removed variables.
- [x] #2 For each role, a server, a plugin and the connectors can be switched off and on again with one command, with no commit, and the next session of that role shows it.
- [x] #3 `up`, `spawn`, `restart` and the watchdog restart apply the same set; a test covers each.
- [x] #4 `--settings` never holds a key other than the two named; a test proves it.
- [x] #5 The `ai-sdlc` plugin and its server load with every configuration, and its hooks run.
- [x] #6 An unknown name or malformed section stops the start with a message that names it.
- [x] #7 `--apply` never interrupts a busy session or loses a claimed task.
- [x] #8 The PR has the usage table, and memory and first-call context for each role before and after the suggested set.
- [x] #9 Neither credentials nor the generated file's content appear in logs, output or git.
- [x] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "I think each project should have a configuration of what plugins and mcp servers are loaded for which types of agents, like planner, dispatch, and executor agents. so we can configure them on and off as needed. it should be able to be changed quickly so that we don't have to wait for a PR cycle to change them."
- **Measured, 2026-12-25.** Helper servers added about 460 MB to an idle enterprise planner and 510 MB to the ai-sdlc-io dispatch session (resident memory, which counts shared pages more than once). Sessions held 53,000 to 61,000 tokens at their first call. In a test start with `claude -p`, switching off the connectors and two plugins through `--settings` took the first call from 42,483 to 31,184 tokens; an empty strict MCP set as well took it to 29,827 and also removed the `ai-sdlc` server.
- **Knowledge store.** `cli-context query "mcp servers plugins loaded per session role model"` returned no entries on 2026-12-25.
- **Records.** AISDLC-1067 (executor servers), AISDLC-1151 (launch profiles: they restrict tools, not what loads), AISDLC-664.5 (no broad settings override), AISDLC-1669 (planner browser tools).

## Final Summary

## Summary

Each role (planner, operator-dispatch, executor) now has its own set of MCP servers, plugins and account connectors, read from the `sessions` section of `<board>/config.json` at every launch and changed with `cli-hierarchy loadout set ... [--apply]`. The two `AI_SDLC_EXECUTOR_MCP*` variables are removed, and draft PR #4062 is open.

## Changes

- docs/operations/cli-hierarchy.md
- pipeline-cli/src/cli/hierarchy-loadout.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/__test-helpers/loadout-fixture.ts
- pipeline-cli/src/hierarchy/hierarchy.test.ts
- pipeline-cli/src/hierarchy/index.ts
- pipeline-cli/src/hierarchy/loadout.test.ts
- pipeline-cli/src/hierarchy/loadout.ts
- pipeline-cli/src/hierarchy/restart.ts
- pipeline-cli/src/hierarchy/spawn.ts
- pipeline-cli/src/hierarchy/types.ts
- pipeline-cli/src/hierarchy/up.ts
- reference/src/core/generated-schemas.ts
- spec/schemas/hierarchy-roster.v1.schema.json

## Design decisions

Full build, test, lint, format:check and dark-code:check ran before the rebase onto #4059. After the rebase I re-ran the build, and the pre-push gate passed (patch coverage 630/630).

AC 2 has one limit that comes from the harness. A named server list uses --strict-mcp-config, which drops claude.ai connectors. So `--connectors on` is refused while any server is switched off; switching every server back on removes the list and restores the connectors.

Other behaviour to review:
- A Slack (OAuth) plugin server in a named list reported needs-auth until authenticated again.
- A .mcp.json server named in a list loads without the usual approval prompt.
- Generated config files (mode 0600, under ~/.ai-sdlc/loadout/) are rewritten at each launch and not removed by `down`.

AC 8 figures come from headless `claude -p` runs from the project root, not from interactive role sessions. The suggested planner set is unchanged, so its before and after are the same.

The backlog task file still has an uncommitted status change to In Progress in the worktree. I did not commit it or move the task to completed.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: no follow-up task is needed; the harness limits are documented in the PR and the operations page
