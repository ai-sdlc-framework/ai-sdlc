---
id: AISDLC-1598
title: 'Stop paying for review.hunk-risk judgment answers that are always rejected'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - judgment
  - cost
dependencies:
  - AISDLC-1597
references:
  - pipeline-cli/src/review-risk-map/stage2.ts
  - reference/src/judgment/evaluate.ts
  - reference/src/judgment/jev-provider.ts
priority: high
---

## Description

**Fault (judgment log `.ai-sdlc/artifacts/_judgment/log-2026-12-13.jsonl`, counted 2026-12-13 ~18:45Z).**

- `review.hunk-risk` made 136 billed provider calls today, and every one ended as `provider-error`: about 2.79 million tokens (input plus output) with no usable answer. Example: 18:30:14.981Z in 34928 / out 1696 tokens, `modelVersion` `jev-1.13.0`, outcome `provider-error`.
- It also abstained 29 times as `state-too-large`.
- The other definitions on the same provider succeed (`review.routing` 168, `triage.injection-screen` 70, `dev.ac-coverage` 69 in shadow).

So the provider works, and the hunk-risk answers are rejected after they are paid for.

**Cause (verified on `main` 3a92dc731, partly).**

- Billed calls that end as `provider-error` come from `reference/src/judgment/evaluate.ts:516-523`: the response returned, but an answer failed `answerMatches` (`evaluate.ts:227`). The question set comes from `pipeline-cli/src/review-risk-map/stage2.ts` (`HUNK_RISK_ID`, line 33).
- Which answer fails, and why, is not recorded (AISDLC-1597 adds `answer-mismatch` with the failing question ids). Likely shapes:
  - the question ids or answer enum the stage-2 builder sends differ from what the model returns;
  - one call carries more hunks than the answer can cover.
- The state-size check (`evaluate.ts:446-451`) estimates tokens as characters / 4 against `maxStateTokens`; the 34928-token input above shows large hunk states pass it.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** Hunk risk feeds the staged review's risk map. Today it contributes nothing and costs about 2.8 M tokens a day. The requirement is a usable answer or no call.
2. **Deleted.** Calls that cannot produce a usable answer: an oversized hunk state is split or not sent; a definition that has failed every billed call in a window is not called again until its definition changes (a circuit for this definition only, recorded with the reason, not a throttle against a provider limit).
3. **Simplified.** Find the failing question ids from AISDLC-1597's `answer-mismatch` records (or by replaying today's states against the provider in a test with a recorded response), and fix the question set or the answer normalisation so a correct answer matches.
4. **Accelerated.** Review stage 2 stops waiting on a call whose answer is thrown away.
5. **Automated.** The digest shows per-definition success rate and tokens spent on unusable answers (with AISDLC-1597).

**Required behaviour.**

- The PR body names the cause of the rejections, with the failing question ids and one redacted example answer.
- After the fix, a replay of recorded hunk-risk responses from 2026-12-13 matches (or the PR shows why those responses were wrong and the model's answer now matches on a fresh call).
- A hunk state over the provider's limit is split into calls within the limit or not sent; it is never sent to be rejected.
- A definition whose last K billed calls (state K) all failed to match is skipped with a recorded `definition-circuit-open` reason until its definition version changes; other definitions are unaffected.
- No throttle, sleep or cap against a provider rate or quota limit (dependency-limit rule).

## Context

Knowledge store: no entries for hunk-risk judgment failures. Related: the open operator ask (a) of 2026-12-13 "review.hunk-risk always failing", AISDLC-1597 (error kinds and `answer-mismatch`), the staged review (review-planner / review-synthesizer agents).

## Acceptance Criteria

- [ ] #1 The PR body states the rejection cause with the failing question ids, from `answer-mismatch` records or a replay.
- [ ] #2 A test with a recorded 2026-12-13 hunk-risk response shows it now matches (or a test shows the corrected question set accepting a correct answer and rejecting a wrong one).
- [x] #3 A test shows an oversized hunk state split into in-limit calls or not sent, never sent whole.
- [x] #4 A test shows the per-definition circuit opening after K unmatched billed calls, recording `definition-circuit-open`, closing on a definition version change, and not affecting other definitions.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Added a per-definition circuit (`definition-circuit-open` after K=5 consecutive unmatched billed calls, reset on a version change, other definitions unaffected). Tightened the state-size estimate to chars/3 so oversized hunk states are split or not sent. Added `failedQuestionReason` to the judgment log. The root cause is only partly identified: all failures are the `.risk` score questions, but the exact failing check was never recorded.

## Changes

- reference/src/judgment/circuit.ts
- reference/src/judgment/circuit.test.ts
- reference/src/judgment/index.ts
- reference/src/judgment/evaluate.ts
- reference/src/judgment/log-sink.ts
- pipeline-cli/src/judgment/context.ts
- pipeline-cli/src/judgment/agent-output-checks.git.test.ts
- pipeline-cli/src/review-risk-map/stage2-hunk-risk.test.ts

## Design decisions

AC1 and AC2 are only partly met. In the 2026-12-13 log, all 10 answer-mismatch records (250 question ids) fail on the `<hunk>.risk` score question, and none of the noul questions fail. The same question shape matched once on 2026-12-09, in a small call. The failures are the 25-hunk requests, which were billed up to about 35k input tokens, over the 32000 limit. No response bodies were kept, so the 2026-12-13 responses cannot be replayed and I could not confirm which score check fails (the PR body says this). The new `failedQuestionReason` log field will name it on the next occurrence. AC2 is covered only by a test with a correct-shape answer accepted and out-of-range or non-integer scores rejected. The per-definition success-rate digest (step 5) is not included. The task file under backlog/tasks has an unstaged change that I did not commit; the orchestrator's own edit is untouched.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (================================================================================)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: fix the hunk-risk score question set once failedQuestionReason names the failing check, as that needs data from the next occurrence
