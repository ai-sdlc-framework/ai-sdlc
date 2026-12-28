---
id: AISDLC-1832
title: 'fix(hierarchy): a review check that ran before its verdict record arrived is rerun, not sent back to a developer'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - hierarchy
  - pipeline-cli
  - bug
priority: high
dependencies:
  - AISDLC-1821
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reconcile.test.ts
  - pipeline-cli/src/hierarchy/pr-state.ts
  - pipeline-cli/src/attestation/verdict-check.ts
---

## Description

**Problem.** On a new pull request the check `Review verdict (code PRs)` can fail with `no-record` although both reviewers approved. The reconciler then reports `real-failure` and queues a full developer round, when a rerun of the one failed check is enough.

**Evidence, 2026-12-28 UTC.**

| PR | Branch pushed | Record commit created | Check failed | Result |
|---|---|---|---|---|
| #4279 | 03:50:26 | 03:50:31 | 03:52:02 | `real-failure`, a developer round; merged at 06:02 |
| #4283 | 06:04:31 | 06:04:35 | 06:06:28 | `real-failure`, task queued again |

For #4283, `cli-attestation verdict-check` on the same head printed `ok valid record` when run by hand later. The verdict check was the only failed check besides the rollup and the status it posts.

**Cause.**

1. For a new pull request, `ship.ts` pushes the branch, opens the pull request, then pushes the verdict ref in a second push (AISDLC-1270), because the record names the pull request number. That push goes through the pre-push hook, so under load it can arrive minutes later.
2. `verdictRefNewerThanCheck` in `reconcile.ts` (AISDLC-1232) compares the commit date of the record with the end of the check. The commit is made before the slow push starts, so its date is earlier than the check and the function answers false. The commit date does not say when the ref arrived.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the reconciler needs to know whether the record satisfies the check now, not when it was written. 2. Deleted: the commit date comparison and its GitHub read. 3. Simplified: one question, answered by the code CI uses. 4. Accelerated: one check is rerun in place of a developer round. 5. Automated: nothing new; the `rerun-stale-verdict-check` action exists.

- When `Review verdict (code PRs)` is red and the verdict ref of the head exists, evaluate the record with `checkVerdict`, using the same options CI uses for that pull request. The fact `staleVerdictCheck` is true only when the result is `ok`.
- Any lookup or evaluation error gives false, as today.
- Keep the limit of one rerun for each head. A second red result is handled as today.
- When another check also failed, classify the pull request as `real-failure`; the rollup, the status `ai-sdlc/attestation` and the verdict check itself do not count as another check.
- Do not change the merge gate, `verdict-check`, the pre-push hook or the push order in `ship.ts`.

## Acceptance Criteria

- [ ] #1 A test shows that a red verdict check with a record that is valid now, and a commit date before the end of the check, gives `rerun-stale-verdict-check`.
- [ ] #2 A test shows that a missing ref, an invalid record and a lookup error each give `real-failure`.
- [ ] #3 A test shows that a second red result on the same head is not rerun again.
- [ ] #4 A test shows that a red build check beside the red verdict check gives `real-failure`.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner on #4279 and #4283, 2026-12-28.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a check of open and completed tasks.
- **Related.** AISDLC-1232 added the rerun, AISDLC-1270 moved the record of a new pull request into a second push, AISDLC-1237 covers a draft made ready before its record exists.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** The rerun runs the unchanged CI check, which alone decides, so no control is weakened.
