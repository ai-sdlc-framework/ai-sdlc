---
id: AISDLC-1513
title: "Dispatch tick hook that loads an adopter-installed scheduler plugin when scheduler.url is set"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - feature
dependencies: []
references:
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/host-liveness.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/dispatch/board.ts
---

## Description

Requested by the ai-sdlc-enterprise planner (2026-12-04). The enterprise operator ruled (ai-sdlc-enterprise DEC-0099, DEC-0101, DEC-0102) that the enterprise scheduler (ai-sdlc-enterprise RFC number 1, not this repository's template) reaches the session hierarchy through an upstream extension point, not a separate bridge process. Enterprise task ENT-3 (the plugin) waits on this task.

This task adds that extension point: an Apache-2.0 hook in pipeline-cli that, only when `scheduler.url` is set in the project config, loads a scheduler plugin resolved from the adopter's install and calls it once per dispatch tick. Upstream ships the hook and its contract only; the plugin is enterprise code and is never vendored or required here.

### Requirements

1. **Placement.** The hook runs inside `runDispatchTick` (`pipeline-cli/src/hierarchy/dispatch-loop.ts:1179`, called only from `cli-hierarchy tick`, `pipeline-cli/src/cli/hierarchy.ts:~1551`), so both tick drivers fire it: the host timer (every 30 s) and the watch scheduler (`cli-hierarchy tick --by scheduler`). It must not live only in the ai-sdlc-plugin hooks module, because the scheduler's child process never loads that module.
2. **Empty-queue scheduler tick.** `hostWatchCheck` (`pipeline-cli/src/hierarchy/host-liveness.ts:~117`) returns early when `peekQueue(boardDir).queued === 0`. While a scheduler hook is configured it must still tick when nothing is queued, so that a host that is down with only inflight or blocked work keeps renewing coordinator claims (otherwise the claims lapse and another roster runs the task twice). The staleness and single-flight checks before it stay unchanged.
3. **Activation.** The hook loads only when `scheduler.url` is set. With it unset, board and hierarchy behaviour is byte-identical to today: no module resolution, no extra file reads or writes on the board, no change to `hostWatchCheck`'s result. (The enterprise side writes the identity test in ENT-3; this task adds its own upstream test for the unset path.)
4. **Contract.** Each tick the plugin receives a read-only board view (task id and state for queue, blocked and inflight, plus verdicts) and the roster/worker id, and may enqueue manifests through the same validation as `cli-dispatch enqueue`. It runs inside the dispatch host process (or the scheduler's tick child), once per roster per tick, needs no model turn, and is responsible for registering one worker per roster with the coordinator and renewing claims each tick. Document the contract (exported TypeScript type plus a page under `docs/operations/`).
5. **Licensing.** The hook is Apache-2.0 upstream code; the plugin is resolved from the adopter's install (for example a package name or path in the same config block). Upstream never imports an enterprise package by name.

### Upstream conditions (planner)

- **Failure isolation.** A plugin that fails to resolve, throws, or exceeds a time limit is logged to the board's event log and skipped; the tick's own work (claims, reconcile, requeue) still completes. A missing plugin with `scheduler.url` set is a visible `status` line, never a silent no-op.
- **Enqueue goes through the board's existing gates.** Manifests the plugin enqueues pass the same DoR/ingress checks, hold and blocked rules as `cli-dispatch enqueue`; the hook gives the plugin no path around `cli-hierarchy hold`, `blocked.reason` or `dispatchable: false`.
- **No new merge, push or signing capability** is exposed to the plugin.

## Context

No knowledge entries matched (`cli-context query "dispatch tick extension hook enterprise plugin scheduler"`, `"dispatch hook"`, `"enterprise"`). Related: RFC-0051 (session hierarchy), AISDLC-1255 (single-flight scheduler tick). Enterprise rulings live in the ai-sdlc-enterprise repository and are context, not upstream authority; accepting this extension point is an upstream planner class (a) decision (it adds an opt-in surface and loosens no recorded control).

## Acceptance Criteria
- [ ] #1 With `scheduler.url` unset, a tick and a `hostWatchCheck` produce the same board writes and results as before the change (Vitest).
- [ ] #2 With `scheduler.url` set and a plugin configured, `runDispatchTick` calls the plugin once per tick with the board view and worker id, from both the host-timer path and `cli-hierarchy tick --by scheduler`.
- [ ] #3 With a scheduler hook configured, `hostWatchCheck` runs a stale tick even when `queued === 0`; without one it keeps today's early return.
- [ ] #4 Plugin enqueues go through `cli-dispatch enqueue` validation and respect hold, `blocked.reason` and `dispatchable: false`.
- [ ] #5 A plugin that fails to resolve, throws or times out is logged and skipped, the rest of the tick completes, and `cli-hierarchy status` shows a line naming the failure.
- [ ] #6 The plugin contract is an exported type and is documented under `docs/operations/`; the config key is added to the schema and its docs.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
