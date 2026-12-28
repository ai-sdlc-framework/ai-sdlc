---
id: AISDLC-1841
title: 'fix(pipeline-cli): question records can be opened for an RFC that is only in a worktree'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - decisions
  - pipeline-cli
priority: medium
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/catalog-root.ts
  - pipeline-cli/src/cli/decisions-rfc-questions.test.ts
---

## Description

**Problem.** `cli-decisions open-rfc-questions` (`pipeline-cli/src/cli/decisions.ts`) opens the decision records for the open questions of an RFC. Run from a linked worktree, it writes the records to that worktree but looks for the RFC file in the main checkout, because `--work-dir` is replaced by the main checkout before the handler reads it (`resolveCatalogRoot`). A new RFC exists only in the worktree, so the command always fails for it. `pnpm rfc:check` tells the author to run exactly this command, and it fails until the records exist.

**Evidence.** On 2026-12-28, in a linked worktree that held a new RFC file, the command was run with `-w` set to that worktree and answered `open-rfc-questions: no file for <the new RFC> under spec/rfcs`. `cli-decisions add` is no substitute, because it requires an evidence ledger.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a new RFC lands early as a draft with open questions, and each needs a record, so the command must work where the RFC is written. 2. Deleted: nothing. 3. Simplified: read the RFC from the same root the records are written to, which the handler already computes as `workDir`. 4. Accelerated: no hand-made records. 5. Automated: nothing new.

- In `pipeline-cli/src/cli/decisions.ts`, the `open-rfc-questions` handler reads the RFC file from the write root.
- Records that already exist are looked up in both the write root and the main checkout, so no question is recorded twice.

## Acceptance Criteria

- [ ] #1 A test with a real linked worktree shows that the command opens the records for an RFC that exists only in that worktree, and writes them there.
- [ ] #2 A test shows that a question whose record exists only in the main checkout is not recorded again.
- [ ] #3 A test shows that a second run in the worktree opens nothing.
- [ ] #4 A test shows that an RFC in neither place is still refused with the `no file for` message.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner while drafting the run history RFC.
- **Authority.** Class (a) fix filed under DEC-0692. It loosens no control.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 for the topic of that RFC and returned no entry.
