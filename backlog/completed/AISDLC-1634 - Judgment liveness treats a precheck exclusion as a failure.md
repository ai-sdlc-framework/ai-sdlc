---
id: AISDLC-1634
title: 'fix(pipeline-cli): judgment liveness reports the layer down after a designed precheck exclusion (excluded:class-c)'
status: Done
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

- [x] #1 `judgment-liveness.test.ts`: a live provider call followed by an `excluded:class-c` abstain is `live`; a log of only `excluded:*` abstains is `idle`, not `down`.
- [x] #2 The completeness test covers precheck reasons (prefix rule or enumerated from the catalog) and fails if a precheck reason would classify as failing.
- [x] #3 A real outage (provider-error run per AISDLC-1597, or `disabled`) still reports `down`.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "judgment liveness"` not run with results on 2026-12-15 (no entries for "budget pacer"; none expected here).
- **Records.** AISDLC-1442 (liveness from the judgment log), AISDLC-1553, AISDLC-1597, AISDLC-1605 (designed abstains are neutral; this case was missed), DEC-0517 (the class (c) decision whose auto-answer precheck triggered it). Watchdog report 1797371242584-auivvt.

## Final Summary

## Summary

Judgment liveness now treats a precheck abstain (any `excluded:` reason, plus `no-question` and `unsupported-options`) as designed and neutral, so a class (c) or RFC-OQ exclusion no longer reports the layer down. Draft PR #3687 is open.

## Changes

- pipeline-cli/src/hierarchy/judgment-liveness.ts
- pipeline-cli/src/hierarchy/judgment-liveness.test.ts
- backlog/tasks/AISDLC-1634 - Judgment liveness treats a precheck exclusion as a failure.md

## Design decisions

`dark-code:check` also passed, and pre-push patch coverage was 16/16 lines. The other two precheck reasons, `no-question` and `unsupported-options`, had the same false-outage defect and are fixed here, since AC2 requires that no precheck reason classifies as failing. The completeness test scans only `reference/src/judgment/catalog/` and requires literal return values. The commit includes the task file's existing uncommitted `In Progress` status change. The pre-push hook logged `[task-move] AISDLC-1634 not found in backlog/tasks/ — skipping`, so the task file is still in `backlog/tasks/`; check that finalize moves it to `backlog/completed/`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
