---
id: AISDLC-1965
title: 'fix(plugin): the guards refuse a Codex call they cannot read in every untrusted run'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - plugin
  - codex
  - security
  - rfc-0074
priority: high
dependencies:
  - AISDLC-1916
assumes: [RFC-0074]
references:
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
  - ai-sdlc-plugin/hooks/lib/tool-call.js
  - ai-sdlc-plugin/hooks/lib/tool-call.test.mjs
---

## Description

**Problem.** Three faults in `ai-sdlc-plugin/hooks/enforce-blocked-actions.js`, found in the review of AISDLC-1916 (#4458). The first two matter once Codex hooks are registered, which AISDLC-1915 does; none is registered today.

1. **An untrusted run can pass an unreadable Codex call.** The guard refuses an unreadable patch or an unknown Codex tool only when `inTaskWorktree(call)` is true. With `AI_SDLC_UNTRUSTED_RUN=1` outside a task worktree, the call is allowed, although it may write a protected path.
2. **An error while a Codex call is parsed does not block it.** `codexCall` is set after `parseToolCall` returns. If parsing throws, the hook exits 1 in a trusted run, and Codex runs a call whose hook exits with anything but 2.
3. **The approval fence reads no file.** The hook calls `statSync` but does not import it. The `ReferenceError` is caught, so each file reads as `null`. The fence fails closed: a comment review sent with `gh api ... --input <file>` is refused although it is allowed. No approval gets through.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: an untrusted run must fail closed on what the guard cannot read (AISDLC-720); its folder does not matter. 2. Deleted: nothing can be removed, the rule is only applied too narrowly. 3. Simplified: one more condition, one earlier assignment, one import. 4. Accelerated: fixed before the hooks are registered. 5. Automated last: tests run the real hook.

- Refuse when `call.refusal` is set and the run is untrusted or the call is in a task worktree. The message names the reason that applies.
- Set `codexCall` with `isCodexInput(input)` before `parseToolCall`, as `enforce-role-tools.js` does.
- Import `statSync`.

## Acceptance Criteria

- [x] #1 With `AI_SDLC_UNTRUSTED_RUN=1` and a cwd outside a task worktree, the real hook denies an unreadable `apply_patch`, a shell call without a command and an unknown Codex tool (test).
- [x] #2 The same calls in a trusted run outside a task worktree are still allowed, and a Claude Code call gives the same decision as before (test).
- [x] #3 An error thrown while a Codex call is parsed makes the hook exit 2 (test).
- [x] #4 The real hook allows a review sent with `--input` when the file holds the event COMMENT, and denies it when the file holds APPROVE (test).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Evidence.** Run on 2026-12-29 against the hook of main at 26d2724e9 in a scratch copy: with `AI_SDLC_UNTRUSTED_RUN=1`, a well-formed patch on `.ai-sdlc/agent-role.yaml` was denied, while an unreadable patch and an unknown tool gave exit 0 and no output. The COMMENT review with `--input` was denied, and allowed once `statSync` was imported; the APPROVE review was denied in both.
- **Fault 2** was read in the code, not reproduced.
- **Control.** Faults 1 and 2 tighten a control. Fault 3 restores the behaviour AISDLC-1758 describes and lets no approval through (class a).
- **Knowledge store.** `cli-context query` for "codex guard hooks untrusted" returned no entry.

## Final Summary

## Summary

The approval fence now trusts a body file only when the gh or HTTP call is the whole command: one segment, no `>` anywhere and no wrapper word before the client. The three reviewer commands are denied by the real hook, and a plain `--input` COMMENT review is still allowed.

## Changes

- ai-sdlc-plugin/hooks/enforce-blocked-actions.js
- ai-sdlc-plugin/hooks/lib/tool-call.js
- ai-sdlc-plugin/hooks/lib/tool-call.test.mjs
- ai-sdlc-plugin/hooks/lib/approval-fence.js
- ai-sdlc-plugin/hooks/lib/approval-fence.test.mjs

## Design decisions

Round 1 finding addressed in lib/approval-fence.js, which covers `gh api --input`, `graphql --input`, `-F query=@file` and curl or httpie body files. Beyond the finding, a file is also not read when its name needs shell expansion (`$`, backtick, glob, brace, leading `~`) or when an HTTP client has a flag that writes a file (for example curl `-o`). The cost is that a harmless call with a pipe, a redirect or a `cd` ahead of it is now refused when it sends a body file, as it was on main; the deny message says so. Pushed with --force-with-lease: the dispatch manifest had no resumed-round mark and origin/main had not moved, so no rebase was needed. The task file has an uncommitted status change to In Progress that I did not make, and .ai-sdlc/reviews/aisdlc-1965.jsonl is untracked; both are left as they were.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4303 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
