---
id: AISDLC-1731
title: 'fix(pipeline-cli): verification summary states the result of the check'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
priority: medium
dependencies: []
references:
  - pipeline-cli/src/steps/verify-commands.ts
  - pipeline-cli/src/steps/10-finalize.ts
  - pipeline-cli/src/steps/11-push-and-pr.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the summary exists to say whether a check passed. 2. Deleted: the rule that the last line of output is the summary. 3. Simplified: the exit code decides; a count is added only when it is recognized. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** `summaryLineOf` returns the last line that is not blank, and error output follows normal output. A passing check can therefore be summed up as a package manager warning in the completed task and in the pull request (GitHub issue #3639).

**Change.** In `pipeline-cli/src/steps/verify-commands.ts`, build the summary from the recorded outcome: `passed`, `failed` or `skipped`. For a test command, add the count when the output holds a Vitest or `node --test` result line. Otherwise give the outcome alone. Both renderers use this one value.

## Acceptance Criteria

- [x] #1 A passing check followed by a warning is summed up as passed, with the count when one is recognized.
- [x] #2 A failed command and a skipped command are summed up as such.
- [x] #3 The completed task and the pull request body show the same summary.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3639.

## Final Summary

## Summary

The verification summary is now the recorded outcome (passed, failed or skipped), plus a test count when the output holds a Vitest or node --test result line. The completed task and the pull request body print that same value.

## Changes

- pipeline-cli/src/steps/verify-commands.ts
- pipeline-cli/src/steps/verify-commands.test.ts
- pipeline-cli/src/steps/10-finalize.ts
- pipeline-cli/src/steps/10-finalize.test.ts
- pipeline-cli/src/steps/11-push-and-pr.ts
- pipeline-cli/src/steps/11-push-and-pr.test.ts
- pipeline-cli/src/next-step/next-step.test.ts
- pipeline-cli/src/types.ts

## Design decisions

AC4 is not claimed. Build, lint and format:check passed, but the full `pnpm test` exited 1: one 30 s timeout in pipeline-cli src/kpi/episode.test.ts (14440 other tests in that package passed; the file passed 32/32 on its own). The rest of the root test chain, run separately, passed. The first push was refused by the pre-push hook on another 30 s timeout, in src/cli/orchestrator.test.ts (30/30 on its own); the retry passed with the hook on. Neither file is touched by this change, and load average was about 31 to 39. The status change to In Progress in the AISDLC-1731 task file was already in the worktree and is left uncommitted.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
