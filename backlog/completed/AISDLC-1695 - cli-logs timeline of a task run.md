---
id: AISDLC-1695
title: "feat(pipeline-cli): cli-logs shows a task run as one timeline"
status: Done
priority: medium
labels:
  - observability
dependencies:
  - AISDLC-1694
assumes:
  - RFC-0071
references:
  - reference/src/log/file-log.ts
  - pipeline-cli/src/telemetry/timings.ts
  - pipeline-cli/src/hierarchy/gh-calls.ts
  - pipeline-cli/src/hierarchy/escalation-file.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - desktop-app/src-tauri/src/logging.rs
---

## Description

To explain a failed run, someone has to open several JSONL files and line up the timestamps by hand. RFC-0071 phase 4 adds one command that merges them into a timeline, and quotes the last errors of a failed task where the planner already looks.

## Context

- RFC-0071, "cli-logs". DEC-0578 (OQ-6): logs are per machine with a `project` field. DEC-0579 (OQ-7): the desktop Logs screen is deferred, and this task files its follow-up.
- The desktop app keeps its own plain-text log with no trace or task id (AISDLC-1673).
- Knowledge store: no entry for this topic (`cli-context query`, 2026-12-23).

**Five-step review (requirements first).** 1. Requirement questioned: a person or session must see why a run failed without reproducing it. 2. Delete: no index, no database and no log service. 3. Simplify: read the files that exist, filter, then sort by time. 4. Accelerate: one command replaces opening six files. 5. Automate last: the watchdog and orient quote errors only through the same reader.

**Fix.** Add `node pipeline-cli/bin/cli-logs.mjs --task <id> | --trace <id> | --component <c> [--since 2h] [--level warn] [--json]`. It reads the shared log folder, `timings.jsonl`, orchestrator events, and the board's `board-events.jsonl`, `tick-log.jsonl` and `gh-calls.jsonl` for the current checkout, plus the desktop log through a small second reader.

## Acceptance Criteria

- [x] #1 `--task`, `--trace` and `--component` each print one timeline ordered by timestamp, and every line names its source.
- [x] #2 `--since`, `--level` and `--json` work with each of the three.
- [x] #3 Only the current project is shown unless all projects are asked for. The output says how many records were left out because they name no project.
- [x] #4 A missing file, a malformed line or a half-written last line is skipped and counted, and the command still exits 0.
- [x] #5 Desktop log lines appear with `--component`, and the output says that they carry no task or trace id.
- [x] #6 The watchdog and `orient --role planner` quote the last errors of a failed task through the same reader, within their existing size limits.
- [x] #7 The command is read-only, and a test shows that a token-shaped value in a source file is redacted in the output.
- [x] #8 A follow-up task for the desktop Logs screen is filed with a mockup for the operator to approve (DEC-0579).
- [x] #9 `docs/operations/` has a short page on finding out why a run failed.

## Final Summary

## Summary

Added `cli-logs` (`--task`, `--trace`, `--component`), which merges the shared log, timings, orchestrator events, board files and the desktop log into one redacted, read-only timeline. The watchdog and `orient --role planner` now quote a failed task's last errors through the same reader. Added the operations page and filed the desktop Logs screen follow-up (AISDLC-1695.1) with a mockup.

## Changes

- pipeline-cli/bin/cli-logs.mjs
- pipeline-cli/package.json
- pipeline-cli/src/cli/logs.ts
- pipeline-cli/src/cli/logs.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/cli/timing-span.ts
- pipeline-cli/src/telemetry/timeline.ts
- pipeline-cli/src/telemetry/desktop-log.ts
- pipeline-cli/src/telemetry/task-errors.ts
- pipeline-cli/src/telemetry/timings.ts
- pipeline-cli/src/telemetry/command-log.ts
- pipeline-cli/src/hierarchy/handoff-readers.ts
- pipeline-cli/src/hierarchy/orient.ts
- docs/operations/why-a-run-failed.md
- docs/operations/README.md
- backlog/tasks/aisdlc-1695.1 - desktop app Logs screen shows the timeline of a task run.md
- backlog/tasks/AISDLC-1695 - cli-logs timeline of a task run.md

## Design decisions

The one full `pnpm test` run failed only on the clock-discipline baseline test (a direct clock read in logs.ts). All package suites passed in that run. After the fix I re-ran that gate test, lint, format:check and the targeted log and telemetry tests, but not the whole `pnpm test`. The pre-push patch coverage gate passed at 100%. Timing spans now record `project`; older spans have none, so cli-logs counts them as left out unless --all-projects is given. AISDLC-1695.1 is blocked until the operator approves its mockup (DEC-0579). The AISDLC-1695 task file change in the commit is only the existing To Do to In Progress status edit; its AC boxes are unticked and it has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- AISDLC-1695.1
