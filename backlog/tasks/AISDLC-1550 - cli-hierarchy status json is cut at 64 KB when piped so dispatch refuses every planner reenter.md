---
id: AISDLC-1550
title: "cli-hierarchy status --json is cut at 64 KB when piped, so dispatch refuses every planner reenter"
status: To Do
priority: high
labels:
  - fix
  - hierarchy
  - plugin-hooks
dependencies: []
references:
  - pipeline-cli/bin/cli-hierarchy.mjs
  - pipeline-cli/src/hierarchy/status.ts
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - docs/operations/cli-hierarchy.md
---

## Description

On 2026-12-12 the dispatch session refused two planner `reenter` requests in a row (AISDLC-1549, 20:17Z and 20:19Z) with `reenter refused: only the planner session (planner) may send it, not ai-sdlc-planner`. A request sent two minutes earlier from the same session had passed the sender check. PRs #3425 and #3430 cannot be sent back until this is fixed.

Three defects chain:

1. **Output cut at 64 KB.** `pipeline-cli/bin/cli-hierarchy.mjs` ends with `runHierarchyCli().then((code) => process.exit(code), ...)`. `process.exit` does not wait for a pipe to drain, so a reader on a pipe gets the first 65,536 bytes only. Measured: `cli-hierarchy status --json --board-dir .ai-sdlc/dispatch > file` writes 2,160,269 bytes; the same command `| wc -c` gives 65,536 and `JSON.parse` fails with "Unterminated string in JSON at position 65536".
2. **`status --json` is 2.1 MB.** 2,155,262 of those bytes are the `watchdog` field: the `pending` lists of two rows (6,777 and 529 items) and a `deliveries` array of 6,778 entries. Every other field together is under 5 KB. (Why those rows are that long is AISDLC-1551.)
3. **The sender check depends on that output.** `isPlannerSender` (`ai-sdlc-plugin/hooks/hierarchy/dispatch.ts`) accepts `sender === state.plannerName`, else looks for a planner row in `currentStatus()`, which runs `status --json` and parses stdout. `plannerName` is only ever `options?.plannerName ?? 'planner'` and nothing passes the option, so it is the literal `planner` and the roster lookup is the only path that accepts `ai-sdlc-planner`. When the parse fails, `currentStatus` returns null and every planner is refused. `refreshPane` reads the same output, so the board pane is built from null as well.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: dispatch must know that a `reenter` comes from its own planner (AISDLC-1488, AISDLC-1517); that stands. It does not need the full status report to know it: the roster file names the planner. 2. Delete: remove the `pending` item lists and the `deliveries` array from the `watchdog` section of `status --json`; no reader of status needs them (the watchdog report file keeps them). 3. Simplify: the sender check reads the planner entries from the roster (`<board>/hierarchy.json`) directly. 4. Accelerate: a status call drops from 2.1 MB to a few KB on every tick and pane refresh. 5. Automate: a test pipes a status larger than 64 KB and parses it; a test bounds the size of `status --json`.

- The bin shim sets `process.exitCode` and lets the process end, or waits for stdout to drain before exiting. Check the other `pipeline-cli/bin/*.mjs` shims for the same `process.exit` after a stdout write and fix each one that prints JSON a caller parses.
- `status --json` carries, per watchdog row, the counts and at most a small fixed number of example items, and no `deliveries` array.
- `isPlannerSender` reads planner names from the roster file; a status failure never turns into "not the planner". When the roster itself cannot be read, the refusal says so (`cannot read the roster`), not that the sender is the wrong session.
- A failed `status --json` parse in the dispatch module is logged and reported to the planner once, not swallowed as null.

## Acceptance Criteria

- [ ] #1 `cli-hierarchy status --json` piped to a reader returns complete, parseable JSON when the output is larger than 64 KB (test spawns the bin with a board fixture that makes the output exceed 64 KB and parses stdout).
- [ ] #2 With 7,000 open escalation files in a fixture board, `status --json` is under 64 KB, and the watchdog section still gives each row's gap count (test).
- [ ] #3 A `reenter` from a session that the roster file lists with role `planner` is accepted when `status --json` fails or returns unparseable output (test in the dispatch module).
- [ ] #4 A `reenter` from a session not on the roster as planner is still refused (existing behaviour, test kept).
- [ ] #5 When the dispatch module cannot parse `status --json`, it logs the failure and sends the planner one line; it does not repeat the line on every tick (test).
- [ ] #6 Every `pipeline-cli/bin/*.mjs` shim that calls `process.exit` after writing to stdout is listed in the PR body with what was done for it.
- [ ] #7 `docs/operations/cli-hierarchy.md` describes the roster-file sender check and the bounded watchdog section; `HOOKS_MODULE_BUILD` is bumped.

## Context

No knowledge entries matched (`cli-context query` for "status json truncated pipe stdout flush" and "reenter planner sender roster", 2026-12-12). Found by the planner session on 2026-12-12 while sending back PRs #3425 and #3430; the operator approved filing under this title. After this lands the dispatch session must be restarted (`cli-hierarchy restart ai-sdlc-operator-dispatch`) to load the new module. Related: AISDLC-1551 (why the watchdog rows are that long).
