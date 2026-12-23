---
id: AISDLC-1689
title: "fix: an executor whose task is finished or waiting goes idle without raising an alert"
status: Done
priority: medium
labels:
  - bug
  - hierarchy
dependencies: []
references:
  - pipeline-cli/src/hierarchy/executor-start.ts
  - ai-sdlc-plugin/commands/executor.md
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
---

## Description

An executor session is started for one task (`AI_SDLC_EXECUTOR_TASK`). When it runs `executor-start` and that task cannot be claimed, the command throws `cannot claim <task>: it is not in the queue or not eligible` and exits 1. The executor then sends dispatch a free-text note about it. `handleMessage` in `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts` does not know the shape, so it writes an escalation file (`unclassified message from ...`). The planner has to answer it by hand, or it becomes an overdue watchdog report an hour later.

On 2026-12-23 the board's `escalations/` folder held 100 files for AISDLC-16xx tasks whose message names `executor-start` or `cannot claim`. Recent ones: AISDLC-1668, 1678, 1679, 1680, 1681, 1682, 1683, 1684 and 1688. Those the planner checked were harmless. In several (1668, 1680, 1682, 1684) the message itself says the task had already finished with a pull request.

## Context

- Knowledge store: no entry found for this topic (`cli-context query`, 2026-12-23).
- AISDLC-1655 folds repeated messages from one sender about one task into one file. It does not stop the first one.

**Five-step review (requirements first).** 1. Requirement questioned: a refused claim needs a person only when nobody knows why it was refused. A finished task and a task that waits its turn are both already on the board. 2. Delete: no alert, note or non-zero exit for those two cases. 3. Simplify: `executor-start` already returns `taskId: null` for an executor with no fixed task and for a held board; use the same result here, not a new message type. 4. Accelerate: the planner stops answering these by hand. 5. Automate: tests pin which refusals still raise an alert.

**Fix.** In `executor-start.ts`, when the session's own task cannot be claimed, look at the board before throwing:

- The task has a verdict in `done/` and is not queued or inflight: return `taskId: null` with a field that says it is finished, and exit 0.
- The task is in `queue/` but not eligible, or the board is held: return `taskId: null` with the existing `held` field naming the rule that holds it, and exit 0.
- Anything else (inflight under another session, in `failed/`, on no board folder, a dirty parent checkout) keeps throwing as today.

The executor command already ends with `[executor] idle` on `taskId: null`; change `executor.md` only if it needs to name the new field.

## Acceptance Criteria

- [x] #1 An executor whose own task is in `done/` gets exit 0, `taskId: null` and a finished marker from `executor-start`, and claims nothing.
- [x] #2 An executor whose own task is queued but not eligible, or whose board is held, gets exit 0, `taskId: null` and the reason in `held`.
- [x] #3 A task that is inflight under another session, in `failed/`, or on no board folder still exits non-zero with the current message, and so does a dirty parent checkout.
- [x] #4 A waiting executor still claims its task when the task becomes eligible, and a finished one is still retired by the tick; a test covers each, or the PR names the existing test that does.
- [x] #5 `executor.md` tells the executor to send no message in the two exit-0 cases.

## Final Summary

## Summary

`executor-start` now exits 0 for a spawned executor whose task is finished (`finished: true`) or waiting (reason in `held`), and `executor.md` tells it to send no message. The dispatch tick now wakes a waiting spawned executor once its task is claimable, and downs a finished one.

## Changes

- ai-sdlc-plugin/commands/executor.md
- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/mods/tests/hierarchy-dispatch.test.ts
- docs/operations/cli-hierarchy.md
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/dispatch-loop-ephemeral.test.ts
- pipeline-cli/src/hierarchy/ephemeral-tick.ts
- pipeline-cli/src/hierarchy/executor-start.test.ts
- pipeline-cli/src/hierarchy/executor-start.ts
- pipeline-cli/src/hierarchy/start-record.ts

## Design decisions

Test caveat: the last full `pnpm test` run had one failure, a phrase assertion in executor.test.mjs. I fixed it, then re-ran the plugin command tests (560 pass) and the gates that follow the recursive tests, all green. I did not repeat the whole `pnpm test` after that fix or the later test-fixture type fix (executor-start.test.ts re-run, 42 pass).

Beyond the acceptance criteria: the tick never woke a spawned executor, and only downed a finished one on a verdict newer than its start. Exit 0 alone would have left them idle with no alert, so I added both paths. A task parked in `blocked/` is treated as waiting.

The task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1689/backlog/tasks/) has an uncommitted `status: In Progress` change that I did not make; I left it for finalize.

Possible separate issue, not verified: `wakeIdleExecutors` in dispatch.ts skips every name matching `ai-sdlc-executor-*`, which would also skip a standing executor with such a name.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
