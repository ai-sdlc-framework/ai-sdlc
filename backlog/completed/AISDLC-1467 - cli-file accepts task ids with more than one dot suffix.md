---
id: AISDLC-1467
title: "cli-file accepts task ids with more than one dot suffix (ENT-31.1.1)"
status: Done
priority: medium
labels:
  - pipeline-cli
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
---

## Description

Reported by the ai-sdlc-enterprise planner (2026-11-28, pipeline-cli 0.47.0). `cli-file task` refused `ENT-31.1.1` with "cannot derive a task id", so the task was filed by hand (enterprise PR #122), outside cli-file.

Cause, confirmed on main: `taskIdOf()` in `pipeline-cli/src/cli/file.ts` (~131-137) matches the filename with `/^([a-z]+-\d+(?:\.\d+)?)\s/i` and front matter with `/^id:\s*['"]?([A-Za-z]+-\d+(?:\.\d+)?)['"]?\s*$/m`. Both allow at most one `.N` suffix. Backlog.md subtask ids nest, for example `ENT-31.1.1`.

**Five-step review (requirements first).**
1. Question: the requirement is "cli-file files any valid Backlog.md task id". Nested subtask ids are valid.
2. Delete: nothing.
3. Simplify: change `(?:\.\d+)?` to `(?:\.\d+)*` in both regexes. Check whether any other id parser in `pipeline-cli/src` (task-id validation, branch naming, drift checks) has the same single-suffix limit, and fix it in the same PR if so.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [x] #1 `taskIdOf` returns `ENT-31.1.1` for a filename `ENT-31.1.1 - title.md` and for front matter `id: ENT-31.1.1` (quoted and unquoted); vitest cases cover both, plus one- and two-part ids still parsing as before.
- [x] #2 Any other single-suffix task-id regex found in `pipeline-cli/src` is fixed the same way, or the PR body lists what was checked and why it was left alone.
- [x] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

I widened every task-id regex in pipeline-cli/src from one `.N` suffix to any number (`(?:\.\d+)?` changed to `(?:\.\d+)*`), so `cli-file` and the other id parsers now accept nested Backlog.md subtask ids such as ENT-31.1.1. New vitest cases cover the filename form and the unquoted and quoted front-matter forms of `taskIdOf`. One- and two-part ids still parse as before.

## Changes

- backlog/tasks/AISDLC-1467 - cli-file accepts task ids with more than one dot suffix.md
- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/cli/file.test.ts
- pipeline-cli/src/cli/dor-check.ts
- pipeline-cli/src/cli/rework-pr.ts
- pipeline-cli/src/dor/dispatch-readiness.ts
- pipeline-cli/src/dor/dispatch-readiness.test.ts
- pipeline-cli/src/dor/task-prefix.ts
- pipeline-cli/src/dor/task-prefix.test.ts
- pipeline-cli/src/knowledge/eval/quarantine.ts
- pipeline-cli/src/orchestrator/task-from-file.ts

## Design decisions

Fixed the same single-suffix limit in these other task-id parsers: dor-check extractTaskIdFromFile (filename and front matter), the rework-pr branch-name id, canonicaliseTaskId, taskIdSource, TASK_FILENAME_RE in task-from-file, and the quarantine id redaction. Left alone: tui/config-browser/highlight.ts NUMBER_RE and estimation/stage-a.ts target%. Both parse decimal numbers, not task ids. The PR body lists all of this. The backlog task file diff is only the orchestrator's status claim (To Do to In Progress). The pre-push patch-coverage gate passed at 11 of 12 changed lines (91.67%). The PR is a draft, and its body was re-saved once to remove stray backslashes before the backticks.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
