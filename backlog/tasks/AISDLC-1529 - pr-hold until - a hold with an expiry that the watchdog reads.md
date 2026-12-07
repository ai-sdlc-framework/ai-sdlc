---
id: AISDLC-1529
title: "pr-hold --until: a hold with an expiry that the watchdog reads (gap watchdog RFC, OQ-4)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - gap-watchdog
  - phase-3
dependencies:
  - AISDLC-1523
references:
  - pipeline-cli/src/hierarchy/pr-hold.ts
  - pipeline-cli/src/hierarchy/held-prs.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/governance/merge-if-eligible.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The gap watchdog RFC OQ-4, the held-PR mark (operator, 2026-12-06): a PR that is expected to wait is marked with the existing per-PR hold, and the hold gains an expiry: `cli-hierarchy pr-hold <pr> --reason <text> --until <date>`.

**Today.** `pr-hold` adds the `ai-sdlc/hold` label and posts the reason as a PR comment; only the planner or the operator may run it; it has `--reason` and `--clear` only. The reconciler gives a labelled PR the action `held` (an armed one is disarmed first), which is not re-notified and is exempt from aging. `status` lists every labelled PR and marks a hold STALE only when its PR is merged or closed. No expiry, acknowledgement or snooze field exists on a hold or a landing record, so a forgotten hold is silent. Without a hold, a PR routed to the planner is re-notified every 60 minutes: #3299 was re-notified 50 times between 2026-12-04 and 2026-12-06.

**The change.**
- `--until <date>` takes an ISO date or date-time; a value that does not parse or is in the past is refused. `pr-hold <pr> --until <date>` on a PR that is already held sets a new date.
- Where the date is stored was left to this task. Store it in the PR's landing record (`.ai-sdlc/dispatch/landing/<pr>.json`), which the reconciler and `status` already read; write it for a PR that has no record yet. Do not encode it in the label or parse it back from the PR comment.
- `--clear` removes the date with the label.
- The watchdog (AISDLC-1523) reads the date into its list of held PRs. It does not report a held PR until the date passes. A hold with no date counts as expired, so a hold set without a date is reported. After the date, the PR is reported every 60 minutes like any other gap, until the hold is cleared or given a new date.
- The date does not lift the label: a held PR that becomes ready stays unmerged until someone runs `pr-hold --clear`. The merge gate is not changed.
- `status` prints each held PR with its date, or "no date", and marks an expired one.

**Check from the resolution.** The assumption is that a PR expected to wait should also not merge meanwhile; it is falsified when, twice in 30 days, a PR held with a date was ready to merge and waited on the label. Record in `watchdog.jsonl` when a held PR with a future date is green and clean, so that this can be counted.

Out of scope: a second, non-blocking mark; changing who may run `pr-hold`; changing the trust refusal that routes a PR with no task id.

## Context

No knowledge entries matched (`cli-context query "watchdog hand-off gap stall dispatch launchd"`). Source: the workflow gap watchdog RFC, Signed Off by Engineering and Operator on 2026-12-06, PR #3332; the text needed is restated here because the RFC file may not be on `main` when this task starts.

## Acceptance Criteria
- [ ] #1 `pr-hold <pr> --reason <text> --until <date>` adds the label, posts the reason and stores the date in the landing record; a PR with no landing record gets one (tests).
- [ ] #2 An unparseable or past `--until` is refused with exit 2 and nothing is changed (test).
- [ ] #3 `--until` on an already held PR replaces the date; `--clear` removes label and date (tests).
- [ ] #4 The watchdog report lists each held PR with its date; a held PR with a future date is not a gap; one with no date or a past date is, and stays one on each run until cleared or re-dated (tests).
- [ ] #5 A held PR that is green and clean is still refused by the merge gate, with or without a date, and the watchdog records it in `watchdog.jsonl` (tests).
- [ ] #6 `status` prints each held PR with its date or "no date" and marks an expired hold (test).
- [ ] #7 An executor or developer session is still refused by `pr-hold` (existing test kept).
- [ ] #8 `docs/operations/cli-hierarchy.md` documents `--until`, where the date is stored and that the date does not lift the hold.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
