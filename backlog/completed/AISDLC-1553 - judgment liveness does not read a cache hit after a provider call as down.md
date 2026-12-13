---
id: AISDLC-1553
title: "Judgment liveness does not read a cache hit after a provider call as down"
status: Done
priority: medium
labels:
  - fix
  - hierarchy
  - watchdog
dependencies: []
references:
  - pipeline-cli/src/hierarchy/judgment-liveness.ts
  - pipeline-cli/src/hierarchy/judgment-liveness.test.ts
  - pipeline-cli/src/hierarchy/watchdog-restarts.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The watchdog reports `judgment down: cache hits only` to the planner while the judgment provider is answering calls.

**Observed 2026-12-12.** `.ai-sdlc/artifacts/_judgment/log-2026-12-12.jsonl` holds three provider calls at 23:12:41.671Z, 23:12:41.831Z and 23:12:42.010Z (`cacheHit: false`, `latencyMs` 154, 172 and 162, outcome `abstain`/`shadow`), then a config-decided record at 23:12:43.104Z, then a cache hit at 23:12:43.122Z (`cacheHit: true`, `latencyMs: 0`). `cli-hierarchy status` printed `judgment: DOWN since 2026-12-12T23:12:43.104Z (cache hits only)`, and dispatch sent `[watchdog-report 1797117278255-epgmsb] row component-liveness ... item judgment ... judgment down: cache hits only`. No judgment record was written after that, so the report repeats every 60 minutes. The planner had received the same report earlier the same day.

**Cause.** `judgmentLiveness` (`pipeline-cli/src/hierarchy/judgment-liveness.ts`) is live only when no record other than a config-decided one follows the last provider call. A cache hit is not a provider call (`isProviderCall`), so one cache hit after a provider call turns the state to `down` until the next uncached call. A cache hit says nothing against the provider: the cached answer exists because an earlier call succeeded. The watchdog (`liveness` evidence in `pipeline-cli/src/hierarchy/watchdog-restarts.ts`) and the handoff reader (`pipeline-cli/src/hierarchy/handoff-readers.ts`) pass the state on unchanged.

Two smaller defects in the same function, seen in the same output: `since` named the config-decided record (23:12:43.104Z), which the function otherwise ignores, and the down reason is taken from the newest record rather than from the record that shows the failure.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The need (AISDLC-1442) is to tell the operator when the judgment layer has stopped calling its provider: the layer is disabled, or the provider returns errors. A cache hit is evidence of neither, so it must not end a live state.
2. **Delete.** Nothing is removed. The `cache hits only` reason stays for a window that holds cache hits and no provider call at all: there the function has no evidence that the provider was ever reached.
3. **Simplify.** One rule in `judgmentLiveness`: after the last provider call, a cache hit is skipped the same way a config-decided record is. No new state, no new setting, no change in the watchdog or the status line format.
4. **Accelerate.** Not applicable: the check already runs on every status read.
5. **Automate.** Not applicable: the watchdog already carries the state; it stops sending the false report once the state is right.

**Behaviour after the fix.**

- Live when a provider call exists in the window and every later record is config-decided or a cache hit. `lastCallAt` stays the provider call's time.
- Down when a record that is neither config-decided nor a cache hit follows the last provider call (`disabled`, `provider-error`, or a record with no latency). `since` is the first such record, and `reason` is that of the newest such record.
- With no provider call in the window: down as today, `since` the first record that is not config-decided (the first record when every record is config-decided), reason from the newest record that is not config-decided (`cache hits only` when that is a cache hit).

Out of scope: why 8 of the 57 records of 2026-12-12 are `provider-error`. Each was followed by successful calls; the developer does not investigate them in this task.

## Acceptance Criteria

- [x] #1 A log of provider call, config-decided record, cache hit (the 2026-12-12 shape above) yields `state: 'live'` with `lastCallAt` of the provider call (test).
- [x] #2 A log of provider call, cache hit, `provider-error` yields `down` with `since` of the `provider-error` record and reason `provider-error`; a log of provider call, `provider-error`, cache hit yields `down` with the same `since` and reason `provider-error`, not `cache hits only` (tests).
- [x] #3 A window with only cache hits still yields `down` with reason `cache hits only`; the existing test "names cache hits and missing reasons" passes unchanged.
- [x] #4 When the first record after the last provider call is config-decided and a failing record follows it, `since` is the failing record's timestamp (test).
- [x] #5 The existing tests of `judgment-liveness.test.ts` pass; one whose expectation encodes the old rule is changed only where this task's behaviour list requires it, and the PR body names each changed expectation.
- [x] #6 The watchdog liveness evidence produces no `judgment` item for the 2026-12-12 log shape (test in the watchdog-restarts test file, through the real `judgmentLiveness`, not the `judgmentDown` reader stub).
- [x] #7 `docs/operations/cli-hierarchy.md` ("Judgment liveness (AISDLC-1442)") states that a cache hit after a provider call keeps the state live and when `cache hits only` is still reported.

## Context

- **Knowledge store.** `cli-context query` for "judgment liveness watchdog provider call cache hit", "judgment", "watchdog component liveness" and "AISDLC-1442" returned no entries on 2026-12-12.
- **Related records.**
  - AISDLC-1442: introduced judgment liveness and its definition of a provider call.
  - DEC-0401: the watchdog reports gaps to the planner; this gap kind (`component-liveness`, item `judgment`) is known to it, so no automation task is owed, only this fix of the check.
  - `docs/operations/cli-hierarchy.md`: "`judgment` DOWN is not a process: it is reported ... and never restarted."
- **Evidence.** The log lines and the status output quoted in the Description, read by the planner on 2026-12-12 at 23:2xZ. Operator approved filing in the planner session the same day.

## Final Summary

## Summary

> Note: this summary was written before the pipeline pushed this branch; any statement in it about a refused push or a missing PR is out of date.

judgmentLiveness now skips cache hits after the last provider call, the same way it skips config-decided records. The 2026-12-12 log shape reads live. A down state now takes `since` and `reason` from the failing records, not from a config-decided or cache-hit record.

## Changes

- pipeline-cli/src/hierarchy/judgment-liveness.ts
- pipeline-cli/src/hierarchy/judgment-liveness.test.ts
- pipeline-cli/src/hierarchy/watchdog-restarts.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

Per instructions, I did not push or open a PR, and prUrl is null. I ran only the affected tests: judgment-liveness.test.ts and watchdog-restarts.test.ts, 33 passing. I did not run the full `pnpm test`. No existing test expectation changed; 'names cache hits and missing reasons' passes unchanged. The one behaviour change not covered by an existing test is with no provider call in the window: `since` is now the first non-config record. It was the first record before. I added tests for AC 1-4 in judgment-liveness.test.ts. I added one watchdog test for AC 6, which runs the real judgmentLiveness through ARTIFACTS_DIR. The docs update is in the 'Judgment liveness (AISDLC-1442)' paragraph of docs/operations/cli-hierarchy.md. The task file shows as modified in the worktree (status claim). I did not stage or commit it.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
