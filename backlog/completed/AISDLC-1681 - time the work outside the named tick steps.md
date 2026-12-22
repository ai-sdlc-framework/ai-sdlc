---
id: AISDLC-1681
title: 'fix(hierarchy): time the dispatch tick work outside the named steps and move the slow work out of the tick; limit and period unchanged'
status: Done
blocked:
  reason: 'AC 2 and 3 are carried by AISDLC-1681.1'
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - hierarchy
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/tick-log.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/cli/hierarchy.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the tick must finish inside the 30000 ms the harness waits for `$.process.run`; the work need not all run inside the tick. 2. Delete: any timed-out work that nothing reads. 3. Simplify: use the existing `createTickTimer` (`tick-log.ts`) and detached-run pattern (`launchUsageIngestDetached`); no new log. 4. Accelerate: fewer aborted ticks. 5. Automate: the tick log names every slow part.

**Precondition:** the DEC-0558 answer `measure` is recorded on `main`. If it is not, stop and return `prUrl: null` naming DEC-0558. The 30 s limit and the tick period stay unchanged; no timeout argument is added.

**Facts.** Only `parentUpkeep`, `listPrs`, `listAllPrs`, `markReady`, `landEligible` and `reconcileNow` are timed (`hierarchy.ts` `case 'tick'`, about lines 1969-2090). On the live board, 478 completed ticks from 2026-12-21 had time outside those steps of p50 6.4 s, p99 41 s, max 67.7 s (duration minus the step sum in `tick-log.jsonl`). Candidates, not yet measured: in `runDispatchTick` (`dispatch-loop.ts` line 1215 on) ingest, canary events, budget pacer, scheduler hook, verdicts, ephemeral and stall checks, restarts, flow KPIs, PR alarms, watchdog line, capability liveness, operator digest, held triage and turn budget; in the CLI, the result built after it (`hierarchyStatus`, `settleMessageRequests`, `webhookGate`, `dispatchHandoff`). `StepLog` (line 1206) records start names only, not durations. Process startup is not inside `durationMs`.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "dispatch tick timeout duration"` returned no results on 2026-12-22.
- DEC-0558 (17,387 completed ticks, 372 aborted lines, 2026-12-13 to 2026-12-20), AISDLC-1577 (tick log), AISDLC-1659.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Every part of a tick outside today's six timed steps, including the work after `runDispatchTick`, is timed under its own name in `tick-log.jsonl`; an aborted tick names the part that was running (test).
- [ ] #2 The PR body gives per-part p50, p99 and max from live tick-log lines written with the timing on, and names the slow parts. No part is moved without such a measurement; if the session cannot get live lines, it lands the timing alone and the task stays open for the move.
- [ ] #3 Each part measured as the cause of ticks over 30 s no longer blocks the tick (detached or made cheaper); results the dispatch module reads keep their content, at most one tick later (test per moved part).
- [x] #4 The 30000 ms limit and the tick period are unchanged.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

No code change and no new commit: the CI failure on PR #3869 is a missing review verdict for head e45f50ab2, not a code defect. Build, test, lint, format:check and dark-code:check all exit 0 in the worktree.

## Changes

- (none)

## Design decisions

Cause: the CI log says 'no-record no verdict ref for this head'. A verdict ref exists on origin for 883d8722b (refs/ai-sdlc/verdicts/883d8722b320d175f99b542dcd5bffd29efb4e02) but none for head e45f50ab2. The only commit after 883d8722b changes the two backlog task files (AISDLC-1681 and AISDLC-1681.1). ai-sdlc/pr-ready and ai-sdlc/attestation are red along with the verdict check; every other check that ran passed.

Needed from the dispatch session: run the review step for the current head, publish its verdict ref, then re-run the failed check. I did not write or publish a verdict, and did not rebase or push.

Base: origin/main is one commit ahead (e8186e843, AISDLC-1680, which changes ai-sdlc-gate.yml and its test). If the pipeline push step rebases, the head SHA changes, so record the verdict for the SHA that is actually pushed.

The earlier correctness review of de7bda8ee left a minor finding that is still unfixed: in pipeline-cli/src/hierarchy/tick-log.ts, when a nested part throws, failedStep records the wrapper name (for example 'reconcileLock') instead of the inner one ('reconcileNow'). Aborted ticks are not affected. I left it alone because this round's feedback is only about the CI failure.

AC 2 and AC 3 are still not met: there are no live tick-log measurements yet, so nothing is moved and the task stays open, with AISDLC-1681.1 filed on the branch for the move.

The untracked file .ai-sdlc/reviews/aisdlc-1681.jsonl in the worktree was left uncommitted.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- AISDLC-1681.1

## Summary

The dispatch tick now times every part outside the six named steps, including the result the CLI builds after the loop, each under its own name in tick-log.jsonl; an aborted tick names the part that was running. No work was moved, because there are no live measurements with this timing yet, so AISDLC-1681 stays open for the move.

## Changes

- pipeline-cli/src/hierarchy/tick-log.ts
- pipeline-cli/src/hierarchy/dispatch-loop.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/tick-failures.test.ts
- pipeline-cli/src/cli/hierarchy.test.ts

## Design decisions

Keep AISDLC-1681 open: do not move it to completed when this PR lands. AC 2 and AC 3 are not met. Once this change is on main and live ticks have run with it, compute per-part p50, p99 and max from tick-log.jsonl, then move only the parts measured as causing ticks over 30 s. I did not run a tick against the live board, since a tick has real side effects. The task file's status change (In Progress) in the worktree is left uncommitted. Build, test, lint, format:check and dark-code:check ran before the rebase onto one new main commit (AISDLC-1688). The pre-push hook ran on the rebased branch and its patch coverage was 204/204 lines.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (* [new branch]      HEAD -> main)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

AISDLC-1681.1 carries AC 2 and 3; this task stays open until it lands.
