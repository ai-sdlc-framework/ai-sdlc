---
id: AISDLC-1480
title: "The operator can park an open task PR: it leaves the open-PR count and planner routing, and still counts toward the ceiling"
status: Done
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - feature
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reconcile-lock.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

Operator ruling (2026-11-29, planner session): option A, operator-only park with the ceiling kept. Requested by the ai-sdlc-enterprise planner (pipeline-cli 0.47.0): their operator wants to park two stale drafts, #16 (ENT-5, unowned 99h) and #124 (ENT-8, unowned 24h), which hold 2 of 3 open-PR slots, so RFC-0002 runs one task at a time. #124 shows `stalledRoutes: 24`; #16 flips between no-match and behind-or-dirty every few ticks.

Today `countedTaskPrs` (`open-pr-limit.ts` ~62) excludes only landed, closedUnlanded and re-entering PRs; there is no operator-settable exclusion, and agents may not close PRs.

Why the limit exists: DEC-0373 (AISDLC-1189) bounds unmerged PRs in flight so conflicts stay rare; DEC-0396 (AISDLC-1234) narrowed the count to PRs waiting on review (re-entering ones drop out) and added the ceiling `openPrLimit + executors.max` on total open task PRs, so a fleet-wide bug cannot open unbounded doomed PRs. A parked dead draft is not waiting on review and not moving, so dropping it from the count matches DEC-0373/0396; keeping it under the ceiling preserves DEC-0396's protection.

Authority: dropping a PR from the count loosens `openPrLimit`; the operator ruled it operator-only. The CLI has no way to authenticate the operator, so operator-only is a mistake guard (same pattern as the dispatch-only reenter guard), not authentication.

**Five-step review (requirements first).**
1. Question: the requirement is "the operator can take a PR nobody is working on out of the slot count and out of the planner's queue without closing it". Closing is already possible for a human; keeping the PR open is the operator's explicit ask.
2. Delete: nothing.
3. Simplify: store the park on the existing landing record (`parked: { at, reason }`); no new store. `cli-hierarchy park-pr <n> --reason <text>` and `unpark-pr <n>`.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [x] #1 `cli-hierarchy park-pr <n> --reason <text>` sets `parked: { at, reason }` on `landing/<n>.json` (refused for a non-task kind, a landed or closed record, or an empty reason); `unpark-pr <n>` clears it. Both refuse, naming the operator, when run from a hierarchy agent session (`AI_SDLC_HIERARCHY_ROLE` or the session env the other role guards use is set); a code comment and the docs say this is a mistake guard, not authentication.
- [x] #2 `countedTaskPrs` puts a parked PR in `excluded`; the ceiling total still counts it. Vitest: limit 3 with 2 parked and 1 delivered PR claims a new task; with the ceiling reached by parked PRs, no new task is claimed.
- [x] #3 The reconciler takes no action on a parked PR (no route-to-planner, no repair, no landing, no `stalledRoutes` increment) and does not type a `held for planner` line for it; unpark resumes normal reconciliation on the next pass.
- [x] #4 `cli-hierarchy status` lists parked PRs with age and reason (`OPEN PRS ... excluded (parked): #n`) and in the open-PR list; `docs/operations/cli-hierarchy.md` documents park/unpark next to the open-PR limit section.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Added `cli-hierarchy park-pr <n> --reason <text>` and `unpark-pr <n>`. Parking sets `parked: { at, reason }` on the PR's landing record. A parked PR no longer counts toward the open-PR limit but still counts toward the ceiling. The reconciler, land-eligible and the stuck-PR sweep take no action on it, and `status` shows it with its age and reason. Both commands refuse when run from a hierarchy agent session; this only guards against mistakes and does not authenticate the operator.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/hierarchy/park.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/hierarchy/park.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/hierarchy/open-pr-limit.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/hierarchy/reconcile.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/hierarchy/status.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/hierarchy/pr-rows.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/hierarchy/land-eligible.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/hierarchy/drain-stall.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/pipeline-cli/src/cli/hierarchy.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/docs/operations/cli-hierarchy.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1480/backlog/tasks/AISDLC-1480 - operator parks an open task PR so it leaves the open-PR count but stays under the ceiling.md

## Design decisions

Assumption on AC-3 (stated in the PR body): 'no landing' means the reconciler takes no land or arm action. If a human merges a parked PR, the merge is still recorded, and the rebuilt record drops the park; otherwise the PR would count toward the ceiling forever. The agent-session check reads AI_SDLC_HIERARCHY_ROLE and AI_SDLC_HIERARCHY_SESSION. park-pr and unpark-pr take the reconcile lock so a concurrent pass cannot overwrite the park; while a pass holds the lock they refuse and ask the operator to retry. Two changes beyond the ACs: parked PRs are also left out of the `aged PR` lines in status, and the land-eligible and stuck-PR sweeps skip them (the stuck sweep would otherwise keep escalating to the planner). Patch coverage at pre-push was 100%. The commit trailer follows the task's template (Opus 4.6) rather than the session reminder.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-dispatch reentry-note: --note-file could not be read)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
