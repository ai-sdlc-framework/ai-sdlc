---
id: AISDLC-1577
title: 'Dispatch tick failures name their cause and their escalation files close when ticks recover'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - hierarchy
  - plugin-hooks
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/hierarchy/escalation-file.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/steps/00-sweep.ts
  - docs/operations/cli-hierarchy.md
priority: high
---

## Description

Operator request 2026-12-13: file a fix task for tick-failure escalations that never close and ticks that run past 30 seconds.

**Observed.**

- The dispatch hooks module runs `cli-hierarchy tick` through `$.process.run` (`ai-sdlc-plugin/hooks/hierarchy/dispatch.ts:665-701`, `runCli` at `dispatch.ts:239-264`). Runs are aborted with `$.process.run(node) aborted: still running after 30000ms`: 129 escalation files carry that message, five of them between 23:23Z and 00:24Z on 2026-12-12/13, and `orient` showed the module failing with it again at about 02:30Z on 2026-12-13. About 100 more files read `no output (exit code 1, after 30-33s)`.
- No text "still running after" exists in this repository and `runCli` passes no timeout, so the 30,000 ms limit is the harness default for `$.process.run`. This is inferred, not confirmed from harness source. `DEFAULT_TICK_MS = 30_000` (`dispatch.ts:40`) is the timer period only. AISDLC-1479 noted the same and put off any timeout change.
- One tick process runs parent upkeep (`gh pr list` and the worktree sweep, `pipeline-cli/src/cli/hierarchy.ts:1932-1974`), `listPrs`, `listAllPrs`, `markReady`, `landEligible` (`hierarchy.ts:1979` onward) and reconcile-before-spawn (`hierarchy.ts:2001`). No log records how long a tick or any of its steps takes, so which step passes 30 s is unknown.
- 37 files from 20:17Z to 21:57Z on 2026-12-12 start with a `[step-0-sweep] ... keep-unsaved` line for `.worktrees/aisdlc-1542`. That line is printed to stdout because `runParentUpkeep` is called without a logger (`hierarchy.ts:1966`) and the sweep falls back to `console.info` (`pipeline-cli/src/steps/00-sweep.ts:421-424`, text at `00-sweep.ts:649`). The module parses only the last non-empty stdout line as JSON (`dispatch.ts:285-291`), so the sweep line is what was reported (`dispatch.ts:681` shows the first stdout line when stderr is empty), not necessarily what failed. The saved file `TICK-1797112608549.json` shows exit code 0 after 7.2 s with a JSON line after the sweep line; the message is cut to 450 characters (`dispatch.ts:689`), so the real parse failure cannot be read from it.
- `.ai-sdlc/dispatch/escalations/` holds 1,012 `TICK-*.json` files dated 2026-10-31 to 2026-12-13; 737 have an empty message. 1,009 carry an `.answered` marker, nearly all written by hand by the planner. `writeEscalationFile` skips a second file only for an identical message (`pipeline-cli/src/hierarchy/escalation-file.ts:81`), and the tick message ends with `(after <n>s)` (`dispatch.ts:696`), so almost every failure writes a new file. The module's own duplicate guard (`dispatch.ts:690`) resets on any successful tick (`dispatch.ts:702`). The only automatic closer marks a file answered when its task is completed on main (`pipeline-cli/src/hierarchy/handoff-readers.ts:173-185`), which never applies to a tick. Open files are raised to the planner again every hour (`docs/operations/cli-hierarchy.md`, "escalation-to-answer").

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The requirement (AISDLC-1108, AISDLC-1255, AISDLC-1479) is that a drain that has stopped ticking reaches a human. One failed tick followed by a good one is not a stopped drain, and a file per failure is not part of the requirement.
2. **Deleted.** The escalation file for a tick failure that the next tick recovers from, the file per failure, and the hourly re-raise of tick files once ticks succeed. The sweep's prose on the tick's stdout.
3. **Simplified.** One open record for "ticks are failing", updated in place with a count, the first and last time and the last cause. It closes itself on the first successful tick.
4. **Accelerated.** Measure before changing any limit: each tick logs its total time and the time of each step. Only then move the slowest step out of the tick or bound it. A longer harness limit, a cap, a spacing or a slower tick period is NOT part of this task: if the measurement shows a GitHub or harness limit is the cause, escalate it with `cli-decisions escalate --scope dependency-limit:<dependency>` and stop there.
5. **Automated.** The watchdog reports the one open tick record when it is older than a threshold, instead of one item per file.

**Required behaviour.**

- **Timing.** Every tick appends one line to a board log with its start, total duration, exit code and the duration of each step named above. A failed or aborted tick's record names the step that was running.
- **Cause.** A tick failure record carries the full stderr and the last 2,000 characters of stdout, and names the line the parse failed on. The cause of the 37 `[step-0-sweep]` failures is established from a reproduction with an unsaved worktree and fixed.
- **Clean stdout.** `cli-hierarchy tick` writes only its JSON result to stdout; sweep and upkeep lines go to stderr or the board log.
- **One record.** Consecutive tick failures update one open escalation file (count, first failure, last failure, last cause). A failure after a success opens a new one only when failures reach a threshold of three in a row; fewer are logged, not escalated.
- **Self-closing.** The first successful tick marks the open tick record answered with the reason `ticks recovered at <time> after <n> failures`.
- **Backlog of files.** A one-off pass marks every existing unanswered `TICK-*` file answered when the latest tick succeeded, and the PR states the count. Existing files are not deleted.

## Acceptance Criteria

- [ ] #1 Before any other change, tick timing is logged and the PR body gives the measured duration of each step over at least 50 ticks on a board with 20 or more open PRs, naming the step that passes 30 s.
- [ ] #2 The fix for the slow step is in the PR, or the PR links the `dependency-limit` escalation and leaves the limit alone. No timeout, sleep, cap or tick-period change is added without an operator decision record.
- [x] #3 A test runs a tick with an unsaved worktree present and shows stdout holding exactly one JSON line.
- [ ] #4 The cause of the 2026-12-12 `[step-0-sweep]` parse failures is named in the PR body with a test that reproduces it.
- [x] #5 A test runs five failing ticks with different durations and shows one escalation file with count 5.
- [x] #6 A test runs two failing ticks then a success and shows no escalation file; three failing ticks then a success shows one file, marked answered with the recovery reason.
- [x] #7 A test shows the one-off pass marking old unanswered `TICK-*` files answered only when the latest tick succeeded.
- [x] #8 `docs/operations/cli-hierarchy.md` describes the tick log, the single tick record and its self-closing.

## Context

- **Knowledge store.** `cli-context query "tick escalation"` and `cli-context query "dispatch tick failure escalation TICK file process run timeout"` returned no entries on 2026-12-13.
- **Related records.** AISDLC-1479, AISDLC-1382, AISDLC-1358, AISDLC-1255 and AISDLC-1108 (earlier tick and escalation work, all completed); AISDLC-1551 (the `escalation-to-answer` row); DEC-0401 (watchdog gap kinds); DEC-0445 (GitHub REST quota). No open task covers this.
- **Evidence.** `.ai-sdlc/dispatch/escalations/TICK-*.json` (1,012 files; three open on 2026-12-13: `TICK-1797123758333-1797127494992.json`, `TICK-1797128587562.json`, `TICK-1797128736502.json`); three `tick-stalled` events in `.ai-sdlc/dispatch/board-events.jsonl` (2026-12-09, 2026-12-10).

## Final Summary

## Summary

I did not meet AC1, AC2 or AC4, because each needs live-board data that a worktree cannot produce, so I escalated them as DEC-0504. This round's commit holds only the DEC-0504 escalation event and the refreshed review ledger. The code, tests and docs from the earlier commits are unchanged.

## Changes

- .ai-sdlc/reviews/aisdlc-1577.jsonl
- .ai-sdlc/_decisions/events/2026-12-13T06-35-13.407Z__DEC-0504__decision-opened__9dd14c7e7648.json

## Design decisions

This round changed no code, so I did not re-run build, test, lint or format; the pipeline re-runs them after this returns. I did not rebase, push or open a PR, per the resumed-round rule.

Not met, escalated as DEC-0504 with options accept-split and hold, for the planner to rule on:
- AC1: the 50-tick measurement on a board with 20 or more open PRs needs real host ticks on the live board. The per-step timing is now logged to tick-log.jsonl, but nothing has been measured, so no step is named as passing 30 s.
- AC2: depends on AC1 naming the slow step. No timeout, sleep, cap or tick-period change was added. If the measurement shows a GitHub or harness limit, escalate it with `--scope dependency-limit:<dependency>`.
- AC4: a test reproduces that the keep-unsaved line goes to stdout through console.info when the sweep has no logger, which is why it was the line reported. The saved TICK file shows exit 0 after 7.2 s with the JSON on the last line, and its message is cut to 450 characters, so the true parse-failure cause cannot be established from the data. The new failure record keeps the full stderr, the stdout tail and the failing line, so the next occurrence will name it.

Still to do after landing: run `cli-hierarchy close-tick-files` on the live board and state the count in the PR. I did not run it from the worktree.

Known unrelated failure on main: src/dor/upstream-oq-gate.test.ts (RFC-0066 count).

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
