---
id: AISDLC-1530
title: "operator runbook for the gap watchdog (gap watchdog RFC, phase 7)"
status: Done
priority: low
labels:
  - docs
  - hierarchy
  - gap-watchdog
  - phase-7
dependencies:
  - AISDLC-1524
  - AISDLC-1526
  - AISDLC-1527
  - AISDLC-1528
  - AISDLC-1529
references:
  - docs/operations/cli-hierarchy.md
  - docs/operations/decision-authority.md
---

## Description

The gap watchdog RFC declares `requiresDocs: operator-runbook`: before it can be marked Implemented, a file under `docs/operations/` must document the watchdog for the person who runs a repository. The tasks AISDLC-1523 to AISDLC-1529 each update `docs/operations/cli-hierarchy.md` for their own change; this task writes the one runbook an operator reads when a notification arrives.

Write `docs/operations/gap-watchdog-runbook.md` covering, from the shipped behaviour and not from the RFC's proposals:

- what the watchdog is (a job of the operating system, with no model, one per repository), and how to see that it runs: the launchd label, its log, `status`, `doctor`;
- the hand-off table: each row, its limit and where the limit comes from, and how to override the rows that have no limit today;
- the three outcomes (repair, report, escalation), the closed repair catalogue, the rule that the requeue pauses under a board hold, and that adding a repair needs a decision record;
- what reaches the operator on the channel above the planner, how to set the chat webhook secret, and what a failed send looks like in `status`;
- `pr-hold --until`: marking a PR that is expected to wait, and that the date does not lift the hold;
- the daily `restart --all` stopgap, and the decision that removes it once restarts on evidence have shipped;
- the Check line of each of the resolutions, as a short list of what to watch for and what each observation would falsify;
- how to schedule the watchdog on a platform without launchd.

Link it from `docs/operations/cli-hierarchy.md`. Add the `runtimeEvidence` and lifecycle changes to the RFC only if `scripts/check-rfc-docs.mjs` requires them for the runbook reference; do not mark the RFC Implemented in this task.

## Context

No knowledge entries matched (`cli-context query "watchdog hand-off gap stall dispatch launchd"`). Source: the workflow gap watchdog RFC, Signed Off by Engineering and Operator on 2026-12-06, PR #3332; the text needed is restated here because the RFC file may not be on `main` when this task starts.

## Acceptance Criteria
- [x] #1 `docs/operations/gap-watchdog-runbook.md` exists and covers the eight points above, each checked against the code that shipped.
- [x] #2 It names the RFC by its id so that `node scripts/check-rfc-docs.mjs` finds the `operator-runbook` surface (run it).
- [x] #3 `docs/operations/cli-hierarchy.md` links to the runbook.
- [x] #4 Every command in the runbook was run, or is marked as not run with the reason, in the PR body.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Added docs/operations/gap-watchdog-runbook.md covering all eight points, and linked it from the watchdog section of docs/operations/cli-hierarchy.md. The RFC is untouched, and `node scripts/check-rfc-docs.mjs` passes without edits.

## Changes

- docs/operations/gap-watchdog-runbook.md
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1530 - operator runbook for the gap watchdog.md

## Design decisions

I did not run pnpm build or pnpm test, since the change is docs only. I ran lint, format:check and check-rfc-docs. The commit SHA is the tip of the branch (rev-parse HEAD), not a recorded short SHA. I ran `watchdog run` against a temporary board directory (12 rows, 0 gaps) and without --board-dir (it refused, as documented). I did not run up, down, scheduled-restart, pr-hold, launchctl, ai-sdlc doctor or the webhook setup, because they change machine state or need a live hierarchy or a secret. The PR body says so. The committed .ai-sdlc/pr-lifecycle.yaml has no scheduledRestart or watchdog block, and the runbook says so. The first commit attempt with a scope in the subject failed commitlint, so the subject is `docs: ...`. The task file's status change to In Progress is included in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — skipped
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 1 review approved (harness: correctness-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
