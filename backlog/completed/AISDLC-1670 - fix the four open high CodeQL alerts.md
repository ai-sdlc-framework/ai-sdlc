---
id: AISDLC-1670
title: 'fix(pipeline-cli): fix the four open high CodeQL alerts (264, 282, 284, 285)'
status: Done
assignee: []
created_date: '2026-12-20'
labels:
  - security
  - fix
priority: medium
dependencies: []
references:
  - pipeline-cli/src/labels/task-file.ts
  - pipeline-cli/src/backlog/index.ts
  - pipeline-cli/src/hierarchy/disk-report.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: four high CodeQL alerts are open on main. The planner dismissed the other 37 open alerts on 2026-12-20 with the reasons that AISDLC-1620 (PR #3627) and AISDLC-1621 (PR #3647) recorded. These four were never triaged, and the OpenSSF Best Practices badge (DEC-0509) needs every static-analysis finding fixed or justified. 2. Deleted: no change to the CodeQL configuration or query suites, and no blanket suppression. 3. Simplified: fix in code with a linear pattern or a non-regex parse; dismiss only with a one-sentence code-reading reason. 4. Accelerated: none. 5. Automated: none.

| Alert | Rule | Location on main@0d2392558 |
|---|---|---|
| 264 | js/polynomial-redos | `pipeline-cli/src/labels/task-file.ts:54` (`/^\s+-\s+(.*)$/` then a quote-trim replace). AISDLC-1620 fixed the inline-list form; this is the block-list form. |
| 282 | js/bad-tag-filter | `pipeline-cli/src/backlog/index.ts:94` (`/^\s*<!--.*-->\s*$/` line filter in `parseTaskSections`) |
| 284, 285 | js/polynomial-redos | `pipeline-cli/src/hierarchy/disk-report.ts:189-190` (`parsePluginProcesses`: `CACHE_PROCESS` and the `--board-dir` lazy match over `ps` output) |

**Guidance:** for ReDoS, use a bounded or linear pattern, or a non-regex parse. For the comment filter, match how HTML comments really end (`-->` and `--!>`) or state in the dismissal why the input is the repo's own task file.

Markers: security-alert:codeql:264 security-alert:codeql:282 security-alert:codeql:284 security-alert:codeql:285

## Context

- Knowledge store: `cli-context query "codeql alerts redos"` returned no entries on 2026-12-20.
- Evidence 2026-12-20: `gh api repos/ai-sdlc-framework/ai-sdlc/code-scanning/alerts?state=open&tool_name=CodeQL` lists only 264, 282, 284 and 285.
- Related: DEC-0509 (OpenSSF Best Practices registration, project 18409), AISDLC-1620, AISDLC-1621.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each of the four alerts is fixed in code with a regression test whose hostile input (for ReDoS, a 100k-character string) finishes under 100 ms, or is listed in a PR-body table "Dismiss after landing" with number, reason (`false positive` or `used in tests`) and a one-sentence code-reading justification.
- [x] #2 Behaviour on normal input is unchanged: existing tests for task-file labels, task sections and `parsePluginProcesses` pass unmodified.
- [x] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

Fixed all four high CodeQL alerts (264, 282, 284, 285) by replacing the flagged regexes with linear string parsing, with regression tests; opened as draft PR 3798.

## Changes

- pipeline-cli/src/labels/task-file.ts
- pipeline-cli/src/labels/labels.test.ts
- pipeline-cli/src/backlog/index.ts
- pipeline-cli/src/backlog/index.test.ts
- pipeline-cli/src/hierarchy/disk-report.ts
- pipeline-cli/src/hierarchy/disk-report.test.ts
- backlog/tasks/AISDLC-1670 - fix the four open high CodeQL alerts.md

## Design decisions

All four alerts are fixed in code, so there is nothing to dismiss after landing. Whether CodeQL closes them was not checked locally. Behaviour changes on unusual input: a whole-line comment ending in `--!>` is now dropped, and only the last plugin cache directory within a single ps token is tried. A first `pnpm test` run with AI_SDLC_VERIFY_FULL=1 set failed one test in scripts/pre-push-patch-coverage.test.mjs because its subprocess inherited the variable; the run without it passed. The commit includes the task file's status change to In Progress, which was already in the worktree; the task file has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
