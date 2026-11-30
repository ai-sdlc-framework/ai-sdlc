---
id: AISDLC-1479
title: "A dispatch tick whose process run rejects records the rejection, not a made-up exit code 1 with no output"
status: In Progress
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
- [ ] #1 A `runProcess` port that rejects with `Error('timed out after 30000ms')` produces a TICK escalation and health reason containing `process run rejected: timed out after 30000ms`, and neither says `exit code 1` nor `no output`.
- [ ] #2 A child that exits 1 with empty output still reports `no output (exit code 1, after Ns)`; a child killed by a signal still reports the signal.
- [ ] #3 `safe()` callers that read only `ok`/`value` behave as before (existing hook tests unchanged).
- [ ] #4 `node --test` / Vitest covers #1-#3; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
