---
id: AISDLC-1502
title: "Delete the open-PR limit, its ceiling and park-pr/unpark-pr (DEC-0467)"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - deletion
dependencies: []
references:
  - pipeline-cli/src/hierarchy/open-pr-limit.ts
  - pipeline-cli/src/hierarchy/park.ts
  - pipeline-cli/src/hierarchy/ephemeral-tick.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/land-eligible.ts
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/hierarchy/drain-stall.ts
  - pipeline-cli/src/hierarchy/pr-rows.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/cli/dispatch.ts
  - pipeline-cli/src/dispatch/board.ts
  - docs/operations/cli-hierarchy.md
  - docs/operations/merge-without-queue.md
---

## Description

Operator ruling DEC-0467 (2026-12-04, option `delete`; filed in PR #3291 — must be on `main` before this merges): delete the whole open-PR limit. That is the counted limit (DEC-0373, AISDLC-1189), the absolute ceiling (DEC-0396, AISDLC-1234) and `park-pr` / `unpark-pr` (AISDLC-1480), whose only purpose was freeing slots under the limit. DEC-0467 supersedes DEC-0373 and DEC-0396; DEC-0398 is moot.

Why: in arcana-website (plugin 0.49.0) the limit and park stopped PRs shipping for days, worst with several people on one repo. Park state is a field on a landing record under the gitignored `.ai-sdlc/dispatch/`, so it binds only one checkout; it has no release condition or expiry; the planner cannot unpark. #518 stayed parked, CLEAN and approved, two days after the PR it made room for merged.

**Five-step review (requirements first).**
1. Question: the requirement "bound unmerged task PRs" is withdrawn by the operator (DEC-0467). `executors.max`, the budget pacer, load headroom and the scale ceiling still bound executors.
2. Delete: the limit, the ceiling, park/unpark, the `parked` landing field and every reader, `executors.openPrLimit` and `AI_SDLC_OPEN_PR_LIMIT`.
3. Simplify: keep the land-and-repair-before-spawn ordering and the reconcile lock; move the lock out of `open-pr-limit.ts`.
4. Accelerate: none.
5. Automate: none new; delete the tests of removed behaviour.

Deletion map (from a read-only survey at main 94295e771; re-check line numbers):
- `hierarchy/open-pr-limit.ts`: delete lines ~1-141 (`resolveOpenPrLimit`, `countedTaskPrs`, `openPrState`, `formatOpenPrs`, `openPrHoldReason`). Lines ~142-203 are the reconcile lock: move to a new module (e.g. `hierarchy/reconcile-lock.ts`) and update importers `cli/dispatch.ts:241`, `hierarchy/dispatch-loop.ts:104`. Move its tests (`open-pr-limit.test.ts` ~267-305) with it; delete the rest of that test file.
- `hierarchy/park.ts` and `park.test.ts`: delete.
- `hierarchy/ephemeral-tick.ts`: remove the `openPrs` dep (~34-35), `heldForOpenPrs` (~56-57) and the at-limit hold (~198-233).
- `hierarchy/dispatch-loop.ts:~923`: drop the hold-reason log line.
- `hierarchy/status.ts`: import ~73, field ~165, value ~535, `OPEN PRS` line ~599, `!l.parked` filters ~472/479.
- `hierarchy/reconcile.ts`: `parked`/`ParkMark` ~189-201, `isParked` ~204, skip block ~1304-1309.
- `hierarchy/land-eligible.ts` ~29/171, `hierarchy/drain-stall.ts` ~14/287, `hierarchy/pr-rows.ts` ~127-131.
- `cli/hierarchy.ts`: imports ~76/79, help text ~307-308 and ~434-438, `park-pr`/`unpark-pr` cases ~1326-1349, `openPrs:` dep ~1679.
- `dispatch/board.ts:~1138` `isReEntering`: delete if its only caller was `open-pr-limit.ts`.
- Not in scope, keep: `dispatch/board-park.test.ts` (inflight manifest parking, unrelated), the "board ceiling" in the EXECUTOR CAP line (scale.json, AISDLC-1083), `executors.max`, the `ai-sdlc/hold` label, `cli-hierarchy hold`, draft handling.

Adopters: a stale `executors.openPrLimit` key or `AI_SDLC_OPEN_PR_LIMIT` is ignored silently (readers pick named keys; same as AISDLC-1463). Existing `parked` fields on landing records become inert, so those PRs reconcile again; say so in the PR body for release notes.

## Context

No knowledge entries matched (`cli-context query "open-PR limit park dispatch"`). Records: DEC-0467, DEC-0373, DEC-0396, DEC-0398; tasks AISDLC-1189, AISDLC-1234, AISDLC-1480.

## Acceptance Criteria
- [ ] #1 `open-pr-limit.ts` limit code, `park.ts`, the `parked` landing field and all their readers are gone; `grep -rn "openPrLimit\|countedTaskPrs\|park-pr\|unpark-pr\|isParked\|ParkMark\|AI_SDLC_OPEN_PR_LIMIT" pipeline-cli/src ai-sdlc-plugin docs` returns nothing.
- [ ] #2 The reconcile lock lives in its own module with its existing tests, and `cli-dispatch` and the dispatch loop still take it.
- [ ] #3 A tick claims a new task regardless of how many task PRs are open (Vitest: 10 open delivered task PRs, `executors.max` 3 with one free executor, a queued task is claimed); land-and-repair still runs before the claim.
- [ ] #4 `cli-hierarchy status` prints no `OPEN PRS` line and no parked markers; the existing status tests are updated.
- [ ] #5 `docs/operations/cli-hierarchy.md` drops the open-PR limit and park/unpark sections and keeps the land/repair/spawn ordering and lock text; `docs/operations/merge-without-queue.md` drops "Open task PR bounds".
- [ ] #6 `grep -rl "open-pr-limit" backlog/ docs/` inbound references are fixed in the same commit; `pnpm dark-code:check` passes.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
