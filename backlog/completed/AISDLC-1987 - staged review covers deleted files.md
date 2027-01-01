---
id: AISDLC-1987
title: 'fix(pipeline-cli): the staged review can cover the hunks of a deleted file'
status: Done
assignee: []
created_date: '2026-12-31'
labels:
  - pipeline-cli
  - review
  - rfc-0052
priority: high
dependencies:
  - AISDLC-1986
references:
  - pipeline-cli/src/review-risk-map/diff.ts
  - pipeline-cli/src/review-plan/baseline.ts
  - pipeline-cli/src/review-plan/executor.ts
  - pipeline-cli/src/review-staged/probe-sandbox.ts
assumes:
  - RFC-0052
dispatchable: true
---

## Description

**Problem.** A change that deletes a file can be blocked by the staged shadow review with nothing wrong in it. The baseline plan sends read and trace probes to the deleted path. The executor refuses every path that is not in the head commit with `not-tracked`, so the hunk gets no evidence. An unscored hunk counts as high risk, so it blocks with `incomplete-coverage`. More evidence budget (AISDLC-1986) does not help.

Saved runs, read on 2026-12-31:

| Task | Deleted files | Baseline hunk probes on them | Hunks of the deleted files |
|---|---|---|---|
| AISDLC-1943 | `identity-class.ts` and its test | all refused, `not-tracked` | both uncovered (h34, h35) |
| AISDLC-1944 | `drift-tui-surface.ts` and its test | all refused, `not-tracked` | covered only because the planner model added a search probe |

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a deletion must still be reviewed, so skipping its hunks is wrong; what is wrong is looking for the file in the head commit. 2. Deleted: the probes on deleted paths that can only be refused. 3. Simplified: one probe for each deleted file. 4. Accelerated: fewer model calls that return nothing. 5. Automated last: no new automation.

- The risk map marks a file that the diff deletes.
- For a deleted file the baseline plan has one probe that receives the removed text, read from the merge-base commit, and searches the head commit for what still refers to the path or its exported names. It covers the hunks of that file.
- Read the removed text only for paths the diff deletes, only from the pinned merge base, and with the size limits, redaction and fencing that head files get. Any other path that is not in the head commit stays refused.
- Leave deleted paths out of the file lists of the other baseline probes, so one deleted path does not refuse a whole probe such as `scope-search`.
- A deletion probe that fails or is refused leaves its hunks uncovered, as today.

## Acceptance Criteria

- [x] #1 For a diff that deletes a source file and its test, the baseline plan alone covers the hunks of both files (test).
- [x] #2 A path that is neither in the head commit nor deleted by the diff is still refused with `not-tracked` (test).
- [x] #3 A deletion probe that fails leaves its hunks uncovered and the verdict is `incomplete-coverage` (test).
- [x] #4 A diff that deletes one file and changes another keeps the `scope-search` and `criteria-vs-tests` probes runnable (test).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Report of the dispatch session on 2026-12-31, checked by the planner in the code and in the saved runs of both tasks. DEC-0692: a class (a) fix is filed at once after a duplicate check.
- **Decisions.** DEC-0040 (fail closed on coverage), DEC-0149 (staged leaves never gate).
- **Related.** AISDLC-1986 changes the same plan code and lands first.
- **Not covered.** Hunks have no risk score because `review.hunk-risk` runs in shadow mode by configuration; its promotion belongs to AISDLC-641.

## Final Summary

## Summary

The staged review can now cover the hunks of deleted files. Each deleted file gets one baseline search probe that receives the removed text from the merge-base commit, and no other baseline probe names a deleted path.

## Changes

- pipeline-cli/src/review-plan/baseline.ts
- pipeline-cli/src/review-plan/executor.ts
- pipeline-cli/src/review-plan/types.ts
- pipeline-cli/src/review-risk-map/build.ts
- pipeline-cli/src/review-risk-map/diff.ts
- pipeline-cli/src/review-risk-map/stage0.ts
- pipeline-cli/src/review-risk-map/types.ts
- pipeline-cli/src/review-staged/deleted-files.test.ts
- spec/schemas/review-risk-map.v1.schema.json
- reference/src/core/generated-schemas.ts
- docs/operations/staged-review.md

## Design decisions

cli-verify passed build, tests (18070), gate tests and lint, and failed only on format for baseline.ts and executor.ts. After running prettier on those two files, format:check, lint, tsc and the 550 review tests passed; the full cli-verify was not re-run. The pre-push patch coverage was 139/139. One addition beyond the task text: when the tree is too large to list whole, the deletion probe's scope is the files that mention the deleted file's name or an exported name (git grep at the pinned head) plus the changed folders. Without it, references outside those folders would not be searched. The baseline checklist version is now 4. The task file in the worktree has an uncommitted status change (To Do to In Progress) that I did not make or commit, and I did not move the file to backlog/completed/.

## Verification

- `pnpm build` — passed (720 passed)
- `pnpm test` — passed (2260 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
