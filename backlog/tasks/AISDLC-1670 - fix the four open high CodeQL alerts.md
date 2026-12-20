---
id: AISDLC-1670
title: 'fix(pipeline-cli): fix the four open high CodeQL alerts (264, 282, 284, 285)'
status: In Progress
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
- [ ] #1 Each of the four alerts is fixed in code with a regression test whose hostile input (for ReDoS, a 100k-character string) finishes under 100 ms, or is listed in a PR-body table "Dismiss after landing" with number, reason (`false positive` or `used in tests`) and a one-sentence code-reading justification.
- [ ] #2 Behaviour on normal input is unchanged: existing tests for task-file labels, task sections and `parsePluginProcesses` pass unmodified.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
