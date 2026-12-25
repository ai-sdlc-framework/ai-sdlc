---
id: AISDLC-1755
title: 'fix(test): knowledge query latency test measures the query, not the machine load'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - tests
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/knowledge/retrieval/retrieval.test.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-775 asks for a p95 query latency under 200 ms at 10K entries; it catches a real slowdown and stays. 2. Deleted: the time the process waits for a processor, which the criterion never asked for. 3. Simplified: one clock is changed, nothing is added. 4. Accelerated: approved work is no longer pushed two or three times. 5. Automated: nothing new.

**Problem.** `p95 query latency is under 200 ms at 10K entries` in `pipeline-cli/src/knowledge/retrieval/retrieval.test.ts` asserts on wall-clock time. On 2026-12-25 it refused the push of the approved AISDLC-1736 at 244 ms and failed a later full run at 269 ms; AISDLC-1175, AISDLC-1727 and AISDLC-1733 record it too. The same queries run alone on the busy machine had a p95 under 15 ms. Why a full run is so much slower is not shown yet.

**Change.** First record the wall-clock time and the processor time (`process.cpuUsage()`) of the same 60 queries inside one full `pnpm test` run on a loaded machine. If the processor time p95 stays under 200 ms, assert on processor time and keep the 60 queries, the 95th percentile, the 10,000 entries and the 200 ms limit. Say in the test comment that the test no longer sees a query that became slow by waiting on a file or a service. If the processor time does not stay under the limit, change nothing, report both figures in the notes and stop.

## Acceptance Criteria

- [x] #1 The PR body gives the wall-clock and processor time p95 of one full `pnpm test` run, with the one-minute load at the start and the end.
- [x] #2 The test asserts that the processor time p95 of 60 queries at 10,000 entries is under 200 ms; the limit, the percentile and the counts are unchanged.
- [x] #3 A query made artificially slow by computation (over 200 ms of processor time) makes the test fail; the PR body shows how this was tried.
- [x] #4 The test comment states what the test no longer catches.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0656, answered `cpu-time` on 2026-12-25.
- **Related.** AISDLC-1749 does the same for the claim-wait and idle tests; it does not touch this file.
- **Knowledge store.** `cli-context query "retrieval benchmark p95 latency test under machine load"` returned no entries on 2026-12-25.

## Final Summary

## Summary

The knowledge query latency test now asserts on processor time (`process.cpuUsage()`) instead of wall-clock time. The 10,000 entries, 60 queries, p95 and 200 ms limit are unchanged, and the test comment states what it no longer catches. Draft PR opened.

## Changes

- pipeline-cli/src/knowledge/retrieval/retrieval.test.ts

## Design decisions

Measured in one full `pnpm test` run: wall-clock p95 45.7 ms, processor p95 16.1 ms; one-minute load 33.11 at the start and 36.92 at the end. That run did not reproduce a wall-clock p95 above 200 ms, so why earlier runs were much slower is still not shown. A busy loop added to the query made the test fail (528.839 ms); a 250 ms `Atomics.wait` passed, which is the stated blind spot. Both temporary edits were reverted. Full build, test, lint and format:check passed before the final rebase onto origin/main (AISDLC-1734 and AISDLC-1749 had landed); after it, only the build and the pre-push gates were run. The commit subject uses scope `pipeline-cli` because commitlint rejects `test`. The status change to In Progress in the AISDLC-1755 task file was already in the worktree and is left uncommitted for the orchestrator.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — skipped
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
