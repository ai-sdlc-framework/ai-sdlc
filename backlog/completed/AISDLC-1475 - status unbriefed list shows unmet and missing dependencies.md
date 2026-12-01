---
id: AISDLC-1475
title: "cli-hierarchy status unbriefed list shows unmet and missing dependencies instead of offering the task for a brief"
status: Done
priority: low
labels:
  - pipeline-cli
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/auto-brief.ts
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/dispatch/board.ts
---

## Description

Reported by the ai-sdlc-enterprise planner (pipeline-cli 0.47.0, 2026-11-29): `cli-hierarchy status` listed ENT-52 under "unbriefed (dispatchable, on no brief, not on the board)" with the hint to write a brief, although its frontmatter has `dependencies: [ENT-44, ENT-45]` and ENT-45 had no backlog file on origin/main (repro: ai-sdlc-enterprise 4f47459, before its filing PR #204 landed).

Confirmed on main: `listUnbriefed` (`pipeline-cli/src/hierarchy/auto-brief.ts` ~90-115) decides eligibility from `readDispatchFacts` (~25-48): `dispatchable`, `blocked.reason`, status. It never reads `dependencies`, so any task with unmet deps, existing or missing, is offered for a brief. Dispatch itself is safe: the queue fills `after` from frontmatter (`dispatch/enqueue.ts` ~65-73, ~122-125), and claim and held triage treat a dependency with no task file as unmet (`isDoneOnMain`, `dispatch/board.ts` ~318-322, ~373-375); `cli-hierarchy brief` reports it as "not found in the backlog" (`hierarchy/brief.ts` ~219-227). So the effect is a misleading planner prompt: a brief written from that list queues a task that sits held forever, and a dependency id with no task file is never surfaced as its own problem.

**Five-step review (requirements first).**
1. Question: the requirement is "the unbriefed line lists only tasks a brief would make claimable now, and names why the others are not".
2. Delete: nothing.
3. Simplify: in `listUnbriefed`, read frontmatter `dependencies` with the same done rule claim uses (`isDoneOnMain` / done ids). Tasks with unmet deps move to a separate `status` line, `unbriefed, waiting: <id> waits on <dep>`; a dep id with no task file is shown as `<dep> (no task file)`.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [x] #1 A dispatchable task whose dependency is not completed on main is not on the `unbriefed` line; it appears on a `waiting` line naming the dependency. Vitest covers existing-unmet, missing (no task file) and met.
- [x] #2 A dependency id that resolves to no task file is labelled `(no task file)` in that line.
- [x] #3 Auto-brief callers of `listUnbriefed` (e.g. `cli/file.ts` ~636) keep their current behaviour or use the same filter, stated in the PR body.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Fixed the format:check failure. It came from an untracked runtime file, pipeline-cli/.ai-sdlc/state/operator-digest/producer.json, not from the code diff. I deleted that file and added `**/.ai-sdlc/state/` to .gitignore so a nested runtime state directory is ignored by git and prettier. The earlier AISDLC-1475 code change (unbriefed and waiting split in auto-brief.ts and status.ts) is unchanged.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1475/.gitignore

## Design decisions

The producer.json file (written 20:28 local, during the orchestrator's verify run) is the operator-digest producer state that runDigestProducer writes under &lt;projectRoot&gt;/.ai-sdlc/state. Some run used pipeline-cli/ as the project root. A full pnpm test afterwards did not write it again, and the hierarchy test files alone did not either, so I could not find which run writes it; it may depend on time or the environment, and it is not part of this task's diff. The root .gitignore only had the anchored `.ai-sdlc/state/` entry, so the nested directory was not ignored and prettier --check (which reads .gitignore) flagged it. The new `**/.ai-sdlc/state/` entry fixes that. I confirmed format:check passes with a planted nested state file. Per AISDLC-1227 I did not rebase, push or open a PR: commit only.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
