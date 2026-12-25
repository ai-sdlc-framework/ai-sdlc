---
id: AISDLC-1729
title: 'fix(pipeline-cli): Codex usage ingest keeps the --max-seconds limit'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - usage
priority: medium
dependencies: []
references:
  - pipeline-cli/src/cli/usage.ts
  - pipeline-cli/src/usage/ingest-claude.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the command promises to start no new work after the limit. 2. Deleted: nothing. 3. Simplified: one deadline for both phases. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** `cli-usage ingest --max-seconds` passes the limit to the Claude Code phase only. The Codex phase starts even when the first phase timed out, and it has no limit of its own (GitHub issue #3608).

**Change.** In `pipeline-cli/src/cli/usage.ts`, compute one deadline at the start of the command. Skip the Codex phase when it has passed, otherwise give it the time that is left; it stops between files and saves its position. Report a skipped or stopped Codex phase as timed out, not as failed.

## Acceptance Criteria

- [ ] #1 When the first phase times out, the Codex phase does not start.
- [ ] #2 A Codex scan that reaches the deadline stops between files, and the next run continues without loss or double counting.
- [ ] #3 A run inside the limit ingests both as today.
- [ ] #4 A timeout is not reported as a failed ingest.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3608.
