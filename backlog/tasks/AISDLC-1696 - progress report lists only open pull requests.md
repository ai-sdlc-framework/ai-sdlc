---
id: AISDLC-1696
title: "fix(pipeline-cli): the dispatch progress report lists only open pull requests"
status: In Progress
priority: low
labels:
  - bug
  - hierarchy
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reconcile.test.ts
---

## Description

The periodic `Progress:` report that dispatch sends to the planner lists pull requests that were closed without landing, with their last failure state. On 2026-12-23 it listed 18 pull requests (#1705 to #3815) as `real-failure`, `behind-or-dirty` or `no-match`. GitHub reports all 18 as CLOSED, the oldest since 2026-11-01. The planner has to check them each time, and a real failure would be hard to spot among them.

`summariseLanding` in `reconcile.ts` keeps every landing record without `landed`. It does not look at `closedUnlanded`, which reconcile already writes when a pull request closes without landing, and which `pr-rows.ts`, `status.ts` and `handoff-readers.ts` already check.

## Context

- Knowledge store: no entry for this topic (`cli-context query`, 2026-12-23).
- The records of #2209, #3376 and #3815 were read and each has `closedUnlanded` set.

**Five-step review (requirements first).** 1. Requirement questioned: the report exists to show pull requests that still need something; a closed one does not. 2. Delete: closed records leave the line; the landing files stay. 3. Simplify: use the existing `closedUnlanded` field, with no new state and no GitHub call. 4. Accelerate: the planner stops re-checking old pull requests. 5. Automate: one test pins it.

**Fix.** In `summariseLanding`, also leave out records with `closedUnlanded` set. The rate-limited count uses the same list, so it follows.

## Acceptance Criteria

- [ ] #1 `summariseLanding` leaves out a record with `closedUnlanded` set and still lists an open one; a test covers both in one board.
- [ ] #2 A closed record in state `rate-limited` is not counted in the `rate-limited:` part (test).
- [ ] #3 No landing record is deleted or rewritten by this change.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
