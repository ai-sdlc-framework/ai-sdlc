---
id: AISDLC-1656
title: "fix(hierarchy): the held-PR watchdog counts a stopped-for-more-work run as the PR's owner"
status: Done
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

- [x] #1 Test: a draft task PR with an `iterate-needed` verdict and no manifest routes to the planner with the `iteration cap hit:` reason, the verdict notes and the `reenter <pr> --developer-round` repair.
- [x] #2 Test: a draft task PR with no verdict and no manifest keeps `DRAFT_NO_CLAIM_REASON`.
- [x] #3 Existing `success` and signed-`failed` draft tests pass unchanged.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "watchdog held PR"` checked on 2026-12-17; no entries cited.
- **Evidence.** Watchdog report `1797522440347-p75rej` (row `pr-held-for-planner`, item `pr-3720`); `<board>/done/AISDLC-1646.verdict.json` (outcome `iterate-needed`); PR #3720.
- **Records.** AISDLC-1091, AISDLC-1139, AISDLC-1508.
- **Operator, 2026-12-17:** approved this title.

## Final Summary

## Summary

Fixed the reviewer's finding. The planner repair for a capped draft PR now reads `cli-dispatch reenter <pr> --developer-round --note-file <absolute path>` (a file naming the open finding), because the bare form is refused on a `pending` or `no-match` PR. Pushed to PR #3740 and updated its body.

## Changes

- pipeline-cli/src/hierarchy/reconcile.ts
- pipeline-cli/src/hierarchy/reconcile.test.ts
- pipeline-cli/src/hierarchy/reenter.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

AC 1 is met with a deviation, recorded in the PR body: the repair carries --note-file, not the bare `--developer-round` the task asks for. A new test in reenter.test.ts shows the bare form is refused on a draft with nothing failing and that a round with a note works. All four verifications ran on the rebased head, and the pre-push patch-coverage gate passed (14/14 lines in reconcile.ts). The worktree still has an uncommitted status change to the AISDLC-1656 task file and an untracked .ai-sdlc/reviews/aisdlc-1656.jsonl. I did not make either and left both out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
