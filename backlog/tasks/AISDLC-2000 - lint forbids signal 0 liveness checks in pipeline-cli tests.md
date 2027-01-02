---
id: AISDLC-2000
title: 'chore(pipeline-cli): lint refuses a signal 0 liveness check in a test, so zombies cannot fail the sandbox self-test again'
status: In Progress
assignee: []
created_date: '2027-01-01'
labels:
  - pipeline-cli
  - testing
  - ci
priority: medium
dependencies:
  - AISDLC-1981
references:
  - eslint.config.mjs
  - pipeline-cli/src/__test-helpers/is-running.ts
  - pipeline-cli/src/cli/hierarchy-tick-jobs.test.ts
dispatchable: true
---

## Description

**Problem.** A test that asks whether a killed process is gone with `process.kill(pid, 0)` passes on a developer machine and can fail in the sandbox container. The container has no init process, so a killed orphan stays a zombie, and signal 0 still reaches it. AISDLC-1760 fixed this once and added the helper `isRunning`. AISDLC-1981 (PR #4616) wrote the same check by hand again. Local verification and three review rounds passed; the sandbox self-test failed after 26 minutes in CI and cost the PR another round.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a test needs to know whether a process still runs, and `isRunning` answers that in every environment. 2. Deleted: hand-written liveness checks in pipeline-cli tests. 3. Simplified: one existing helper. 4. Accelerated: the fault shows in lint, in seconds, not in CI after 26 minutes. 5. Automated last: one lint rule, no new script.

- Add an ESLint `no-restricted-syntax` rule for `pipeline-cli/src/**/*.test.ts` that refuses a call `<object>.kill(<pid>, 0)`. Its message names `src/__test-helpers/is-running.ts` and says why.
- Exempt the test of the helper itself if it needs the call.
- Change `hierarchy-tick-jobs.test.ts` to use `isRunning`.

**Not in this task.** Production code, and the tests in `scripts/` and `ai-sdlc-plugin/`, which the sandbox self-test does not run.

## Acceptance Criteria

- [ ] #1 Lint fails on a pipeline-cli test that calls `process.kill(pid, 0)`, and the message names the helper; the PR body shows the output.
- [ ] #2 No test file in `pipeline-cli/src` other than the test of the helper calls `kill` with signal 0.
- [ ] #3 Lint still accepts `process.kill(pid, 'SIGKILL')` in a test.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers this.
- **Source.** DEC-0808 and CI run 53143315127 of PR #4616.
- **Order.** AISDLC-1981 replaces the check in `driver.test.ts` in its next round, so this task waits for it.
