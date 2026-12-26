---
id: AISDLC-1794
title: 'fix(pipeline-cli): a fork contributor reads a true and plain status'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - ucvg
  - bug
priority: medium
dependencies:
  - AISDLC-1760
references:
  - pipeline-cli/src/hierarchy/fork-watch.ts
  - pipeline-cli/src/hierarchy/fork-watch.test.ts
  - pipeline-cli/src/governance/fork-status.ts
  - pipeline-cli/src/pipeline/sandbox-runner.ts
  - docs/operations/untrusted-pr-gate.md
---

## Description

**Problem.** Three things that a contributor of a fork PR reads are wrong or missing.

- **Failing check after approval.** `deriveForkState` in `hierarchy/fork-watch.ts` returns `approved` before it looks at failed checks. The comment then says the next step is ours and the PR merges once every check is green. An approved PR with a failed check waits for a fix, and nobody is told.
- **Maintainer wording.** With AISDLC-1760, the status comment and the gate status show the sandbox stop message. For a sandbox error, `describeSandboxStop` in `pipeline/sandbox-runner.ts` ends with "See the Stage 2 log.", which is meant for maintainers.
- **Docs.** `docs/operations/untrusted-pr-gate.md` says that a sandbox without a test result is not a finding. It does not say that a stop at the time limit is reported to the contributor.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the status comment exists to say what happens next and who acts (AISDLC-1759), so it must be true. 2. Deleted: the log pointer in the contributor's text. 3. Simplified: the existing `checks-failed` sentence is used. 4. Accelerated: the contributor fixes the check without waiting. 5. Automated: nothing.

- An approved PR with a failed check, other than the verdict check and the gate jobs, gets the state `checks-failed`.
- The contributor's message for a sandbox error names no log. The maintainers' log and job summary keep the pointer.
- The gate doc says what a contributor reads after a sandbox stop: the time or resource limit that was reached, or that the run produced no result, and that the next step is ours.

## Acceptance Criteria

- [ ] #1 An approved PR with a failed check is `checks-failed` and does not count as waiting on maintainers (test).
- [ ] #2 An approved PR with no failed check stays `approved` (test).
- [ ] #3 The status comment and gate status of a sandbox error do not mention a log; the Stage 2 log still does (tests).
- [ ] #4 The gate doc describes the report of a sandbox stop.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The reviews of AISDLC-1759 noted the first point; the other two were found while reading the change of AISDLC-1760. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1759, AISDLC-1760 (dependency).
- **Control.** No check, approval or merge rule changes. Only what the contributor reads.
