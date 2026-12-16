---
id: AISDLC-1634
title: 'fix(pipeline-cli): judgment liveness reports the layer down after a designed precheck exclusion (excluded:class-c)'
status: In Progress
assignee: []
created_date: '2026-12-15'
labels:
  - pipeline-cli
  - hierarchy
  - judgment
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/judgment-liveness.ts
  - pipeline-cli/src/hierarchy/judgment-liveness.test.ts
  - reference/src/judgment/evaluate.ts
  - reference/src/judgment/catalog/operator-question-auto-answer.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-15 at 21:45:40Z, right after the planner opened DEC-0517 (a class (c) operator decision), status printed `judgment: DOWN since 2026-12-15T21:45:40.485Z (excluded:class-c)` and the watchdog sent a component-liveness report (1797371242584-auivvt). Nothing was down: `operator-question.auto-answer`'s `precheck` returns `excluded:class-c` (or `excluded:rfc-open-question`) and `evaluate.ts` abstains with that reason before any provider call, by design. `ABSTAIN_LIVENESS` and `DESIGNED_ABSTAIN` in `judgment-liveness.ts` list fixed reasons only, so the record is not neutral and every class (c) or RFC-OQ decision raises a false outage until the next provider call. The requirement (no false "down") stands. 2. Deleted: nothing. 3. Simplified: classify every precheck abstain reason (`excluded:` prefix) as designed and neutral, rather than listing each string. 4. Accelerated: none. 5. Automated: the AISDLC-1605 test that fails on an unmapped runtime reason must also cover precheck reasons from the catalog.

**Change.** Treat an abstain whose reason starts with `excluded:` as neutral (it says nothing about reachability) and as a designed abstain (no provider call). Extend the AISDLC-1605 completeness test so it enumerates precheck return values of catalog definitions (or asserts the prefix rule), so a new precheck reason cannot raise a false outage.

## Acceptance Criteria

- [ ] #1 `judgment-liveness.test.ts`: a live provider call followed by an `excluded:class-c` abstain is `live`; a log of only `excluded:*` abstains is `idle`, not `down`.
- [ ] #2 The completeness test covers precheck reasons (prefix rule or enumerated from the catalog) and fails if a precheck reason would classify as failing.
- [ ] #3 A real outage (provider-error run per AISDLC-1597, or `disabled`) still reports `down`.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "judgment liveness"` not run with results on 2026-12-15 (no entries for "budget pacer"; none expected here).
- **Records.** AISDLC-1442 (liveness from the judgment log), AISDLC-1553, AISDLC-1597, AISDLC-1605 (designed abstains are neutral; this case was missed), DEC-0517 (the class (c) decision whose auto-answer precheck triggered it). Watchdog report 1797371242584-auivvt.
