---
id: AISDLC-1828
title: 'fix(pipeline-cli): a task held for main is released once its own failures pass'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - pipeline-cli
  - hierarchy
priority: high
dependencies: []
references:
  - pipeline-cli/src/steps/red-main-check.ts
  - pipeline-cli/src/hierarchy/red-main-recheck.ts
  - pipeline-cli/src/dispatch/red-main.ts
  - pipeline-cli/src/dispatch/resume.test.ts
---

## Description

**Problem.** On 2026-12-27 AISDLC-1810 (PR #4248) was parked as "waiting for main" with two failing tests. One was the roster test that AISDLC-1818 had already fixed on a newer main. The other, `reads a note file under the board dir, and refuses outside files and oversized ones` in `resume.test.ts`, passes on main in a normal checkout. The same pair was recorded for AISDLC-1778 (PR #4243) earlier that day.

**Cause 1, the test.** `runOnMain` checks main out under `os.tmpdir()`. The test uses `process.cwd()/package.json` as its example of a file outside the allowed folders, but `readNoteFile` allows everything under `os.tmpdir()`. In that checkout the example is allowed and the assertion on exit code 2 gets 1. Reproduced on 2026-12-27 by running the test from a copy of main under the temp folder: it fails there and passes in the main checkout.

**Cause 2, the record and the release.** `checkRedOnMain` returns every item that failed on main, not only those that also failed for the task. `checkParkedOnMain` then releases a task only when the whole command passes on main. One test that fails only in the temporary checkout therefore keeps every task parked for `pnpm test` until someone re-enters it by hand.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a parked task waits for the failures it shares with main, so other failures on main are no reason to hold it. 2. Deleted: the items main has and the task does not, from the record. 3. Simplified: the release asks the same question as the park, whether these items fail on main. 4. Accelerated: a task returns to the queue at the first main that has the repair. 5. Automated: nothing new.

- The test uses an existing file that is outside the board directory and outside `os.tmpdir()` wherever the checkout is, for example `process.execPath`.
- `checkRedOnMain` records only the items that failed for the task and in every run on main.
- The recheck releases a parked task when the command passes, or when its failures can be read and none of the recorded items is among them. A run that cannot be read still counts as not passed, and a refused slot wait still gives no check.
- Do not change when a task is parked, the two runs on main, the slot rules or the location of the checkout.

## Acceptance Criteria

- [ ] #1 The named test in `resume.test.ts` passes from a checkout under `os.tmpdir()` and from a normal checkout; state both runs in the PR.
- [ ] #2 A test shows that an item that fails on main but not for the task is not recorded.
- [ ] #3 A test shows that a parked task is released when the command still fails on main but none of its recorded items does.
- [ ] #4 A test shows that a parked task stays parked while one of its recorded items fails, and when the run cannot be read.
- [ ] #5 Two tasks parked for the same command with different items are judged separately (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Planner session of 2026-12-27, PR #4248 (AISDLC-1810).
- **Related.** AISDLC-1751 added the park and the release, AISDLC-1769 the slot refusal, AISDLC-1818 fixed the roster test.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-27.
- **Control.** A released task still runs its whole verification again and CI runs every test, so no check is weakened.
