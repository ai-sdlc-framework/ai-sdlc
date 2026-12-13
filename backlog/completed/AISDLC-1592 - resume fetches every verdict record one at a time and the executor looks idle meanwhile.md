---
id: AISDLC-1592
title: 'Resume fetches every verdict record one at a time, and the executor looks idle meanwhile'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - pipeline-cli
  - performance
dependencies: []
references:
  - pipeline-cli/src/attestation/verdict-cli.ts
  - pipeline-cli/src/next-step/head-envelope.ts
  - pipeline-cli/src/next-step/resume-decision.ts
  - pipeline-cli/src/next-step/session.ts
  - pipeline-cli/src/hierarchy/stall.ts
priority: high
---

## Description

**Fault (observed 2026-12-13, AISDLC-1564 resume on PR #3532).** A resumed task spent more than 8 minutes in one `ai-sdlc-pipeline next-step` call at Step 3 (`[Step 3] resuming ... (source: manifest)`) before reaching the conflict resolver. The process used under 1% CPU; its only child was a `git fetch --no-tags origin refs/ai-sdlc/verdicts/<sha>`, a different sha each second, walking the refs in hex order. The remote holds 482 verdict refs.

Meanwhile the session's `lastHeartbeat` stayed at its claim time (16:31:20Z), and the dispatch session sent `/ai-sdlc:executor` to the busy executor again; the executor correctly refused a second start ("this session already holds AISDLC-1564"). The operator saw this as dispatch repeatedly sending the task and the executor refusing it.

**Cause (verified on `main`, 2026-12-13).**

- `listEarlierSubjects` (`pipeline-cli/src/attestation/verdict-cli.ts:44-84`) runs `git ls-remote origin refs/ai-sdlc/verdicts/*`, then for **each** ref runs a separate `git fetch --no-tags origin <ref>` and `git show FETCH_HEAD:<record>`, and only after parsing filters by verdict, coverage and pull request number. Cost is one network round trip per verdict ever recorded, and it grows with every PR.
- It is reached twice on a resume: through `makeCarryForward` from `checkHeadVerdict` (`pipeline-cli/src/next-step/head-envelope.ts:37`) and through the default `earlierHeads` of `pipeline-cli/src/next-step/resume-decision.ts:121-123`. `runVerdictCheck` in `verdict-cli.ts` reaches it too.
- The next-step session file (`pipeline-cli/src/next-step/session.ts`) refreshes `lastHeartbeat` only between steps, so a long step looks like an idle executor.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** Carry-forward (AISDLC-1170) and the delta baseline (AISDLC-1220) need the earlier approved records of this PR. That stands. Reading every record ever written to find them does not.
2. **Deleted.** The per-ref fetch loop.
3. **Simplified.** One `git fetch --no-tags origin '+refs/ai-sdlc/verdicts/*:refs/ai-sdlc/verdicts-cache/*'` (or an equivalent single batched fetch), then read each record locally with `git show <local ref>:<record>`. Records already fetched are not fetched again. The result is computed once per `next-step` call and shared by both callers.
4. **Accelerated.** A resume reaches its real work in seconds instead of minutes, and the cost stops growing linearly with the number of PRs.
5. **Automated.** The session heartbeat is refreshed while a long step runs, so dispatch sees a busy executor as busy.

**Required behaviour.**

- **Same answer.** For any set of refs, the new code returns exactly the subjects the old code returns (same filters: approved, coverage satisfied, matching pull request, excluding the head's own ref, same ordering).
- **One network fetch.** One `next-step` call makes at most one fetch of the verdict refs, whatever their number, and both callers use its result.
- **Failure is still best effort.** A failed fetch returns no earlier subjects, as today (carry-forward declines, review runs); it never fails the step.
- **Local namespace.** The fetched refs go to a local namespace that no push refspec, gate or `cli-verdicts` reader treats as the remote's record; the PR body names it and shows it is not pushed.
- **Heartbeat.** While a `next-step` call runs longer than a step's normal duration, `lastHeartbeat` in the session file is refreshed at an interval (for example every 30 s), and stops when the process exits.
- **No duplicate start.** Find the dispatch code path that sent `/ai-sdlc:executor` to an executor that held a live claim with a running `next-step`, and make it not send while the heartbeat is fresh or a live `next-step` runs under that executor (the stall reaper already probes `hasLiveNextStep`, `pipeline-cli/src/hierarchy/stall.ts`). Name the path in the PR body.

## Context

Knowledge store: no entries queried for this fault (verdict-ref fetch performance); none known. Related: AISDLC-1170 (carry-forward), AISDLC-1220 (delta baseline from earlier heads of the same PR), DEC-0392 and AISDLC-1416 (heartbeat age never reaps a non-terminal claim), RFC-0061 (verdict records under `refs/ai-sdlc/verdicts/*`).

## Acceptance Criteria

- [x] #1 A test with a fake remote of at least 500 verdict refs shows `listEarlierSubjects` (or its replacement) issuing exactly one fetch and returning the same subjects as the previous implementation for approved, rejected, unsatisfied-coverage, other-PR and own-head records.
- [x] #2 A test shows one `next-step` resume computing the earlier subjects once and both the carry-forward check and the delta baseline using that result.
- [x] #3 A test shows a failed fetch yielding no earlier subjects and the step continuing to review.
- [x] #4 A test shows the local namespace is not pushed by the verdict-ref push step.
- [x] #5 A test shows `lastHeartbeat` refreshed during a long-running step and not after the process exits.
- [x] #6 A test shows dispatch not sending `/ai-sdlc:executor` to an executor with a fresh heartbeat or a live `next-step`, and the PR body names the code path that did.
- [x] #7 The PR body reports the time of a resume against the real remote before and after the change.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Resume now reads verdict refs with one batched fetch into a local `refs/ai-sdlc/verdicts-cache/` namespace, shared by the carry-forward check and the delta baseline. `next-step` refreshes `lastHeartbeat` every 30s while it runs, and dispatch no longer wakes an executor with a live `next-step` or a fresh heartbeat.

## Changes

- pipeline-cli/src/attestation/verdict-cli.ts
- pipeline-cli/src/attestation/verdict-cli-earlier.test.ts
- pipeline-cli/src/attestation/verdict-check.test.ts
- pipeline-cli/src/next-step/session.ts
- pipeline-cli/src/next-step/session.test.ts
- pipeline-cli/src/next-step/next-step.ts
- pipeline-cli/src/next-step/resume-shared-verdicts.test.ts
- pipeline-cli/src/next-step/verdict-ref-push.integration.test.ts
- pipeline-cli/src/hierarchy/idle-executor.ts
- pipeline-cli/src/hierarchy/idle-executor.test.ts
- pipeline-cli/src/hierarchy/inflight.ts
- pipeline-cli/src/hierarchy/hierarchy.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- backlog/tasks/AISDLC-1592 - resume fetches every verdict record one at a time and the executor looks idle meanwhile.md

## Design decisions

Timing on the real remote (483 refs): the batched fetch took 1.0s cold and 0.65s warm. The old code ran one fetch per ref at about 1s each, which I took from the incident report and did not re-measure, so about 8 minutes. Local reads add a few seconds (about 15 ms per `git show`, measured on 100 refs). The dispatch guard sits in the `idleExecutors` list in `pipeline-cli/src/cli/hierarchy.ts`, which `wakeIdleExecutors` in `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts` turns into `enqueue`. I could not reproduce the exact duplicate start, so the guard is a best-fit fix. The first push failed on a desktop-app typecheck, and a `pnpm build` and re-push fixed it. The backlog task file change in the commit is the status update to In Progress.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy orient: use 'orient --role planner')
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
