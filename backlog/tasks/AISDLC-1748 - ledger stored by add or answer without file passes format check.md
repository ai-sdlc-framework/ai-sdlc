---
id: AISDLC-1748
title: 'fix(pipeline-cli): a ledger stored by add or answer without --file passes format:check'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - decisions
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/cli/decisions-ledger.ts
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/cli/decisions-answer.ts
  - pipeline-cli/src/cli/file.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: evidence ledgers under `.ai-sdlc/decisions/evidence/` are checked by `pnpm format:check`; that stands, since they are reviewed in PRs. 2. Deleted: nothing; excluding the folder in `.prettierignore` would hide real diffs. 3. Simplified: one formatting call in the one function that stores a ledger locally. 4. Accelerated: no repair PR after a batch of answers. 5. Automated: the writer formats, nobody runs prettier by hand.

**Problem.** `storeLedgerLocally` (`pipeline-cli/src/cli/decisions-ledger.ts`) writes the text built with `JSON.stringify(..., null, 2)`. A ledger filed with `--file` is formatted (AISDLC-1474, `pipeline-cli/src/cli/file.ts`), and `evidence attach` formats one without `--file` (AISDLC-1661); `add` and `answer` without `--file` do not. Unformatted ledgers reached main at least four times and were repaired by hand: PR #3222, #3751 (13 files), #3923 (54 files) and #4021 (34 files). The last one stopped running tasks (DEC-0647).

**Change.** Every path that stores a ledger writes text that passes the repository's prettier, using the formatting the `--file` path already uses. Without prettier in the repository the text is written as today.

## Acceptance Criteria

- [ ] #1 A ledger stored by `cli-decisions add` and by `answer` without `--file` passes `prettier --check`; one test for each.
- [ ] #2 The `--file` and `evidence attach` paths give the same bytes as before.
- [ ] #3 A repository without prettier still stores the ledger.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Decision.** DEC-0647, answered `fix-main` on 2026-12-25 with this task as the fix of the cause.
- **Order.** Before AISDLC-1744, which changes the same writer.
- **Knowledge store.** `cli-context query "decision automation late-pr alarm planner notice evidence draft"` returned no entries on 2026-12-25.
