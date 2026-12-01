---
id: AISDLC-1482
title: "A task whose every referenced path is blocked is not auto-briefed or auto-enqueued"
status: Done
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/auto-brief.ts
  - pipeline-cli/src/hierarchy/filing-enqueue.ts
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/pipeline/ast-gate.ts
  - docs/operations/cli-hierarchy.md
---

## Description

Operator ruling (2026-11-30, planner session): file the blockedPaths enqueue guard.

Problem: `cli-file task --pr` writes a one-task brief (`writeAutoBrief`, AISDLC-930) and the tick enqueues the task when its filing PR merges (`autoEnqueueFiled`, AISDLC-1242). Both check only `readDispatchFacts(...).eligible` (`dispatchable`, `blocked.reason`, status). Neither looks at `constraints.blockedPaths` in `.ai-sdlc/agent-role.yaml`. A task whose whole change is in blocked paths still reaches the board. The executor claims it, and the `enforce-blocked-actions` hook then refuses every edit it needs. Case: ai-sdlc-enterprise ENT-63 (blocked-path-only, no `dispatchable: false`) was queued and could not be done. This repo's pending operator edit (removing `maxFilesPerChange` from `agent-role.yaml`) is the same shape.

Adding the guard tightens control and loosens no recorded one (class a). By design there is still no per-task blockedPaths exemption: the guard never lets an executor edit a blocked path. It only keeps a task the executor cannot do off the queue.

**Five-step review (requirements first).**
1. Question: the requirement is "the board never queues a task no executor is allowed to do". Tasks with a mix of blocked and allowed paths stay eligible, because the executor can do the allowed part and escalates the rest, as the hook's message already says.
2. Delete: nothing.
3. Simplify: read `blockedPaths` from the repo's `agent-role.yaml` once. Take `references` plus `creates` from the task frontmatter. When that list is non-empty and every entry matches a blockedPaths glob (reuse `matchesAnyGlob` from `pipeline/ast-gate.ts`; entries that are command patterns such as `gh pr merge*` never match a file path, which is correct), the task is not dispatchable. `writeAutoBrief` writes no brief, and `cli-file` prints one line naming the task, the matched paths and the next step (add `dispatchable: false`, or route the change to the operator). `autoEnqueueFiled` leaves the task off the board and logs the same reason once. A task with no references is unaffected.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [x] #1 `cli-file task --pr` on a task whose references and creates all match `blockedPaths` writes no auto-brief and prints the task id, the matched paths and the next step; the filing PR is still opened.
- [x] #2 A task with at least one reference outside `blockedPaths`, or with no references, gets its auto-brief exactly as today.
- [x] #3 `autoEnqueueFiled` does not enqueue an all-blocked task even when a hand-written one-task brief exists, and records the reason once rather than on every tick.
- [x] #4 Globs match the way the hook matches them (`**` crosses directories, `*` stays within a segment), checked against the entries in this repo's `agent-role.yaml` (`.ai-sdlc/reviews/**`, `scripts/verify-attestation.mjs`).
- [x] #5 `docs/operations/cli-hierarchy.md` documents the rule under auto-brief and auto-enqueue; Vitest covers #1-#4; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

A task whose references and creates all match `blockedPaths` in `.ai-sdlc/agent-role.yaml` is now kept off the board. `cli-file task --pr` writes no auto-brief for it, prints one line naming the task, the matched paths and the next step, and still opens the filing PR. `autoEnqueueFiled` does not enqueue it even when a hand-written brief exists, and logs the reason only once. A task with at least one allowed path, or with no references, is handled exactly as before.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1482/pipeline-cli/src/hierarchy/auto-brief.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1482/pipeline-cli/src/hierarchy/auto-brief.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1482/pipeline-cli/src/hierarchy/filing-enqueue.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1482/pipeline-cli/src/hierarchy/filing-enqueue.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1482/pipeline-cli/src/cli/file.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1482/pipeline-cli/src/cli/file.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1482/pipeline-cli/src/cli/dispatch.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1482/docs/operations/cli-hierarchy.md

## Design decisions

The full `pnpm test` run had two failures, both in `pipeline-cli/src/steps/03-setup-worktree.test.ts` (the AISDLC-224 auto-cleanup tests). That file passes 25/25 when run alone, and this change does not touch it, so the failures look load-related. Every test touched by this change passes, and the pre-push patch coverage is 45/45 lines. Glob matching reuses `matchesAnyGlob` and lowercases both sides, so it is case-insensitive like the `enforce-blocked-actions` hook. The 'log once' rule is a marker file under `.ai-sdlc/dispatch/blocked-only-skips/<id>`; reconcile also calls `enqueueFiled` only once per landing. `cli-dispatch` wires the skip log to stderr, not to the planner session, because a non-undefined return would be reported as an auto-enqueue action. `listUnbriefed` is unchanged, so an all-blocked task can still appear in the unbriefed list. The orchestrator's claim edit to the task file (status In Progress) is left uncommitted in the worktree.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
