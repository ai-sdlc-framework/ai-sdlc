---
id: AISDLC-1487
title: "A roster entry whose executor session is gone no longer holds a spawn slot"
status: Done
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/ephemeral-tick.ts
  - docs/operations/cli-hierarchy.md
---

## Description

On 2026-11-30 the drain stalled for hours with 17 queued tasks, an executor cap of 3 and only one executor working. `cli-hierarchy status` listed:

```
dynamic executor: ai-sdlc-executor-aisdlc-1402 task AISDLC-1402 age 13h55m (gone)
dynamic executor: ai-sdlc-executor-aisdlc-1446 task AISDLC-1446 age 13h40m (gone)
dynamic executor: ai-sdlc-executor-aisdlc-1483 task AISDLC-1483 age 1h51m (finished, not stopped)
```

`dynamicExecutors()` (`pipeline-cli/src/hierarchy/ephemeral-tick.ts`) counts every rostered executor entry, whether or not its tmux session still exists. `spawnForEligibleClaims` computes `slots = cap(live.length) - live.length`, so the two gone entries plus 1483 filled the cap and nothing spawned.

Nothing removed the gone entries:

- `downFinishedExecutors` downs an entry only when its task has a verdict written at or after the entry's `startedAt`. Tasks 1402 and 1446 had gone back to the queue with no new verdict, so neither entry ever qualified.
- `reapOrphanSessions` handles the reverse case only: a tmux session with no roster entry.

The planner cleared the stall by hand with `cli-hierarchy down --role <name>` for both entries.

**Five-step review (requirements first).**
1. Question: the requirement is "a spawn slot is held only by an executor session that exists". Status already detects a gone session (it prints `(gone)`), so the fact is available to the tick.
2. Delete: no new timer, grace period or config knob.
3. Simplify: in the tick, drop (down) a rostered dynamic executor whose session is gone, using the same liveness probe `status` uses for `(gone)`. An inflight manifest it held goes back to the queue, as `down` already does. Alternatively, exclude gone entries from the slot count. Prefer dropping them, so the roster stays truthful.
4. Accelerate: the drain-stall check names gone roster entries holding slots as a stall cause.
5. Automate: the tick does this every run. No planner or operator step.

## Acceptance Criteria
- [x] #1 A rostered dynamic executor whose tmux session no longer exists is removed from the roster by the dispatch tick. Any inflight manifest it held is returned to the queue, as `cli-hierarchy down` does. The tick report names it.
- [x] #2 With cap 3, two gone entries and one live entry, the next tick spawns two executors for eligible queued claims. A unit test covers this case.
- [x] #3 A live session, and a session tagged with a different board dir, are never removed. Tests cover both.
- [x] #4 `docs/operations/cli-hierarchy.md` (termination rule) documents the gone-session rule.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Fixed the round-1 correctness finding: executorSessionGone now counts a session as gone only on tmux's clean 'absent' answer (has-session exit 1, not timed out). A probe that times out (status 124 or timedOut), a runner that cannot start tmux (status null) or any other status counts as not gone, so a stalled tmux server can no longer make the tick tear down live executors and lose their work.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1487/pipeline-cli/src/hierarchy/spawn.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1487/pipeline-cli/src/hierarchy/spawn.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1487/docs/operations/cli-hierarchy.md

## Design decisions

Resumed review round: the new work is committed on the task branch and not pushed, because the orchestrator pushes in a resumed round. Draft PR #3230 already exists. executorSessionGone now runs has-session through tmuxRun itself and checks `status === 1 && timedOut !== true`. hasSession is unchanged, so the other callers (spawn reuse, down, attach, pane-exit) behave as before. A new test in spawn.test.ts checks three cases, all expected to read as not gone: a timed-out probe (status 124 with timedOut), a timedOut flag with status 1, and an ENOENT runner result (status null). The gone-sessions paragraph in docs/operations/cli-hierarchy.md now says a timed-out or failed probe leaves the entry in place. There is also an uncommitted change to the AISDLC-1487 backlog task file, and an untracked .ai-sdlc/reviews/aisdlc-1487.jsonl. I did not make either change, so I left both out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
