---
id: AISDLC-1606
title: 'fix(pipeline-cli): review.hunk-risk score answers still fail to match (AISDLC-1598 follow-up)'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - judgment
  - review
references:
  - pipeline-cli/src/review-risk-map/stage2.ts
  - reference/src/judgment/evaluate.ts
  - reference/src/judgment/circuit.ts
priority: medium
dispatchable: true
---

## Description

**Fault (judgment log `.ai-sdlc/artifacts/_judgment/log-2026-12-13.jsonl`, read 2026-12-13 ~24:00Z).** AISDLC-1598 (#3562, merged 88db07d46 at 21:54Z) added the circuit and the `answer-mismatch` record, but did not make hunk-risk answers match. After it merged, `review.hunk-risk` v1 logged 21 `answer-mismatch` records (20:00Z-22:57Z, `modelVersion` `jev-1.13.0`, input 12-35 k tokens each), then the circuit opened (`circuit.json`: `{"review.hunk-risk":{"version":1,"failures":5}}`) and every call since abstains as `definition-circuit-open`. The circuit only closes when the definition's version changes, so hunk risk contributes nothing to the staged review's risk map until it is fixed and bumped.

**What the records show.**

- Every mismatch lists only score questions, `hN.risk`, and lists them for a whole batch (`h1.risk`...`h25.risk`, `h26.risk`..., `h51.risk`..., up to `h101.risk`, `h102.risk`). No `noul` question of the same hunks fails.
- `failedQuestionReason` is `score-not-integer` on 5 records and empty on 16 (an empty reason most likely means the answer is missing; confirm in `reference/src/judgment/evaluate.ts` around `answerMismatchReason`, line ~260-287).
- The score check is `Number.isInteger(sc.score)`, `0 <= score < levels.length`, `probabilities` an array (`evaluate.ts:282-286`). The question is built in `stage2.ts:137-142` (`type: 'score'`, `levels: RISK_LEVELS`).

**Five-step review (requirements first).**

1. **Requirement questioned.** Hunk risk exists to rank hunks for the staged review. If a score per hunk cannot be had reliably, a `noul` "needs careful review" per hunk (which does match today) may be enough; the PR decides on evidence and says which.
2. **Deleted.** Questions the model does not answer in the required shape: either the score question becomes answerable, or it is replaced.
3. **Simplified.** Find the shape the model returns (a level name, a fraction, a string number, an omitted key) from a recorded response; fix the question text, the levels or the normalisation, not the check's strictness.
4. **Accelerated.** A batch whose answers would be thrown away is not sent.
5. **Automated.** A replay test with a recorded (redacted) response fails before the fix and matches after.

**Required behaviour.**

- The PR body names the shape of the failing `hN.risk` answers with one redacted example, and the reason for the empty `failedQuestionReason`.
- After the fix, a replay of a recorded 2026-12-13 hunk-risk response matches, or a fresh call in a test fixture matches.
- The definition's `version` is bumped so the circuit closes for the new version only.
- An empty `failedQuestionReason` gets a reason (for example `answer-missing`) so the next fault is diagnosable from the log.
- No throttle, sleep or cap against a provider rate or quota limit (dependency-limit rule); the AISDLC-1598 circuit stays.

## Acceptance Criteria

- [ ] #1 Replay test: a recorded hunk-risk response from 2026-12-13 (redacted) fails `answerMatches` on `main` and matches with the fix.
- [ ] #2 `hunkRiskJudgment.version` is bumped; a circuit opened for v1 does not block v2 (test).
- [ ] #3 Every `answer-mismatch` record carries a non-empty `failedQuestionReason` (test for a missing answer).
- [ ] #4 The PR body states the failing answer shape with one redacted example and whether the score question was kept or replaced, and why.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass; coverage floors hold.

## Context

- **Source.** Planner handoff of 2026-12-13 (owed: "check whether review.hunk-risk's question set still needs a fix and a version bump"); verified from the judgment log above.
- **Knowledge store.** No entries on hunk-risk judgment failures (queried 2026-12-13).
- **Related.** AISDLC-1598 (circuit, `answer-mismatch`), AISDLC-1597 (error kinds), AISDLC-1605 (the liveness false alarm the open circuit causes; independent).
