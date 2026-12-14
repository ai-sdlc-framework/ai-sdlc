---
id: AISDLC-1605
title: 'fix(pipeline-cli): judgment liveness reads a designed abstain (definition-circuit-open, state-too-large) as an outage'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - watchdog
  - judgment
references:
  - pipeline-cli/src/hierarchy/judgment-liveness.ts
  - pipeline-cli/src/hierarchy/watchdog-restarts.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - reference/src/judgment/circuit.ts
priority: medium
dispatchable: true
---

## Description

**Fault (watchdog report `1797207159209-wofkyl`, 2026-12-13 ~24:00Z).** The watchdog reports `component-liveness` item `judgment`, "judgment down: definition-circuit-open", 3801 s old against a 90 s limit, and repeats it. Nothing is down. The judgment log (`.ai-sdlc/artifacts/_judgment/log-2026-12-13.jsonl`) shows `review.hunk-risk` v1 abstaining with `definition-circuit-open` since 23:0xZ: that is the AISDLC-1598 circuit (`reference/src/judgment/circuit.ts`, state in `.ai-sdlc/artifacts/_judgment/circuit.json` = `{"review.hunk-risk":{"version":1,"failures":5}}`) doing what it was built to do. `state-too-large` abstains (about 30 a day for the same definition) have the same effect.

**Cause (verified on `main` 37be97a5d).** `judgmentLiveness` (`pipeline-cli/src/hierarchy/judgment-liveness.ts:77-123`) takes the last provider call, then treats every later record that is not `isNeutral` (`:56-61`) as failing. `isNeutral` knows config decisions, cache hits, `answer-mismatch` and non-outage `provider-error` kinds, but not `definition-circuit-open` or `state-too-large`. Neither is a call and neither says anything about the provider, so one definition's designed abstain marks the whole layer down (`:115`, reason from `whyNotLive`). The watchdog (`watchdog-restarts.ts:216-227`) and the handoff/orient reader (`handoff-readers.ts:513-517`) both read it.

**Five-step review (requirements first).**

1. **Requirement questioned.** Liveness answers one question: can the layer reach its provider? A record that was decided without calling the provider (by design) is no evidence either way.
2. **Deleted.** The false outage: designed abstains stop counting as failures.
3. **Simplified.** One set of "decided without a call" reasons, used by both `isProviderCall` (`NOT_A_CALL`, `:15`) and `isNeutral`, instead of two lists that drift.
4. **Accelerated.** The watchdog stops repeating a non-actionable item every tick, so a real outage is not buried.
5. **Automated.** A test per designed-abstain reason; a new abstain reason added to the reference package without a liveness classification fails a test (read the reason union from `@ai-sdlc/reference`, or an exhaustive map).

**Required behaviour.**

- `definition-circuit-open` and `state-too-large` records are neutral: after a provider call, a run of them keeps the layer live.
- With only such records in the window (no provider call), the layer is reported as idle/not-calling with that reason, not as an outage, and the watchdog does not raise `component-liveness: judgment` for it. If an open circuit is worth surfacing, it is a separate, non-liveness line (for example in `orient`/digest: "review.hunk-risk circuit open since <ts>, v1, 5 failures"), raised once, not every tick.
- Real outages are unchanged: N consecutive outage-kind `provider-error`s with no recent success still report down (existing AISDLC-1597 tests stay green).
- The other abstain reasons are classified explicitly (neutral, failing or not-a-call), each with a test.

## Acceptance Criteria

- [ ] #1 A log of [provider call, 5x `definition-circuit-open`] and one of [provider call, 5x `state-too-large`] report `live` (unit tests in `judgment-liveness.test.ts`).
- [ ] #2 A log of only `definition-circuit-open` records does not produce a `component-liveness` watchdog item for `judgment` (test through `watchdog-restarts` or `handoff-readers`).
- [ ] #3 The existing outage tests (3 consecutive outage-kind provider errors, recent-success window) pass unchanged.
- [ ] #4 Every abstain reason the reference judgment package can emit has an explicit liveness classification; adding one without it fails a test.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass; coverage floors hold.

## Context

- **Authority.** DEC-0401 (answered keep-and-automate, 2026-11-08): every gap the watchdog raises that is not a real fault gets one automation task. Watchdog report `1797207159209-wofkyl`.
- **Knowledge store.** `cli-context query "desktop app keyboard shortcuts focus terminal"` and earlier queries on judgment returned no entries on 2026-12-13.
- **Related.** AISDLC-1598 (the circuit, #3562, 88db07d46), AISDLC-1597 (error kinds, `answer-mismatch`), AISDLC-1442 and AISDLC-1553 (liveness). The hunk-risk answers that keep the circuit open are AISDLC-1606; this task does not depend on it.
