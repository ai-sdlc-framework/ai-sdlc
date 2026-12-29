---
id: AISDLC-1830.1
title: 'fix(pipeline-cli): a verify command cut off by its timeout is not recorded as passed'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - verify
priority: high
dependencies: []
references:
  - pipeline-cli/src/steps/verify-commands.ts
---

## Description

**Problem.** `runVerifyCommands` sets `timedOut` only when the exit code is not 0 (`const timedOut = r.code !== 0 && ...`). A child that traps SIGTERM and exits 0 when the timeout kills it is therefore recorded as passed, although its run was cut off.

**Seen.** On 2026-12-28, during AISDLC-1830 (PR #4313), the `pipeline-cli` coverage step was recorded with exit 0, no test counts and no `coverage-final.json`. The patch coverage gate then failed with "no coverage data found" and sent the task back to the developer, who changed no code. The leftover coverage folder spanned 20 minutes, which matches `DEFAULT_VERIFY_TIMEOUT_MS`. The developer reproduced with plain Node that `execFile` reports no error when a timed-out child traps SIGTERM and exits 0. That the 20 minute limit cut off this run is inferred from those facts.

## Acceptance Criteria

- [x] #1 A verify command that reaches its timeout is recorded as timed out and not passed, also when it exits 0 (test).
- [x] #2 A command that exits 0 before its timeout is recorded as passed, as before (test).
- [x] #3 The failure message for such a command says that it timed out (test).
- [x] #4 `pnpm build && pnpm lint && pnpm format:check` and the tests of the changed package pass.

## Final Summary

## Summary

A verify command that reaches its timeout is now recorded as timed out and failed, even if it traps SIGTERM and exits 0. Draft PR 4424 is open.

## Changes

- pipeline-cli/src/steps/verify-commands.ts
- pipeline-cli/src/steps/verify-commands.test.ts

## Design decisions

cli-verify passed before the final rebase (15364 pipeline-cli tests), and the pre-push hooks passed on the pushed commit. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1830.1/backlog/tasks/ has an uncommitted status change to In Progress that was there before my work. I left it out of the commit, so the task file still needs to move to backlog/completed/ in this PR.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1757 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
