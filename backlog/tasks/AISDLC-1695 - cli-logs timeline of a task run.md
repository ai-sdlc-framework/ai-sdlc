---
id: AISDLC-1695
title: "feat(pipeline-cli): cli-logs shows a task run as one timeline"
status: In Progress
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

- [ ] #1 `--task`, `--trace` and `--component` each print one timeline ordered by timestamp, and every line names its source.
- [ ] #2 `--since`, `--level` and `--json` work with each of the three.
- [ ] #3 Only the current project is shown unless all projects are asked for. The output says how many records were left out because they name no project.
- [ ] #4 A missing file, a malformed line or a half-written last line is skipped and counted, and the command still exits 0.
- [ ] #5 Desktop log lines appear with `--component`, and the output says that they carry no task or trace id.
- [ ] #6 The watchdog and `orient --role planner` quote the last errors of a failed task through the same reader, within their existing size limits.
- [ ] #7 The command is read-only, and a test shows that a token-shaped value in a source file is redacted in the output.
- [ ] #8 A follow-up task for the desktop Logs screen is filed with a mockup for the operator to approve (DEC-0579).
- [ ] #9 `docs/operations/` has a short page on finding out why a run failed.
