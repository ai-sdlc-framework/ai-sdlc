---
id: AISDLC-1755
title: 'fix(test): knowledge query latency test measures the query, not the machine load'
status: In Progress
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

- [ ] #1 The PR body gives the wall-clock and processor time p95 of one full `pnpm test` run, with the one-minute load at the start and the end.
- [ ] #2 The test asserts that the processor time p95 of 60 queries at 10,000 entries is under 200 ms; the limit, the percentile and the counts are unchanged.
- [ ] #3 A query made artificially slow by computation (over 200 ms of processor time) makes the test fail; the PR body shows how this was tried.
- [ ] #4 The test comment states what the test no longer catches.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0656, answered `cpu-time` on 2026-12-25.
- **Related.** AISDLC-1749 does the same for the claim-wait and idle tests; it does not touch this file.
- **Knowledge store.** `cli-context query "retrieval benchmark p95 latency test under machine load"` returned no entries on 2026-12-25.
