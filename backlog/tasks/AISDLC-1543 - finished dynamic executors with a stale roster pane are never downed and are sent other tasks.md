---
id: AISDLC-1543
title: "Finished dynamic executors with a stale roster pane are never downed, and dispatch sends them other tasks"
status: In Progress
priority: high
labels:
  - fix
  - pipeline-cli
  - hierarchy
dependencies: []
references:
  - docs/operations/cli-hierarchy.md
---

## Description

On 2026-12-09 the ai-sdlc drain claimed nothing for over an hour with 15 to 17 tasks queued and an executor cap of 1. `cli-hierarchy status` showed two dynamic executors as `finished, not stopped`: `ai-sdlc-executor-aisdlc-1505` (task AISDLC-1505, age 69h) and `ai-sdlc-executor-aisdlc-1535` (task AISDLC-1535, age 47h). Two defects combined:

1. **Teardown never happened.** The termination rule (AISDLC-1417, `docs/operations/cli-hierarchy.md`) should down a dynamic executor on the first tick after its verdict. It did not. A manual `cli-hierarchy down <name>` from the planner refused both with: `the recorded pane %1945 does not belong to window 'ai-sdlc-executor-aisdlc-1505' of tmux session 'ai-sdlc-executor-aisdlc-1505' any more (the roster entry is stale); refusing to send keys to it or close it` (live pane `%1946`; for 1535 the roster had `%1999`, live `%2000`). Both sessions had rotated many times (`<board>/log/rotations.jsonl`, e.g. 17:35:47Z and 17:42:16Z, `clearOk: true`). The roster's pane id is stale, the down refuses, and the tick retries and fails silently every tick. AISDLC-1258 fixed the same stale pane after `restart`; some other path (likely rotation or relaunch) still leaves it stale. `register` would fix it but only the dispatch session may run it, and dispatch never does.
2. **Dispatch reuses a finished dynamic executor for another task.** Dispatch sent `enqueue AISDLC-1524` and `enqueue AISDLC-1541` to these two executors (17:02Z, again 17:41Z; receipts consumed). Each executor then ran `/ai-sdlc:executor`, whose `executor-start` tries to claim the task in the executor's own name (`cannot claim AISDLC-1505: it is not in the queue or not eligible`), went idle, and the cycle repeated. Each cycle spends model tokens and pushes the session toward rotation. The live finished executors also fill the cap, so no new executor is spawned.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: a dynamic executor serves one task (one task per executor); once that task has a verdict the session has no purpose, so nothing should ever be sent to it. 2. Delete: remove the path that sends `enqueue <other task>` to a dynamic executor; delete the conditions that leave a roster pane id stale rather than adding a repair loop. 3. Simplify: when the recorded pane is stale but the tmux session carries this board's `AI_SDLC_BOARD_DIR` tag and the session name matches, the tick re-reads the session's current pane (as `register` does) and downs it. 4. Accelerate: a finished executor is gone within one tick, and its slot is free for a spawn on the same tick. 5. Automate: tests pin both behaviours.

- Find the path that leaves the roster pane id stale for a dynamic executor (rotation, relaunch or another) and record the new pane id there.
- The termination tick downs a finished dynamic executor whose recorded pane is stale when its tmux session is tagged with this board dir; a down that still fails is reported in `status` and to the planner, not retried silently forever.
- Dispatch never sends `enqueue` for a task to a dynamic executor named for a different task.

## Acceptance Criteria

- [ ] #1 After an executor rotation or relaunch, the roster pane id matches the live pane of its session (test).
- [ ] #2 The termination tick downs a finished dynamic executor whose roster pane id is stale, if its tmux session carries this board's tag; a foreign or untagged session is still left alone (test).
- [ ] #3 A down that fails on two consecutive ticks appears in `status` with its error and sends one planner notice.
- [ ] #4 Dispatch never sends `enqueue <task>` to a dynamic executor whose own task differs; such a task gets a spawn instead (test).
- [ ] #5 With a finished dynamic executor present and cap 1, a queued eligible task is claimed within one tick after teardown (test).

## Context

No knowledge entries matched. Evidence: planner session 2026-12-09 ~17:45Z, tmux panes of both executors, `cli-hierarchy status`, `<board>/log/rotations.jsonl`. Related: AISDLC-1258 (restart stale pane), AISDLC-1417 (termination rule), AISDLC-1487 (gone sessions).
