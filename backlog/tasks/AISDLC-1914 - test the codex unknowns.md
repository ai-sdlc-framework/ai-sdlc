---
id: AISDLC-1914
title: 'test(plugin): the real Codex CLI answers how hooks, tools, agents and the sandbox behave'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - plugin
  - hooks
  - codex
  - rfc-0074
priority: high
dependencies: []
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - docs/operations/codex-execution-path.md
  - ai-sdlc-plugin/plugin.json
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
creates:
  - ai-sdlc-plugin/hooks/lib/fixtures/codex/
---

## Description

**Problem.** The Codex port rests on facts nobody has tested: whether the CLI runs the hooks of a plugin after trust, which tool names and input a hook receives, whether a hook can deny a patch, whether the agents of a plugin are registered, and what the sandbox lets a run write. RFC-0074 has Phase 0 answer them before anything is built.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the answers can change the design, and the RFC stops the port when a hook cannot deny a patch. 2. Deleted: a kept test plugin; it is thrown away, only the recorded input and the answers stay. 3. Simplified: one small plugin with one hook per event. 4. Accelerated: a local stub model server that returns scripted tool calls, so no paid plan is needed. 5. Automated last: the recorded input becomes the test data of the guard task.

- **Setup.** Use a temporary `CODEX_HOME` and a scratch repository, never the real Codex configuration. Trust the hooks through the trust step of Codex itself. Never pass `--dangerously-bypass-hook-trust` and never write a trust record.
- **Model calls.** Try a custom model provider that points at a local stub and returns one shell call and one `apply_patch` call. When that does not work, use a few short runs on `gpt-6-luna`, which the free plan offers. No step may need a larger plan. Never copy the sign-in file of the user.
- **Questions.** (a) Do plugin hooks fire under `codex exec` and in the interactive CLI after trust, and if not, do user or project hooks? (b) What are the tool names and input for a shell call, a patch that adds, updates, moves and deletes files, and an MCP call? (c) Which output denies a call, and does it stop a patch? (d) Are agents and skills of a plugin registered? (e) Which variables give a plugin its own folder? (f) Can a workspace-write run in a linked worktree write to `.git`? (g) Does `hooks/list` show plugin hooks with `enabled` and `trustStatus`?
- **Record.** Save the captured hook input, with paths and ids replaced, under `ai-sdlc-plugin/hooks/lib/fixtures/codex/` (new). Replace the stale 0.128.0 statements in `docs/operations/codex-execution-path.md` with a table: question, answer, Codex version, command, output. The tested version becomes the minimum version.
- **Stop rule.** If no hook can deny a patch, record it, escalate to the operator and leave the later tasks unstarted.

**Not in this task.** The generator, the guard adapter, and any change to a guard.

## Acceptance Criteria

- [ ] #1 `docs/operations/codex-execution-path.md` has one row for each question (a) to (g) with the Codex version, the command and the observed output, and no longer names 0.128.0 as the supported version.
- [ ] #2 The fixtures folder holds real input for a shell call, for a patch that adds, updates, moves and deletes files, and for an MCP call; a test parses each file and finds no user name or home path in it.
- [ ] #3 The PR body shows one shell call and one patch denied by a trusted hook, or states that this failed and links the escalation.
- [ ] #4 The table names agent files or pipeline prompts as the form of the agents, with the observation behind it.
- [ ] #5 The PR body states which runs used a model, and which one; none needed a paid plan.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). Phase 0 is a named phase of the implementation plan.
- **Facts on record (codex-cli 0.177.3).** The ledgers of DEC-0750 and DEC-0752 show that a trusted `SessionStart` hook of the user fires under `codex exec`, that an untrusted one does not, and that `hooks/list` reports `enabled` and `trustStatus`. The ledger of DEC-0749 shows that a workspace-write run could not write the main `.git/HEAD` or the index of the worktree. Plugin hooks and tool hooks are untested.
- **Not tested.** The stub model server is a proposal; nobody has run it yet.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
