---
id: AISDLC-1479
title: "A dispatch tick whose process run rejects records the rejection, not a made-up exit code 1 with no output"
status: Done
priority: medium
labels:
  - plugin
  - hierarchy
  - bug
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
---

## Description

Reported by the ai-sdlc-enterprise planner (plugin 0.47.0, 2026-11-29): two dispatch escalations `cli-hierarchy tick did not return a result: no output (exit code 1, after 30.1s)` at 20:02:36Z (load ~12 on 12 cores) and 21:24:07Z (normal load), files `ai-sdlc-enterprise/.ai-sdlc/dispatch/escalations/TICK-1795982556995.json` and `TICK-1795987447498.json`; empty logTail, no failureRecord. The board kept draining between them. The cause cannot be read from the record.

Confirmed on main:
- `runCli` (`ai-sdlc-plugin/hooks/hierarchy/dispatch.ts` ~198-213) wraps `p.runProcess` in `safe()`. When `$.process.run` rejects (a host-side timeout or kill, not a child exit), `safe()` (`executor.ts` ~166-186) sends the message to the swallow sink only and returns `{ ok: false }` with no value; `runCli` then sets `code = 1` (`?? (r.ok ? 0 : 1)`) and empty stdout/stderr. `tick()` (~452-463) escalates "no output (exit code 1, after Ns)", so a rejection is reported as a child that exited 1 silently.
- Both reports ran 30.1s, which equals `DEFAULT_TICK_MS = 30_000` (~35) and suggests a host bound on the run rather than the CLI failing; this is not proven from here.

**Five-step review (requirements first).**
1. Question: the requirement is "a tick failure record names why the tick failed". A cause dropped before the record is the defect; changing tick timing is not required until the cause is known.
2. Delete: the invented `code = 1` when the run itself rejected.
3. Simplify: `safe()` returns the error message alongside `ok: false` (callers that ignore it are unchanged); `runCli` returns `{ ok: false, rejected: <message> }` with `code` undefined when `runProcess` rejected; `tick()` writes `process run rejected: <message> (after Ns)` into the escalation and the module health reason instead of `exit code 1` / `no output`. A real child exit keeps today's text.
4. Accelerate: none.
5. Automate: tests below. Any timeout change waits for the first escalation that names the cause (a follow-up task if it shows a host bound).

## Acceptance Criteria
- [x] #1 A `runProcess` port that rejects with `Error('timed out after 30000ms')` produces a TICK escalation and health reason containing `process run rejected: timed out after 30000ms`, and neither says `exit code 1` nor `no output`.
- [x] #2 A child that exits 1 with empty output still reports `no output (exit code 1, after Ns)`; a child killed by a signal still reports the signal.
- [x] #3 `safe()` callers that read only `ok`/`value` behave as before (existing hook tests unchanged).
- [x] #4 `node --test` / Vitest covers #1-#3; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

When the host's process run rejects (a timeout or kill on the host side), the dispatch tick escalation and the module health reason now say `process run rejected: <message> (after Ns)`. Before, they reported a made-up `no output (exit code 1)`. A child that really exits keeps today's text, and so does one killed by a signal. `safe()` now also returns the error message when `ok` is false, so a caller that wants the cause can read it.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1479/ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1479/ai-sdlc-plugin/hooks/hierarchy/executor.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1479/ai-sdlc-plugin/mods/tests/hierarchy-dispatch.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1479/backlog/tasks/AISDLC-1479 - a dispatch tick whose process run rejects records the rejection instead of a made-up exit code 1.md

## Design decisions

`runCli` now returns `code: undefined` plus `rejected: <message>` when the run rejects, instead of `code: 1`. The other `runCli` callers only read `ok` and `stdout`/`stderr`, so they are unaffected. One small addition beyond the task: `firstLineOf` also names the rejection for reconcile and sweep failures, so those health reasons give the cause too. The new tests cover it. The backlog task file is in the commit only for its status change from To Do to In Progress. Tick timing is unchanged, as the task asks. The pre-push patch-coverage check covered 24 of 24 changed lines.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: a tick timeout change waits until an escalation names the actual cause
