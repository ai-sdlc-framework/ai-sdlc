---
id: AISDLC-1964
title: 'fix(pipeline-cli): a cut-off command output is not read as a complete CI log'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - dispatch
  - ci
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/system-runner.ts
  - pipeline-cli/src/hierarchy/system-runner.test.ts
  - pipeline-cli/src/hierarchy/ci-round.ts
  - pipeline-cli/src/hierarchy/ci-round.test.ts
---

## Description

**Problem.** When CI fails, the automatic CI round sends the executor a note with the end of the failing log. On #4451 the note held only schema warnings and passing tests. It did not name the failing test.

**Cause.** `createSystemRunner` in `pipeline-cli/src/hierarchy/system-runner.ts` captures at most 4 MiB of output (`MAX_BUFFER`). The failing log of #4451 is 5,641,577 bytes. At the cap Node stops the command and sets `result.error.code` to `ENOBUFS`, but `gh` still exits with status 0. The runner ignores the error, so `buildCiRoundNote` reads the first 4 MiB as the whole log and takes its tail from the middle.

`tailLog` itself is correct: run on the whole log, it returns the `::error` line with the test name and the assertion.

`gatherPrFacts` in `pr-facts.ts` reads the same log with the same runner, so it can miss the failing line too.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the note must carry the failing test, and the end of the whole log already does. 2. Deleted: the idea of a new parser that searches the log for failures. 3. Simplified: one larger limit and one error check in the runner. 4. Accelerated: the executor starts with the cause and does not have to fetch the log again. 5. Automated last: tests cover both cases.

- Raise `MAX_BUFFER` to 64 MiB, the limit `self-update.ts` already uses.
- `createSystemRunner` returns `status: null` when the output passed the limit, as `createSystemAsyncRunner` already does, and says in `stderr` that the output was cut off.
- `buildCiRoundNote` then uses its existing text for a log that could not be fetched. It never shows the tail of a cut-off log.

## Acceptance Criteria

- [x] #1 A command that prints more than the old 4 MiB and exits 0 returns its whole output with status 0 (test).
- [x] #2 A command whose output passes the limit but exits 0 returns `status: null`, and `stderr` says the output was cut off (test).
- [x] #3 With a failed log over 4 MiB whose only failing test is named near the end, the note of `buildCiRoundNote`, run through the real runner, names that test (test).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Evidence.** #4451 at head a2d2e8ef9, gate run 52608380791, job 162792289874. The note's log ends at 20:42:25; the real log ends at 20:48:44. Reading the run with a 4 MiB limit gives status 0, `ENOBUFS` and 4,259,840 bytes; with 64 MiB it gives status 0 and 5,641,577 bytes.
- **Origin.** The note was added by AISDLC-1231. No knowledge entry covers it (`cli-context query` returned none).
- **Not covered.** Of 25 notes from the last 10 days, 17 say the log could not be fetched. This cap does not explain them, because `gh` exits 0 at the cap.
- **Control.** This fixes a fault and loosens no control (class a).

## Final Summary

## Summary

The system command runner now captures up to 64 MiB, and output cut off at the limit returns `status: null` with a message in `stderr`, so a truncated CI log is no longer read as complete. Draft PR opened.

## Changes

- pipeline-cli/src/hierarchy/system-runner.ts
- pipeline-cli/src/hierarchy/system-runner.test.ts
- pipeline-cli/src/hierarchy/ci-round.test.ts

## Design decisions

cli-verify passed (15518 pipeline-cli tests) on base 21a56572d; the branch was then rebased onto cf70543c0 (an orchestrator-only change) and verification was not re-run after the rebase. `createSystemRunner` and `createSystemAsyncRunner` take an optional `maxBuffer` so tests can reach the limit with small output. `createGitRunner` shares the constant, so its limit is now 64 MiB too, but it still drops output past the limit without changing the exit status; I left that so a successful push with very large hook output is not reported as failed. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1964/backlog/tasks has an uncommitted status change (To Do to In Progress) that I did not make and did not commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1798 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
