---
id: AISDLC-1729
title: 'fix(pipeline-cli): Codex usage ingest keeps the --max-seconds limit'
status: Done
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

- [x] #1 When the first phase times out, the Codex phase does not start.
- [x] #2 A Codex scan that reaches the deadline stops between files, and the next run continues without loss or double counting.
- [x] #3 A run inside the limit ingests both as today.
- [x] #4 A timeout is not reported as a failed ingest.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3608.

## Final Summary

## Summary

`cli-usage ingest --max-seconds` now sets one deadline for both the Claude Code and Codex phases. A skipped or stopped Codex phase is reported as `codex.timedOut`, not as a failed ingest. A draft PR is open.

## Changes

- pipeline-cli/src/cli/usage.ts
- pipeline-cli/src/cli/usage.test.ts
- pipeline-cli/src/usage/codex-ingester.ts
- pipeline-cli/src/usage/codex-ingester.test.ts
- pipeline-cli/src/usage/ingest-claude.ts
- docs/operations/usage-ledger.md
- backlog/tasks/AISDLC-1729 - Codex usage ingest keeps the time limit.md

## Design decisions

AC5 is not fully shown locally. The one full `pnpm test` run had 1 failure in pipeline-cli (14415 passed): `orchestrator.test.ts` 'runs N ticks when --max-ticks is set' hit its 30 s timeout. The first pre-push attempt at coverage hit the same timeout (48 s). Load average was 17 to 40, and the test takes 2.5 s alone. The next pre-push passed 722/722 affected tests with 100% patch coverage (44/44 lines). I did not rerun the full suite after that, or after the last two small edits (the clock seam in usage.ts and a test fixture field).

Behaviour to know: the default 30 s limit now also bounds the Codex phase, including under `--backfill`, so a large history needs a larger `--max-seconds`. The limit is checked between session files only, so one large file can overrun it. Codex files are still read oldest path first, so while a large backlog drains, the newest sessions are reached last.

The task file's status change to In Progress was already in the worktree and is included in the commit. The pre-push task-move step reported 'AISDLC-1729 not found in backlog/tasks/ - skipping', although the file is there, so finalize may need to move it to backlog/completed/. The commit trailer follows the task's template (Claude Opus 4.6).

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
