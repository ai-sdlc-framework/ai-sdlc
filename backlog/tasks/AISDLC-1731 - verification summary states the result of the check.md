---
id: AISDLC-1731
title: 'fix(pipeline-cli): verification summary states the result of the check'
status: In Progress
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

- [ ] #1 A passing check followed by a warning is summed up as passed, with the count when one is recognized.
- [ ] #2 A failed command and a skipped command are summed up as such.
- [ ] #3 The completed task and the pull request body show the same summary.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3639.
