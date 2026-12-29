---
id: AISDLC-1830.1
title: 'fix(pipeline-cli): a verify command cut off by its timeout is not recorded as passed'
status: In Progress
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

- [ ] #1 A verify command that reaches its timeout is recorded as timed out and not passed, also when it exits 0 (test).
- [ ] #2 A command that exits 0 before its timeout is recorded as passed, as before (test).
- [ ] #3 The failure message for such a command says that it timed out (test).
- [ ] #4 `pnpm build && pnpm lint && pnpm format:check` and the tests of the changed package pass.
