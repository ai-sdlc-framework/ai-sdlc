---
id: AISDLC-1677
title: 'fix(kpi): duplicate-gate-run alarm skips the documented push plus ready-for-review pair and names each run''s event'
status: In Progress
assignee: []
created_date: '2026-12-21'
labels:
  - fix
  - kpi
priority: medium
dependencies: []
references:
  - pipeline-cli/src/kpi/pr-alarms.ts
  - .github/workflows/ai-sdlc-gate.yml
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the `duplicate-gate-run` alarm in `pipeline-cli/src/kpi/pr-alarms.ts` raises a decision whenever one workflow has two runs on one head sha. The alarm is meant to catch wasted gate runs. But `.github/workflows/ai-sdlc-gate.yml` (lines 76-83, AISDLC-1462) says the pair caused by a push followed straight away by the draft-to-ready flip is intended: `synchronize` and `ready_for_review` both fire for one head, and "The duplicate stays (both events are needed)". The alarm raises that intended pair on PRs that go through Step 11. DEC-0562 (PR #3806, runs 50713683912 and 50713686195, both `pull_request`, created 02:21:18Z and 02:21:19Z around the ready flip at 02:21:17Z, both succeeded) was dismissed as expected. DEC-0529..0555 on PR #3715 are the same alarm on one head. The body also printed `event unknown` for both runs, so the operator could not tell the cause from the record. 2. Deleted: the alarm for the documented pair. 3. Simplified: exempt exactly two `pull_request` runs on one head when the PR has a `ready_for_review` timeline event on that head within 60 s of both run creations. Also ignore a run made while the PR was a draft, where `Detect Changes` is the only job that was not skipped: it repeats no gate work (DEC-0563, PR #3812: draft run 50721187904 at 03:26:35Z, ready flip at 03:29:58Z, full run 50721563372 at 03:30:00Z). Count runs after removing draft runs. Any third remaining run, or a remaining pair with no ready flip next to it, still alarms. Read the timeline only for a head that already has two runs, as the existing `gh run list` is. 4. Accelerated: none. 5. Automated: none.

## Context

- Knowledge store: `cli-context query "duplicate gate run alarm ready_for_review"` returned no entries on 2026-12-21.
- DEC-0562 (dismissed 2026-12-21, filing PR #3810) with evidence ledger `.ai-sdlc/decisions/evidence/DEC-0562.json`.
- DEC-0563 (dismissed 2026-12-22, filing PR #3822): the draft-run case.
- AISDLC-1462 (gate comment on the intended duplicate), AISDLC-1594 (the per-PR alarms), AISDLC-1668 (one decision per alarm key).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Two `pull_request` runs of one workflow on one head, both created within 60 s of a `ready_for_review` timeline event on that PR, raise no `duplicate-gate-run` decision (test using the DEC-0562 timestamps).
- [ ] #2 Two full (non-draft) runs on one head with no ready flip within 60 s still raise the alarm (regression test).
- [ ] #3 Three full (non-draft) runs of one workflow on one head still raise the alarm, even next to a ready flip.
- [ ] #4 The alarm body names each run's event and action, or says why it could not read them; it no longer prints `event unknown` when `gh run list` returned the runs (test with a stubbed runner).
- [ ] #5 No extra gh call is made for a head that has fewer than two runs of one check.
- [ ] #6 A run whose only non-skipped job is `Detect Changes` is not counted, however long before the ready flip it started (test using the DEC-0563 timestamps, 203 s before the flip). Jobs are read only for a head that already has two runs.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
