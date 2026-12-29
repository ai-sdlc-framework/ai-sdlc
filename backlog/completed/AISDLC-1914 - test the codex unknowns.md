---
id: AISDLC-1914
title: 'test(plugin): the real Codex CLI answers how hooks, tools, agents and the sandbox behave'
status: Done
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

- [x] #1 `docs/operations/codex-execution-path.md` has one row for each question (a) to (g) with the Codex version, the command and the observed output, and no longer names 0.128.0 as the supported version.
- [x] #2 The fixtures folder holds real input for a shell call, for a patch that adds, updates, moves and deletes files, and for an MCP call; a test parses each file and finds no user name or home path in it.
- [x] #3 The PR body shows one shell call and one patch denied by a trusted hook, or states that this failed and links the escalation.
- [x] #4 The table names agent files or pipeline prompts as the form of the agents, with the observation behind it.
- [x] #5 The PR body states which runs used a model, and which one; none needed a paid plan.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). Phase 0 is a named phase of the implementation plan.
- **Facts on record (codex-cli 0.177.3).** The ledgers of DEC-0750 and DEC-0752 show that a trusted `SessionStart` hook of the user fires under `codex exec`, that an untrusted one does not, and that `hooks/list` reports `enabled` and `trustStatus`. The ledger of DEC-0749 shows that a workspace-write run could not write the main `.git/HEAD` or the index of the worktree. Plugin hooks and tool hooks are untested.
- **Not tested.** The stub model server is a proposal; nobody has run it yet.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.

## Final Summary

## Summary

Tested codex-cli 0.177.3 against a throwaway plugin and a local stub model: a trusted plugin hook can deny a shell call and a patch, so the RFC-0074 stop rule does not apply. The answers to (a) to (g), with 0.177.3 as the minimum version, and the captured hook input are in draft PR #4445.

## Changes

- docs/operations/codex-execution-path.md
- ai-sdlc-plugin/hooks/codex-fixtures.test.mjs
- ai-sdlc-plugin/hooks/lib/fixtures/codex/pre-tool-use-shell.json
- ai-sdlc-plugin/hooks/lib/fixtures/codex/pre-tool-use-apply-patch.json
- ai-sdlc-plugin/hooks/lib/fixtures/codex/pre-tool-use-mcp.json

## Design decisions

Findings the later tasks must handle: (1) a hook that exits 1, prints non-JSON or times out lets the call run; (2) any change to plugin content turns its hooks to 'modified', after which they do not run and the call proceeds; (3) write_stdin into a running shell fires no PreToolUse, and a file was written that way, so a guard that reads commands cannot see it (worth a planner look before the guard adapter task); (4) a linked-worktree workspace-write run can commit only with --add-dir on both .git and .git/worktrees/<name>; (5) ${CLAUDE_PLUGIN_ROOT} is not expanded in MCP args, which the ai-sdlc plugin's MCP server entry uses; (6) plugin agents are not registered, so the doc names pipeline prompts. No run used a model. Not tested: hooks inside subagents, and user or project hooks. cross-harness-review.md and the two Codex reviewer agents still mention 0.128.0 (outside this task). The task file's status change to In Progress was already in the worktree and is left uncommitted for finalize; the pre-push task-move step reported AISDLC-1914 as not found in backlog/tasks/ and skipped, so check that finalize moves it.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4236 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
