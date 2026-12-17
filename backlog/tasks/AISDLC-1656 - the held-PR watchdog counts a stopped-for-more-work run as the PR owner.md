---
id: AISDLC-1656
title: "fix(hierarchy): the held-PR watchdog counts a stopped-for-more-work run as the PR's owner"
status: In Progress
assignee: []
created_date: '2026-12-17'
labels:
  - hierarchy
  - reconcile
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reconcile.test.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a draft task PR that no lane can act on is routed to the planner as `unowned` with a repair hint (AISDLC-1091, AISDLC-1508). On 2026-12-17 PR #3720 (AISDLC-1646) was routed as `unowned: draft task PR with no live manifest on the board and no done verdict`, and the watchdog raised it after an hour. But `done/AISDLC-1646.verdict.json` exists: the run stopped at its 2-iteration cap with outcome `iterate-needed` and notes naming the one open finding. In `reconcile.ts` (around line 2140) the draft branch only recognises a verdict with outcome `success` (machine owns it) or `failed` with `signedAt` (reclaimable, AISDLC-1139); any other outcome falls through to `DRAFT_NO_CLAIM_REASON`. Routing to the planner is right, since only the planner decides on a re-entry; the reason and repair are wrong, so the planner has to find the verdict by hand. 2. Deleted: nothing. 3. Simplified: one more branch for an `iterate-needed` verdict. 4. Accelerated: the route note carries the verdict notes and the re-entry command. 5. Automated: the note.

**Change.**

1. When the task's latest verdict in `done/` has outcome `iterate-needed` and there is no live manifest, route to the planner with reason `iteration cap hit: <first 200 chars of the verdict notes>` and repair `reenter <pr> --developer-round`.
2. `DRAFT_NO_CLAIM_REASON` stays for a draft with truly no verdict and no manifest.
3. The watchdog's `pr-held-for-planner` row shows the new reason unchanged (no watchdog code change expected; confirm).

## Acceptance Criteria

- [ ] #1 Test: a draft task PR with an `iterate-needed` verdict and no manifest routes to the planner with the `iteration cap hit:` reason, the verdict notes and the `reenter <pr> --developer-round` repair.
- [ ] #2 Test: a draft task PR with no verdict and no manifest keeps `DRAFT_NO_CLAIM_REASON`.
- [ ] #3 Existing `success` and signed-`failed` draft tests pass unchanged.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "watchdog held PR"` checked on 2026-12-17; no entries cited.
- **Evidence.** Watchdog report `1797522440347-p75rej` (row `pr-held-for-planner`, item `pr-3720`); `<board>/done/AISDLC-1646.verdict.json` (outcome `iterate-needed`); PR #3720.
- **Records.** AISDLC-1091, AISDLC-1139, AISDLC-1508.
- **Operator, 2026-12-17:** approved this title.
