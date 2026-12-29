---
id: AISDLC-1845
title: 'feat(pipeline-cli): one local test run serves both the verification and the push'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
priority: high
dependencies:
  - AISDLC-1830
  - AISDLC-1844
references:
  - scripts/pre-push-patch-coverage.mjs
  - pipeline-cli/src/steps/verify-commands.ts
  - pipeline-cli/src/runtime/verify-slots.ts
  - docs/operations/quality-gate.md
---

## Description

**Problem.** The pipeline runs the affected tests in its verification step. The push then runs the tests of each touched package again, with coverage, in the pre-push patch coverage gate. A push of an unchanged commit repeats it.

**Evidence.** In the timing log from 2026-12-28 02:14Z to 17:00Z the gate ran 44 times for 16 tasks, between one and four times per task. It took 8.0 hours, of which 4.4 were waiting for a verify slot. Without the wait one run took 3.3 minutes at the median and 11.5 at the 90th percentile.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the early coverage signal is wanted (DEC-0282), a second test run is not. 2. Deleted: the repeated run for content that already passed. 3. Simplified: one run gives both results. 4. Accelerated: one slot wait and one test run less per push. 5. Automated: nothing new.

- When the verification step tests a package that the coverage gate would cover, run it with coverage and check the patch coverage there.
- Record the pass with the tree hash of the commit, the merge base, the threshold file and the scope. The pre-push gate skips its test run only when a record matches all of them. A missing, unreadable or different record runs the gate as today.
- Keep the record outside the repository tree, so a branch cannot supply its own.
- Do not change the threshold, the CI gate or the skip variables.

## Acceptance Criteria

- [ ] #1 A push right after a passing verification of the same tree and base starts no test run and takes no slot (test).
- [ ] #2 A changed tree, merge base, threshold file or scope runs the gate (test for each).
- [ ] #3 A missing or unreadable record runs the gate (test).
- [ ] #4 A coverage failure is reported by the verification step with the same message the gate gives today (test).
- [ ] #5 A record inside the branch is ignored (test).
- [ ] #6 The PR body compares the measured time of verification plus push before and after on one task.

## Context

- **Request.** The operator asked on 2026-12-28 that a pull request lands in about one hour instead of six, and that the longest gaps are found and reduced.
- **Measurement.** 97 task pull requests merged from 2026-12-25 to 2026-12-28: 183 of 269 hours were spent as a draft. In the draft stage 33% of the time no session was running, 31% an executor waited on a background command, 15% was writing code and 3% was review.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Decisions.** DEC-0282 (early copy of the coverage gate) stays in force.
- **Related.** AISDLC-1830 edits `verify-commands.ts` and removes the full runs that caused 5.0 of 6.5 logged waiting hours. Start after it lands.
