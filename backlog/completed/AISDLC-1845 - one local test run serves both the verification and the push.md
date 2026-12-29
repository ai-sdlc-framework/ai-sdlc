---
id: AISDLC-1845
title: 'feat(pipeline-cli): one local test run serves both the verification and the push'
status: Done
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

- [x] #1 A push right after a passing verification of the same tree and base starts no test run and takes no slot (test).
- [x] #2 A changed tree, merge base, threshold file or scope runs the gate (test for each).
- [x] #3 A missing or unreadable record runs the gate (test).
- [x] #4 A coverage failure is reported by the verification step with the same message the gate gives today (test).
- [x] #5 A record inside the branch is ignored (test).
- [x] #6 The PR body compares the measured time of verification plus push before and after on one task.

## Context

- **Request.** The operator asked on 2026-12-28 that a pull request lands in about one hour instead of six, and that the longest gaps are found and reduced.
- **Measurement.** 97 task pull requests merged from 2026-12-25 to 2026-12-28: 183 of 269 hours were spent as a draft. In the draft stage 33% of the time no session was running, 31% an executor waited on a background command, 15% was writing code and 3% was review.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Decisions.** DEC-0282 (early copy of the coverage gate) stays in force.
- **Related.** AISDLC-1830 edits `verify-commands.ts` and removes the full runs that caused 5.0 of 6.5 logged waiting hours. Start after it lands.

## Final Summary

## Summary

The pass record now survives the pipeline's own commits. It ignores `backlog/` and `.ai-sdlc/reviews/`, both in the tree it is bound to and in the dirty-worktree check, so a push after the task status, review ledger and task-move commits starts no test run. A new test follows that order: uncommitted status edit, verify, commit, push.

## Changes

- scripts/pre-push-patch-coverage.mjs
- scripts/pre-push-patch-coverage.test.mjs
- pipeline-cli/src/steps/verify-gate-pass.test.ts
- docs/operations/quality-gate.md

## Design decisions

Committed only; the orchestrator pushes. I did not rebase in this round. On this worktree, with the task status and review ledger still uncommitted, cli-verify passed in 808 s (including the wait for a verify slot). The gate script then skipped the test run in about 1 s. This was a direct run of the gate script, not a real push. I updated the PR body's measurement and limit sections for AC 6. The before and after figures come from separate runs on a loaded host. A commit outside `backlog/` and `.ai-sdlc/reviews/`, or a rebase onto a moved `origin/main`, still runs the gate, as AC 2 requires. The uncommitted task-file status edit and the untracked review ledger in the worktree are pipeline-owned and I left them in place.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (19472 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
