---
id: AISDLC-1611
title: 'fix(hooks): refuse a tmux kill-server or kill-session that does not name its own socket'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - governance
  - hooks
  - hierarchy
dependencies: []
references:
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
  - ai-sdlc-plugin/hooks/lib/lease-push-guard.js
  - ai-sdlc-plugin/.claude-plugin/plugin.json
  - ai-sdlc-plugin/hooks/lib/prompt-rules.js
  - docs/operations/agent-governance-reference.md
priority: high
dispatchable: true
---

## Description

**Five-step review (requirements first).** *Question:* on 2026-12-14 at 06:22:16Z the AISDLC-1566 developer subagent debugged tmux by running `export TMUX_TMPDIR=$(mktemp -d ...); tmux new-session ...; tmux kill-server` from inside its own tmux pane. `TMUX` was still set, and tmux uses the socket named by `TMUX` ahead of `TMUX_TMPDIR`, so `kill-server` stopped the machine's real tmux server. Every hierarchy session in every project on the machine (ai-sdlc, ai-sdlc-enterprise, arcana-website, local-trades, reliablegenius-io), the running executor and every VS Code attach terminal died in the same second, and the drain stopped overnight. Agents run inside tmux by design (RFC-0051), so any agent can do this again. A prompt line alone did not stop it, so the requirement stands: a hook must refuse the command. *Delete:* no configuration key and no allow-list; the guard is on in every repo that installs the plugin. *Simplify:* one small parse-or-allow module in the existing Bash PreToolUse hook, the same shape as `lib/lease-push-guard.js`. *Accelerate:* no git or tmux call in the guard; pure decision on the command text and the environment. *Automate:* the hook is the automation; the prompt rule covers code paths the hook cannot see (a test spawning tmux from Node).

**Constraint: DEC-0267 (AISDLC-1014).** The free-text blocked-actions matcher was deleted because it refused JSON field names, echo strings and heredoc bodies. This guard must not bring that back: it acts only on a parsed command word `tmux`, never on the substring `kill-server` anywhere in the text.

**Scope.**

1. New `ai-sdlc-plugin/hooks/lib/tmux-server-guard.js` exporting `evaluateTmuxCommand(command, env)` returning `{ decision: 'none' | 'allow' | 'deny', reason? }`. Split the Bash command into simple commands on `;`, `&&`, `||`, `|` and newlines, outside quotes and heredoc bodies. For each simple command whose command word (after leading `VAR=value` assignments and an optional `env [-u NAME]... [VAR=value]...` or `command` prefix) is `tmux` or a path ending in `/tmux`:
   - Read tmux global options before the subcommand: `-L <name>`, `-S <path>`, and the other flags tmux accepts there.
   - The subcommand is `kill-server`, or `kill-session` (also the `kill-ses` abbreviation and any unambiguous prefix tmux accepts for these two).
   - **Allow** only when the invocation names its own socket with `-L` or `-S` (these override both `TMUX` and `TMUX_TMPDIR`). Clearing `TMUX` or setting `TMUX_TMPDIR` alone is not enough: with `TMUX` set, `TMUX_TMPDIR` is ignored (the incident), and with `TMUX` cleared the default socket is the real server's unless `TMUX_TMPDIR` points elsewhere, which the guard cannot verify.
   - **Deny** otherwise, with the reason: "tmux <subcommand> without -L or -S acts on the tmux server named by TMUX, which runs every agent session on this machine. Name a private socket: `tmux -L <name> <subcommand>` or `tmux -S <path> <subcommand>`."
   - Any command that is not a tmux kill-server or kill-session returns `none`. A command the parser cannot split (unbalanced quotes) returns `none`, never `deny` (fail open, as the hook does on errors).
2. Call it from `enforce-blocked-actions.js` for Bash, for every session role (planner, dispatch, executor, subagents, interactive) and for trusted and untrusted runs alike.
3. Add one prompt rule to `lib/prompt-rules.js` (rendered into developer and executor prompts per `docs/operations/prompt-rules.md`): "Never run a tmux command from code or a shell without a private socket (`-L` or `-S`); `TMUX` and the default server run every agent session." Do not restate it in prose elsewhere.
4. List the guard in `docs/operations/agent-governance-reference.md` next to the lease-push guard, citing this incident.

## Acceptance Criteria

- [x] #1 Deny tests: `tmux kill-server`; `tmux kill-session -t =x`; `export TMUX_TMPDIR=$(mktemp -d); tmux new-session -d -s s cat; tmux kill-server` (the exact incident shape); `cd /tmp && tmux kill-ses -t x`; `/opt/homebrew/bin/tmux kill-server`.
- [x] #2 Allow tests: `tmux -L test kill-server`; `tmux -S /tmp/x/sock kill-session -t =a`; `env -u TMUX tmux -L t kill-server`. Deny tests also cover `TMUX_TMPDIR=/tmp/x tmux kill-server` and `env -u TMUX tmux kill-server`.
- [x] #3 None tests (no refusal): `echo "tmux kill-server"`; a heredoc body containing `tmux kill-server`; `grep -rn kill-server .`; `git commit -m "guard tmux kill-server"`; `tmux ls`; `tmux attach -t =a`; `tmux new-session -d -s a`; a command with unbalanced quotes.
- [x] #4 A hook-level test drives `enforce-blocked-actions.sh` with a Bash tool input for one deny case and one none case, and checks the PreToolUse deny output and the pass-through.
- [x] #5 The prompt rule renders once in the developer prompt (prompt-rules test) and the governance reference lists the guard.
- [x] #6 `control-service/src/terminal.test.ts` (AISDLC-1566 branch, not yet on main) is not affected: the guard reads Bash tool input only, not Node child processes. State this in the PR body.

## Context

- **Incident evidence.** Subagent transcript `~/.claude/projects/-Users-dominique-Documents-dev-ai-sdlc-ai-sdlc/85238e74-e74f-492a-ab07-6c5774d38940/subagents/agent-afb96ac92cd8634b0.jsonl` (the `tmux kill-server` call at 2026-12-14T06:22:16Z); every Claude transcript on the machine stops at 23:22:17 MST; the macOS unified log shows tmux pid 2616 active and loginwindow recording every agent process and the desktop app quitting at 23:22:17.
- **Operator decision (2026-12-14, in the planner session):** file the guard, ship it on by default so client repositories get it, and dispatch nothing until it is in place (drain held by the planner).
- **Knowledge store.** `cli-context query` for "tmux kill-server guard hook", "PreToolUse hook guard" and "lease push guard" returned no entries on 2026-12-14.
- **Pattern.** `lib/lease-push-guard.js` (positively parse, injected context, pure tests); DEC-0267 / AISDLC-1014 for what a command guard must not do.

## Final Summary

## Summary

Fixed the four failing tests. The tmux deny message now ends with a 'Next step' that names -L or -S. The tmux-socket prompt rule now says a hook refuses it. I synced that rule into agents/developer.md and commands/executor.md. I raised the start-context ceiling from 7650 to 7800, with the reason in the test comment: the required tmux-socket rule adds about 100 tokens to the SessionStart block.

## Changes

- ai-sdlc-plugin/hooks/enforce-blocked-actions.js
- ai-sdlc-plugin/hooks/lib/prompt-rules.js
- ai-sdlc-plugin/agents/developer.md
- ai-sdlc-plugin/commands/executor.md
- scripts/measure-start-context.test.mjs

## Design decisions

Resumed round: committed only, no rebase, push or PR. pnpm test passes all 4110 tests. The prompt-rules drift test and the rule-enforcement test also failed along the way; syncing the rendered blocks and adding the word 'hook' to the rule fixed both.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
