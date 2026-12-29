---
id: AISDLC-1916
title: 'feat(plugin): the guards read Claude Code and Codex tool calls through one adapter'
status: In Progress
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

- [ ] #1 One shared table runs every guard case in the Claude Code form and in the Codex form, and both give the same decision.
- [ ] #2 A patch that touches one allowed and one blocked file is denied, for add, update, delete and either side of a move (test).
- [ ] #3 An unknown Codex tool and an unreadable patch are denied in a task worktree (test).
- [ ] #4 A Codex call without a role in a task worktree is denied; with the developer role the same allowed call passes (test).
- [ ] #5 A launch value that claims a wider role than the roster does not widen a Claude Code session (test).
- [ ] #6 The existing guard tests pass without edits to their expectations.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). "Guard adapter" and "Role" in the Proposal, and Phase 1. No control is loosened.
- **Condition.** Starts only when Phase 0 shows that a hook can deny a patch.
- **Limit.** Codex calls tool hooks "a useful guardrail, not a complete enforcement boundary", so the sandbox and branch protection stay.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
