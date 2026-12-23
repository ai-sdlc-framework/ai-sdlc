---
id: AISDLC-1704
title: "fix(plugin): session rotation clears when the plugin store is full"
status: Done
priority: high
labels:
  - bug
  - hierarchy
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - ai-sdlc-plugin/hooks/hierarchy/planner.ts
  - ai-sdlc-plugin/mods/tests/hierarchy.test.ts
---

## Description

On 2026-12-23 from 18:33 to 18:35 UTC the planner session was asked for its handoff more than ten times in a row and was never cleared. The operator had to type `/clear`.

Cause: the plugin store (`$.store`, one file per plugin for the whole machine) was full. The host refuses a write that takes it over 4,194,304 characters. The module log shows it: `swallowed p.storeSet: ... the store would be 4195191 characters, over the 4194304 limit`.

- `rotate()` in `executor.ts` writes the resume record with a bare `await p.storeSet(ROTATION_KEY, ...)` before the clear. The write threw, so the clear never ran and no line reached `rotations.jsonl`.
- `finishRotation` had already reset `handoffTurnPending`, so the next trigger started a new rotation with a new handoff prompt, without end.
- `log()` appends to a list in the same store and never trims it. Logs were 94% of the store: 22,230 lines under the old key `hierarchy/log`, 7,502 and 6,146 lines under two project keys.

The logs were trimmed by hand on 2026-12-23, so the fault is gone until they grow back. All three roles use `rotate()` or `log()`.

## Context

- No knowledge entry covers the plugin store. Earlier work: AISDLC-1466 (handoff written as code), AISDLC-1575 (one handoff prompt per rotation), AISDLC-1517 (project-scoped keys), AISDLC-1464 (rotation log).

**Five-step review (requirements first).** 1. Requirement questioned: a clear needs a written handoff, not a store write. 2. Delete: old log lines, and the old unscoped `hierarchy/log` key. 3. Simplify: one capped append in `log()`. 4. Accelerate: a rotation ends on its first try. 5. Automate: tests pin a store that refuses writes.

**Fix.** Cap the log at its newest 300 lines on each append. Make every store write in `rotate()` best effort: keep the resume record in the module state too, which survives a clear, and let `resumeAfterClear` use it when the store has none. Stop a rotation that ends with no clear, compact or exit from starting again by itself.

## Acceptance Criteria

- [x] #1 `log()` keeps at most the newest 300 lines per key, and trims a longer list left by an earlier version on the first append.
- [x] #2 The module removes the unscoped `hierarchy/log` key at session start; no other key is touched.
- [x] #3 With a store whose `set` always throws, a planner rotation and an executor rotation each run the clear once, submit one handoff prompt, and run the resume command in the new session with the last reply (planner).
- [x] #4 With that same store, `<board>/log/rotations.jsonl` gets a line for the rotation that names the refused store write.
- [x] #5 If the clear step throws for any other reason, the session gets no second handoff prompt until a new `rotate` request or a new session, and one line in `rotations.jsonl` gives the reason.
- [x] #6 The tests for #3 and #5 fail on the code before this change.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Session rotation now clears even when the plugin store is full: the resume record is also held in memory, the module log is capped at 300 lines per key, and the unscoped `hierarchy/log` key is deleted at session start. A clear step that throws records one `rotations.jsonl` line and submits no further handoff prompt. Draft PR #3929 is open.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/executor.ts
- ai-sdlc-plugin/hooks/hierarchy/planner.ts
- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/hooks/hierarchy/register.tsx
- ai-sdlc-plugin/mods/tests/hierarchy.test.ts
- ai-sdlc-plugin/mods/tests/hierarchy-project-scope.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The full build, test, lint and format:check run exited 0 before the rebase onto origin/main, and the pre-push gates passed after it with 100% patch coverage. The new tests fail against the previous module sources (9 failures). For AC5, a session.measure under the rotation threshold also counts as a new context, because the host does not fire session.start after a clear; this is stated as an assumption in the PR body. The same store-write protection was applied to the dispatch host's rotateHost. HOOKS_MODULE_BUILD went from 6 to 7, so running sessions need to reload to pick up the fix. `claude plugin validate ai-sdlc-plugin` passed with a README advisory. The task file /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1704/backlog/tasks/AISDLC-1704 - session rotation clears when the plugin store is full.md has an uncommitted status change (To Do to In Progress) that I did not make; I left it out of the commit for finalize to handle.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
