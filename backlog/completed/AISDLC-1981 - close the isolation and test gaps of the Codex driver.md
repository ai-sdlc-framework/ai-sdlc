---
id: AISDLC-1981
title: 'fix(pipeline-cli): the Codex developer has no MCP server, and the driver ends cleanly on timeout and hook failure'
status: Done
assignee: []
created_date: '2026-12-31'
labels:
  - pipeline-cli
  - security
  - codex
  - rfc-0074
priority: medium
dependencies:
  - AISDLC-1920
assumes: [RFC-0074]
references:
  - pipeline-cli/src/codex/exec.ts
  - pipeline-cli/src/codex/driver.ts
  - pipeline-cli/src/codex/driver.test.ts
  - pipeline-cli/src/cli/codex-run.ts
  - pipeline-cli/src/cli/codex-run.test.ts
  - ai-sdlc-plugin/scripts/codex-execute.sh
  - docs/operations/codex-execution-path.md
dispatchable: true
---

## Description

**Problem.** AISDLC-1920 (PR #4533) landed with one isolation gap that its security review took no position on, and with minor faults its reviewers named.

- **MCP servers of plugins stay on.** An MCP server runs outside the sandbox of the agent. The driver switches off only the servers it finds in the user's `config.toml` (`userMcpServers`). The developer keeps plugins on, because the guard hooks come from one, so it also gets the servers other plugins bring. On this machine `codex mcp list --json` (codex-cli 0.177.3) shows `github` and `cua_repl` enabled from plugins.
- **A timeout may not end the run.** `runProcess` kills only the direct child and waits for `close`. A grandchild that holds stdout can keep it waiting past the limit.
- **A refused commit ends the run.** When a git hook refuses the commit, the developer gets no round to fix it.
- **The instruction cap leaves the task in progress.** The exit after `MAX_INSTRUCTIONS` does not roll the status back, unlike the error exit.
- **Untested paths.** The workflow engine, the staged review, a session file with no model, the launcher script, and in `codex-run` a thrown error and a log line during a run.

Nothing is exposed today: the preflight refuses the developer model on the free plan. This must land before AISDLC-1923 is unblocked.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the developer needs no MCP server at all, so the rule is none, not a list of allowed ones. 2. Deleted: the line scanner `userMcpServers`, when Codex itself can name every server. 3. Simplified: one check of the result replaces knowing every place a server can come from. 4. Accelerated: nothing. 5. Automated last: the check runs before each developer start.

- Before each developer start, run `codex mcp list --json` in the worktree with the same `-c` and `--disable` arguments the developer gets. If a server is still enabled, or the output cannot be read, stop the run and name the server.
- Switch off the servers of the user config as now, and switch off the plugins that bring a server while the plugin with the guard hooks stays on. Tried on 0.177.3: `-c 'plugins={"<plugin>@<marketplace>"={enabled=false}}'` works, leaves other plugins on, and together with the user servers switched off gave a list with no server enabled. Three forms do not work: `mcp_servers.<plugin server>.enabled=false` makes Codex fail with "invalid transport"; `plugins."<name>".enabled=false` changes nothing; `--disable plugins` also removes the guard hooks. The plugin with the guard hooks brings an MCP server too: switch off that server and keep the hooks, or stop. Tried on 0.177.3 in a temporary `CODEX_HOME` with only that plugin: `-c 'plugins={"ai-sdlc@ai-sdlc-codex"={enabled=true,mcp_servers={ai-sdlc={enabled=false}}}}'` shows the server disabled in `codex mcp list --json`, and `hooks/list` of `codex app-server` still lists its four hooks as enabled. The dotted form `plugins."ai-sdlc@ai-sdlc-codex".mcp_servers.ai-sdlc.enabled=false` changes nothing.
- Not tried yet, so check it here: that form under `codex exec`, together with other plugins switched off in the same `plugins={...}` value, and whether the hooks really run (they were untrusted in the temporary home).
- Find out whether `codex exec` loads `<worktree>/.codex/config.toml` and whether the developer can write it. `codex mcp list` did not show a server from such a file. If it is loaded, stop the run when the developer changed it.
- Kill the process group on a timeout and settle after a short grace period.
- Give a refused commit to the developer as the next round, with the output of the hook, within the existing round limit.
- Roll the status back at the instruction cap.

**Not in this task.** Hooks that run files the developer changed: accepted in AISDLC-1920 as the same limit as in Claude Code.

## Acceptance Criteria

- [x] #1 With a stub that reports an enabled plugin server, the run stops before the developer starts and names the server; unreadable output also stops it (test).
- [x] #2 The PR body shows the server list of one real `codex mcp list` with the developer arguments, with no server enabled or with the stop message, and shows that the guard hooks still load.
- [x] #3 `docs/operations/codex-execution-path.md` states what happens with user, plugin and project MCP servers.
- [x] #4 A child that leaves a grandchild holding stdout ends within the grace period after the timeout, and the grandchild is gone (test).
- [x] #5 A hook that refuses the first commit leads to a second developer round with the hook output in its prompt (test).
- [x] #6 The instruction cap rolls the task status back (test).
- [x] #7 Tests cover the workflow engine path, the staged review guard, a session file with no model, the arguments of the launcher script, and in `codex-run` a thrown error and a log line that does not reach stdout.
- [ ] #8 The security reviewer has reviewed the MCP check, and the PR body gives its verdict.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074 (#4437), OQ-2 (DEC-0749): the driver starts one sandboxed process per agent. DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers these points.
- **Source.** The verdict of AISDLC-1920 asked to check plugin MCP servers and sandbox detection. Detection needs no change: when it misses, the run fails for lack of network and exposes nothing.
- **Checked** on 2026-12-31 with read-only `codex mcp list` calls. The form that keeps the hooks was found by the research for DEC-0796.

## Final Summary

## Summary

Fixed the round 1 review finding: after a refused commit the driver now unstages the developer's files, so the second round can commit deletions and renames. Added a test where a hook refuses a commit with a deletion and a rename.

## Changes

- pipeline-cli/src/codex/commit.ts
- pipeline-cli/src/codex/driver.test.ts

## Design decisions

Resumed round, so the commit is local only and the orchestrator pushes; I did not rebase. cli-verify passed with its affected-only test scope. AC 8 is still open: the PR body lists the security reviewer's verdict on the MCP check as pending, and it needs to be added there. Left uncommitted in the worktree, neither written by me: the one-line change to the AISDLC-1981 task file and the untracked .ai-sdlc/reviews/aisdlc-1981.jsonl (a blocked path).

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (20372 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
