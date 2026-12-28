---
id: RFC-0074
title: Codex CLI port, run the plugin and one task end to end in Codex
status: Draft
lifecycle: Draft
author: 'Dominique Legault'
created: 2026-12-28
updated: 2026-12-28
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0010, RFC-0012, RFC-0051, RFC-0058, RFC-0061]
runtimeEvidence: []
requiresDocs:
  - operator-runbook
---

# RFC-0074: Codex CLI port, run the plugin and one task end to end in Codex

**Status:** Draft (v0.1, 2026-12-28). Five Open Questions.
**Lifecycle:** Draft
**Author:** Dominique Legault
**Created:** 2026-12-28
**Updated:** 2026-12-28
**Target Spec Version:** v1alpha1

## Summary

From the operator direction of 2026-12-28: what runs in the Claude Code CLI must also run in the
Codex CLI.

The first delivery has two parts: the plugin in Codex with its commands, agents, MCP server and
guard hooks; and one task run from start to pull request in Codex, with the same review and the
same merge gate. The planner, dispatch and executor sessions are a later delivery.

The rule for both parts: a Codex run is guarded and reviewed as strictly as a Claude Code run, or
it does not start.

## Context

- Knowledge store: `cli-context query "codex harness"` returned no entries (2026-12-28). None to
  cite.
- Operator direction of 2026-12-28: the first delivery is the plugin, then one task end to end; the
  hierarchy sessions come later; whether one project can mix both CLIs stays open (OQ-1).
- RFC-0010 section 13 defines harness selection and cross-harness review. RFC-0012 lists Codex as a
  supported option. RFC-0052 covers a Codex executor.
- `docs/audits/2026-10-28-claude-coupling-audit.md` counted 118 core files that name Claude.

## Current state (surveyed 2026-12-28, main@ca7846294, codex-cli 0.177.3)

### In this repository

| Fact | Read in |
|---|---|
| The plugin has 27 commands, 14 agents, 3 skills, 1 MCP server and 25 shell hook registrations on 8 events. All 14 agents and 24 commands pin a model | `ai-sdlc-plugin/` |
| Two copies of the plugin manifest are kept by hand. No step builds the plugin; the marketplace points at the source folder | `ai-sdlc-plugin/plugin.json`, `.claude-plugin/` |
| Three reviewer agents already use Codex. Code and test review go to Codex by default | `pipeline-cli/src/next-step/review-prepare.ts` |
| `cli execute --spawner codex` exists. It needs a bridge script, and uses built-in prompts instead of the plugin's agents | `pipeline-cli/src/runtime/spawners/codex-harness.ts` |
| The orchestrator's Codex adapter throws "not wired into dispatch yet" | `orchestrator/src/harness/adapters/codex.ts` |
| The task loop returns instructions, and the model starts the agents with Claude Code's Agent tool | `ai-sdlc-plugin/commands/execute.md` |
| A review counts only when a marker is found in the reviewer's transcript, which is read from `~/.claude/projects` | `pipeline-cli/src/next-step/review-finalize.ts`, `attestation/harness-transcript.ts` |
| The two main guard hooks know the tools Bash, Write, Edit and MultiEdit. No hook mentions `apply_patch`, the Codex edit tool | `ai-sdlc-plugin/hooks/` |
| The role guard finds its role through a `claude` parent process, and blocks nothing when it finds none | `ai-sdlc-plugin/hooks/enforce-role-tools.js` |
| `docs/operations/codex-execution-path.md` says "Operational" for codex-cli 0.128.0 and is out of date | that file |

### In Codex

| Fact | Source |
|---|---|
| Plugins and hooks are listed as stable. `plugin_hooks` is listed as removed | `codex features list` |
| Hooks that the user has not trusted do not run. Plugin hooks are included | [hooks](https://learn.chatgpt.com/docs/hooks) |
| A hook before a tool call can deny it. The page calls tool hooks "a useful guardrail, not a complete enforcement boundary" | same page |
| Plugin hooks are "supported for plugins installed manually in Codex desktop"; the page does not say so for the CLI | [plugins](https://developers.openai.com/plugins/build/plugins) |
| Custom agents are TOML files with an optional model | [subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) |
| `multi_agent` is on and deprecated; `multi_agent_v2` is stable and off | `codex features list` |
| `codex exec` has JSON events, an output schema, a worktree option and resume | `codex exec --help` |
| `codex queue` sends a message to a named thread | `codex queue --help` |

**Not known yet.** Whether the CLI runs a plugin's hooks after trust, which tool names and input a
hook receives, and whether a plugin's agents are registered. The sources above disagree on the
first. Phase 0 answers these before anything is built.

## Goals

1. Install ai-sdlc in Codex with one documented procedure, and have `doctor` say what is missing.
2. Keep one source for every command, agent and guard. A change reaches both CLIs in one commit.
3. Run one backlog task in Codex to a pull request that passes the unchanged merge gate.
4. Refuse to start a task when a guard is not active.

## Non-Goals

- The planner, dispatch and executor sessions in Codex. A later RFC or a revision covers them. They
  rest on Claude Code's mods API, so they need a new session driver and not a translation.
- Codex cloud and the Codex desktop app.
- Other CLIs. The design should not exclude them, and nothing is built for them.
- Loosening the review, the merge gate or a guard so that Codex can pass it.

## Proposal

### Five-step review (requirements first)

1. **Question the requirement.** "Everything" is not needed first. Retired commands are not ported,
   and neither is a command that only drives the hierarchy.
2. **Delete.** Remove the parallel Codex paths that nothing completes: the unwired orchestrator
   adapter, or the separate bridge, once the new path replaces them. Rewrite the old document.
3. **Simplify.** The Claude Code plugin stays the source. Only the Codex form is generated.
4. **Accelerate.** Test the unknowns first; they can change the design.
5. **Automate last.** Generation runs by hand with a `--check` in CI, like `sync-prompt-rules.mjs`.

### The plugin

| Part | In Codex |
|---|---|
| Commands | skills, one folder with a `SKILL.md` each |
| Agents | the same instructions and a mapped model (OQ-4). A plugin may have no place for them: the plugins sampled hold none like ours. Phase 0 decides between TOML files written by the setup command and prompts the pipeline passes in |
| Skills | copied; the file format is the same |
| MCP server | the same server, with a Codex entry |
| Guard hooks | the same scripts behind one input adapter |
| `CLAUDE.md` rules | an `AGENTS.md` that stays below the default limit of 32 KiB |

**Guard adapter.** One function turns the input of either CLI into one internal shape: the action
(run, write, read), its paths and its command. The guards read only that shape. A Codex patch
becomes one write per file it touches. A tool the adapter does not know is refused in a task
worktree. Both CLIs share one table of test cases per guard.

**Role.** The role comes from a value set at launch, with the parent process as the fallback for
Claude Code. In Codex, no role in a task worktree means refuse.

**Trust.** The user trusts the hooks once, by hand. ai-sdlc never passes
`--dangerously-bypass-hook-trust` and never writes the trust record itself.

### One task end to end

1. **Preflight** starts a harmless call that the guards must deny. If it is not denied, the run
   stops and names the missing step. This tests the guard itself, not a version number.
2. **Steps.** `next-step` stays the only sequence. Its instruction names a role, a prompt and an
   output shape, without naming the tool that starts the agent. Each CLI has one driver for that.
3. **Agents** are started as OQ-2 decides.
4. **Review proof.** The reader of transcripts gains a Codex form. It must show the same three
   facts as today: the marker, the reviewer's identity and the reviewed commit (OQ-3).
5. **Pull request and gate** do not change. The verdict record names the CLI that produced it.

**Billing.** A run uses the subscription the CLI is signed in to. It never falls back to an API key
without being asked.

## Implementation plan

| Phase | Work | Done when |
|---|---|---|
| 0. Test the unknowns | a small throwaway plugin in the real CLI: hooks after trust, tool names and input, agents, sandbox and `.git` | each unknown above has a recorded answer |
| 1. Plugin | generator with `--check`; guard adapter; role at launch; doctor checks; install guide | every guard test case passes for both input forms, and a live denied call is recorded in Codex |
| 2. One task | neutral instructions; Codex driver; transcript reader; preflight | three real tasks of this repository merge through the unchanged gate |
| Later | planner, dispatch and executor sessions | separate decision |

If Phase 0 shows that plugin hooks do not run in the CLI, Phase 1 installs them as user or project
hooks, which need the same trust. If a hook cannot deny a patch, the port stops and returns to the
operator, because the guards are not optional.

## Security

- The main risk is a Codex session that looks guarded and is not. The preflight call, the refusal of
  unknown tools and the refusal without a role all fail closed.
- Codex says that hooks do not cover every tool. Its sandbox is therefore set to workspace-write or
  stricter for each run, and server-side branch protection stays the last control.
- A Codex transcript is a new kind of evidence for the merge gate. The security reviewer checks it.

## Open Questions

### OQ-1: Can one project mix both CLIs

Reviews already mix: a Claude Code run sends code and test review to Codex. Open is the developer
of a task, and later the sessions: (a) one CLI per project; (b) a choice per task run, with one
default per project; (c) a choice per role. Author's leaning: (b). Two people on one project can
then use what they have, and each run has one guard path to prove.

### OQ-2: How a Codex run starts its agents

Open: (a) `codex exec` once per agent, started by the pipeline; (b) Codex's own subagents.
Author's leaning: (a). It has a structured output and a separate session per agent, and code starts
it, not a model. For (b), the current feature is deprecated and its successor is off by default.

### OQ-3: What proves an independent review in Codex

Open: (a) the marker in the reviewer's own Codex transcript, plus the process record of the
pipeline that started it; (b) the transcript alone; (c) the review always runs in the other CLI.
Author's leaning: (a). (c) would require every user to have both subscriptions.

### OQ-4: Which model each agent uses

Open: (a) one map from the pinned Claude model to a Codex model, in the generator; (b) a Codex model
written in each agent; (c) the user's default model. Author's leaning: (a), with a project override.
(c) breaks the rule that every agent pins its model.

### OQ-5: Which Codex versions are supported

Open: (a) a minimum version, plus the preflight call at each run; (b) one exact version; (c) any.
Author's leaning: (a). The old document shows how a stated version goes stale, while the preflight
tests what is really there.

## Alternatives considered

- **Load the Claude Code plugin in Codex as it is.** Codex can import part of it. On the machine
  surveyed, an old version was installed; six commands had been converted, five of them retired
  stubs, and the task command was missing.
- **Two plugins kept by hand.** They would drift, and a guard fixed in one could stay open in the
  other.
- **Finish the headless `--spawner codex` path only.** It gives no plugin, and nobody can work with
  the commands interactively.

## What would prove this wrong

- Codex's import of Claude Code plugins becomes complete. Then the generator is not needed.
- The guards cannot see or deny patches. Then the port needs another control before it can ship.

## References

RFC-0010 (section 13), RFC-0012, RFC-0050, RFC-0051, RFC-0052, RFC-0058, RFC-0061, RFC-0073,
DEC-0012, DEC-0013, `docs/operations/codex-execution-path.md`,
`docs/audits/2026-10-28-claude-coupling-audit.md`.

## Sign-Off

- [ ] Engineering (Dominique Legault)
- [ ] Operator (Dominique Legault)

## Revision History

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-12-28 | First draft, from the operator direction of 2026-12-28. |
