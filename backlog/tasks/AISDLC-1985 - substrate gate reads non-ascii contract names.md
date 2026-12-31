---
id: AISDLC-1985
title: 'fix(ci): the substrate gate reads base contracts with non-ASCII names'
status: To Do
assignee: []
created_date: '2026-12-31'
labels:
  - rfc-0028
  - substrate
  - ci
priority: low
dependencies:
  - AISDLC-1943
references:
  - scripts/check-substrate-contract.mjs
  - scripts/check-substrate-contract.test.mjs
assumes:
  - RFC-0028
dispatchable: true
---

## Description

**Problem.** `loadBaseContracts` in `scripts/check-substrate-contract.mjs` lists the contracts of the base ref with `git ls-tree --name-only` and splits the output on newlines. Git quotes a name that holds non-ASCII characters by default (`core.quotePath`), so the line ends in `.json"` and the `.json` filter drops it. The preserved-lock check (assertion 8, added by AISDLC-1943 in PR #4562) then never sees that contract, and a pull request that removes a lock from it passes the gate.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the lock check must cover every contract on the base ref, whatever its file name. 2. Deleted: nothing. 3. Simplified: NUL-separated output needs no unquoting. 4. Accelerated: nothing. 5. Automated last: no new automation.

- Call `git ls-tree -z --name-only` and split on the NUL character.

## Acceptance Criteria

- [ ] #1 A contract whose file name holds a non-ASCII character is loaded from the base ref, and removing one of its locks fails the gate (test against a real git repository; the test fails without the fix).
- [ ] #2 Contracts with ASCII names behave as before (existing tests pass).
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Minor review finding left open in the verdict of AISDLC-1943 (#4562), confirmed by the planner in the merged code. DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers this.
