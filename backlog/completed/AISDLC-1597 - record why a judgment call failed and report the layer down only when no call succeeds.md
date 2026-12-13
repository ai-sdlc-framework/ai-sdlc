---
id: AISDLC-1597
title: 'Record why a judgment call failed, and report the judgment layer down only when no call succeeds'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - judgment
  - observability
dependencies: []
references:
  - reference/src/judgment/evaluate.ts
  - reference/src/judgment/jev-provider.ts
  - reference/src/judgment/log-reader.ts
  - pipeline-cli/src/hierarchy/judgment-liveness.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
priority: medium
---

## Description

**Fault (watchdog report 1797186733874-2uryjt, 2026-12-13 ~18:32Z).** The dispatch watchdog reported "judgment down: provider-error". The provider was up: `triage.injection-screen` succeeded at 18:30:15.526Z, between failures at 18:30:15.348Z and 18:30:15.781Z (`.ai-sdlc/artifacts/_judgment/log-2026-12-13.jsonl`). The real error of any failure cannot be found: nothing on disk records it.

**Cause (verified on `main` 3a92dc731).**

- `reference/src/judgment/evaluate.ts:505-508` wraps `provider.evaluate` in `try { ... } catch { return await abstain('provider-error'); }`. The thrown error is discarded, including the `kind` (`auth`, `validation`, `rate-limited`, `overloaded`, `timeout`, `network`) that `jev-provider.ts` already sets on its error.
- `evaluate.ts:516-523` uses the same `provider-error` reason when the model answered (tokens billed, `modelVersion` set) but an answer fails `answerMatches`. That is a malformed or unmatched answer, not a provider failure.
- `pipeline-cli/src/hierarchy/judgment-liveness.ts` (`NOT_A_CALL` at line 15, the down rule at about line 68) reports the whole layer down when the newest records after the last real call are `provider-error`, even when a call succeeded seconds earlier. Two or three requests the provider rejected (failing in about 20 ms with no tokens: `review.routing`, `dev.ac-coverage` at 18:30:15-17Z) flip the layer.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The liveness item exists to tell the operator the judgment provider is unreachable. A rejected request or an unusable answer is not that. The abstain reason exists to explain an outcome; one reason for three causes explains nothing.
2. **Deleted.** The empty `catch {}`.
3. **Simplified.**
   - Split the reason: `provider-error` (the call threw; the record carries `errorKind` and a short `errorMessage`, at most 300 characters, no request or state content and no key) and `answer-mismatch` (the call returned but an answer failed `answerMatches`; the record names the question ids that failed).
   - Liveness: down only when no successful provider call has happened in the window, and at least N consecutive failures of kind `auth`, `network`, `timeout`, `overloaded` or `rate-limited` exist. `validation` and `answer-mismatch` never count toward down. Pick N and state it.
4. **Accelerated.** The watchdog item names the error kind, so a real outage (auth, network) is told apart from a bad request at a glance.
5. **Automated.** The judgment log reader (`log-reader.ts`) and the digest report counts per definition and reason, so a definition that always fails shows as such.

**Required behaviour.**

- Every `provider-error` record carries `errorKind` and `errorMessage`; no secret, API key or state content is written (a test asserts the key never appears).
- An answer that fails `answerMatches` is recorded as `answer-mismatch` with the failing question ids and the billed tokens.
- `judgmentLiveness` reports down only under the rule above; the watchdog detail names the kind (for example `judgment down: auth (3 consecutive, last success 18:30:15Z)`).
- Older log lines without the new fields still parse.
- No throttle, sleep or cap against a provider limit (dependency-limit rule); a `rate-limited` kind is reported, not worked around.

## Context

Knowledge store: no entries for judgment liveness or provider error logging. Related: DEC-0401 (watchdog gap kinds), the open operator ask (b) of 2026-12-13 "judgment liveness counts state-too-large as provider down" (the evidence shows it counts rejected requests and unusable answers, not state-too-large). AISDLC-1598 (hunk-risk answers always rejected) depends on this task so its diagnosis can read the error kinds.

## Acceptance Criteria

- [x] #1 A test shows a thrown `JudgmentProviderError` of each kind producing a `provider-error` record with that `errorKind` and a bounded `errorMessage`, and no key or state content in the record.
- [x] #2 A test shows a returned response with an answer failing `answerMatches` producing `answer-mismatch` with the failing question ids and billed tokens.
- [x] #3 A test replaying the 18:28-18:31Z records of 2026-12-13 (a success between failures, failures of no-token kind) reports the layer live.
- [x] #4 A test shows N consecutive `network` or `auth` failures with no success in the window reporting down, with the kind in the detail.
- [x] #5 A test shows a log with old-format lines still read.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Provider-error records now carry errorKind and a scrubbed errorMessage (max 300 chars). An answer that fails answerMatches is recorded as answer-mismatch, with failedQuestionIds and billed tokens. Liveness reports down only after 3 consecutive auth, network, timeout, overloaded or rate-limited failures since the last success, with no success in the last 10 minutes. The down reason names the kind.

## Changes

- reference/src/judgment/evaluate.ts
- reference/src/judgment/log-sink.ts
- reference/src/judgment/log-reader.ts
- reference/src/judgment/evaluate.test.ts
- reference/src/judgment/log-reader.test.ts
- reference/src/judgment/observability.test.ts
- pipeline-cli/src/hierarchy/judgment-liveness.ts
- pipeline-cli/src/hierarchy/judgment-liveness.test.ts

## Design decisions

N=3 consecutive failures, plus a 10-minute recent-success window. Down reads like `auth (3 consecutive, last success ...Z)`. Validation errors, bad-response errors and answer-mismatch never count toward down. Old provider-error lines with no errorKind still count as outage failures. The 2026-12-13 replay test uses synthetic records and reports the layer live. I did not add the per-definition/reason digest counts: nothing consumes a digest today, so a new function would trip the dark-code gate. A task-file frontmatter touch under backlog/tasks was committed as a separate chore commit. I ran the pipeline-cli hierarchy, cli/judgment and capability-outcomes tests and the reference judgment tests, not the full suite.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (================================================================================)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: per-definition and reason digest counts have no existing consumer and would be dark code; the planner should decide where to surface them
