---
id: AISDLC-1697
title: "fix(pipeline-cli): the watchdog skips answered escalation files without opening them"
status: Done
priority: high
labels:
  - bug
  - hierarchy
  - performance
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff-readers.ts
---

## Description

On 2026-12-23 the watchdog completed no run from 05:13Z to at least 05:24Z; its limit is 90 seconds. The process was not hung. It was opening the files of the board's `escalations/` folder one by one while the disk was busy. A restart of the launchd job did not help: the new process was at the same work.

The folder held 7,040 escalation files and 7,040 `.answered` markers, so no escalation was open. `openEscalations` in `handoff-readers.ts` reads and parses each `.json` file first and checks for its marker afterwards. It also looks up the marker with `all.includes(...)` on an array of about 14,000 names, once per file.

While the watchdog is late, dispatch sends the planner a `watchdog stale` message about every 30 seconds, and real gaps go unreported.

## Context

- Knowledge store: no entry for this topic (`cli-context query`, 2026-12-23).
- Evidence: `lsof` and `sample` of the watchdog process, before and after the restart, showed it in `open` and `read` on files of `escalations/`.
- What made the disk busy is a separate question and is not part of this task.

**Five-step review (requirements first).** 1. Requirement questioned: the reader needs the open escalations; an answered one is never reported, so its body is not needed. 2. Delete: the reads of answered files go away; no file is deleted or moved. 3. Simplify: one directory listing held in a `Set`, with the marker checked before the read. 4. Accelerate: a run opens only unmarked files, zero on the board above. 5. Automate: one test pins it.

**Fix.** In `openEscalations`, build a `Set` from the directory listing, skip a file whose `.answered` marker is in the set, and only then read the JSON. The `answeredAt` check and the completed-task check stay as they are for files without a marker.

## Acceptance Criteria

- [x] #1 `openEscalations` does not read an escalation file that has an `.answered` marker; a test fails if such a file is opened.
- [x] #2 The result is unchanged for an open file, a file with `answeredAt` and no marker, and a file whose task is completed on main (tests).
- [x] #3 The marker lookup uses a `Set`, not a search of the array for each file.
- [x] #4 No escalation file or marker is deleted, moved or rewritten by this change.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

openEscalations now checks for the `.answered` marker through a Set before reading a file, so answered escalation files are never opened. A new test fails if a marked file is read. Draft PR #3909 is open.

## Changes

- pipeline-cli/src/hierarchy/handoff-readers.ts
- pipeline-cli/src/hierarchy/handoff-readers-escalations.test.ts

## Design decisions

The full build, test, lint and format run passed before a one-line type cast was added to the new test (the pre-push typecheck rejected the direct cast). After that change I re-ran only Prettier and the new test file, plus the pre-push gates, which passed with 100% patch coverage. The task file at /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1697/backlog/tasks/ has an uncommitted status change to In Progress that was there before my edits; I left it for finalize. The commit trailer follows the task template and CLAUDE.md.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
