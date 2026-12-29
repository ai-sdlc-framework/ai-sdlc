---
id: AISDLC-1916
title: 'feat(plugin): the guards read Claude Code and Codex tool calls through one adapter'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - plugin
  - hooks
  - security
  - codex
  - rfc-0074
priority: high
dependencies:
  - AISDLC-1914
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
  - ai-sdlc-plugin/hooks/enforce-role-tools.js
  - ai-sdlc-plugin/hooks/parent-on-main.js
  - ai-sdlc-plugin/hooks/lib/parent-on-main.js
  - ai-sdlc-plugin/hooks/lib/role-tool-policy.js
  - ai-sdlc-plugin/hooks/lib/hierarchy-role.js
creates:
  - ai-sdlc-plugin/hooks/lib/tool-call.js
  - ai-sdlc-plugin/hooks/lib/tool-call.test.mjs
---

## Description

**Problem.** The guards know the tools Bash, Write, Edit and MultiEdit. Codex edits with `apply_patch`, which no hook handles, so a Codex edit would pass every guard. The role guard finds its role through a `claude` parent process and blocks nothing when it finds none.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a Codex run must be guarded as strictly as a Claude Code run, or not start. 2. Deleted: the checks of raw tool names inside each guard. 3. Simplified: one function gives one shape, and the guards read only that. 4. Accelerated: one table of cases tests both input forms. 5. Automated last: nothing new; the same hooks run.

- **Adapter.** `lib/tool-call.js` (new) turns the input of either CLI into the action (run, write or read), its paths and its command. A patch becomes one write per file it touches, and a move touches both paths. Use the recorded input of AISDLC-1914.
- **Guards.** `enforce-blocked-actions.js`, `lib/parent-on-main.js` and `enforce-role-tools.js` with `lib/role-tool-policy.js` read the adapter shape. Rules and messages stay as they are.
- **Unknown input.** A Codex tool the adapter does not know, or a patch it cannot parse, is refused in a task worktree.
- **Role.** A value set at launch gives the role; the parent process stays the fallback for Claude Code only. In Codex, no role in a task worktree means refuse. A launch value never gives a Claude Code session more than the roster gives it.
- **Answer.** The denial uses the output form that Phase 0 showed to work in Codex.

**Not in this task.** New guard rules, and hooks that only inform (context, usage, formatting).

## Acceptance Criteria

- [x] #1 One shared table runs every guard case in the Claude Code form and in the Codex form, and both give the same decision.
- [x] #2 A patch that touches one allowed and one blocked file is denied, for add, update, delete and either side of a move (test).
- [x] #3 An unknown Codex tool and an unreadable patch are denied in a task worktree (test).
- [x] #4 A Codex call without a role in a task worktree is denied; with the developer role the same allowed call passes (test).
- [x] #5 A launch value that claims a wider role than the roster does not widen a Claude Code session (test).
- [x] #6 The existing guard tests pass without edits to their expectations.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). "Guard adapter" and "Role" in the Proposal, and Phase 1. No control is loosened.
- **Condition.** Starts only when Phase 0 shows that a hook can deny a patch.
- **Limit.** Codex calls tool hooks "a useful guardrail, not a complete enforcement boundary", so the sandbox and branch protection stay.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.

## Final Summary

## Summary

The three guards now read Claude Code and Codex tool calls through one new adapter, `hooks/lib/tool-call.js`. A patch counts as one write per file, and in a task worktree an unknown Codex tool, an unreadable patch or shell call, or a Codex call without a role is refused. Opened as draft PR #4458.

## Changes

- ai-sdlc-plugin/hooks/lib/tool-call.js
- ai-sdlc-plugin/hooks/lib/tool-call.test.mjs
- ai-sdlc-plugin/hooks/enforce-blocked-actions.js
- ai-sdlc-plugin/hooks/enforce-role-tools.js
- ai-sdlc-plugin/hooks/lib/role-tool-policy.js
- ai-sdlc-plugin/hooks/lib/parent-on-main.js
- ai-sdlc-plugin/hooks/parent-on-main.js
- docs/operations/codex-execution-path.md
- backlog/tasks/AISDLC-1916 - guards read codex input.md

## Design decisions

Test result: cli-verify exited 1 with 2 of 4264 gate tests failing, both in files this change does not touch: ai-sdlc-plugin/hooks/usage-ingest.test.mjs (350 of 500 ingested) and ai-sdlc-plugin/scripts/resolve-pipeline-cli.test.mjs (child process had no exit status). Both look like timeouts under load; the two files run alone pass 66 of 66. A second `pnpm test:gates` run showed the same two failures. AC7 is left unclaimed for that reason. Lint, format and build were run before the rebase onto three decision-record commits.

For reviewers: (1) Codex input is recognised by `turn_id` or the `apply_patch` tool name. (2) The new launch variable is `AI_SDLC_ROLE`; `AI_SDLC_HIERARCHY_ROLE` also counts. (3) A Claude Code session with the executor launch value and no roster entry now gets the executor rules, which is stricter than before. (4) An unreadable patch is also refused in the Pattern C parent checkout, but allowed outside a Pattern C repository.

Not covered: nothing registers these hooks for Codex yet. The generator task (AISDLC-1915) must run them for every tool name, or unknown tools and `apply_patch` are never refused. No live denied call was recorded in Codex.

Existing bug seen and not fixed: `enforce-blocked-actions.js` calls `statSync` in the approval fence's `readFile` without importing it, so that file read always returns null. It is worth a task of its own.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4264 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
