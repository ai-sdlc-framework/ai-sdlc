---
id: AISDLC-1795
title: 'fix(pipeline-cli): decisions show does not put a counter-argument under another option'
status: Done
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - decisions
  - bug
priority: low
dependencies: []
references:
  - pipeline-cli/src/decisions/decision-support-surface.ts
  - pipeline-cli/src/decisions/decision-support-surface.test.ts
---

## Description

**Problem.** `cli-decisions show` can print a counter-argument beside a recommendation for a different option. `buildDecisionSupportView` in `decisions/decision-support-surface.ts` takes the recommendation from Stage C and the counter-argument from the record. The recorded counter-argument is against `spec.recommendedOptionId`. When Stage C recommends another option, the reader takes the text as the case against that one.

AISDLC-1767 set the rule: a counter-argument is not shown against a recommendation for another option.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the rule of AISDLC-1767 stands. 2. Deleted: nothing. 3. Simplified: one comparison of two option ids. 4. Accelerated: nothing. 5. Automated: nothing.

When the Stage C recommendation names another option than `spec.recommendedOptionId`, the recorded counter-argument is printed with a label that names its option. The Stage C counter-arguments, if any, are printed as the ones for the Stage C recommendation. When the options agree, or Stage C has no recommendation, the output is unchanged.

## Acceptance Criteria

- [x] #1 With differing options the recorded text carries the id of its own option (test).
- [x] #2 With matching options or no Stage C recommendation the output is as today (test).
- [x] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** A review of AISDLC-1767 noted it; its verdict names the line. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1767.
- **Control.** Display only.

## Final Summary

## Summary

`cli-decisions show` now labels a recorded counter-argument with its own option, `(against &lt;id&gt;)`, when Stage C recommends a different option, and prints it after any Stage C counter-arguments. Output is unchanged when the options match or there is no Stage C recommendation.

## Changes

- pipeline-cli/src/decisions/decision-support-surface.ts
- pipeline-cli/src/decisions/decision-support-surface.test.ts
- backlog/tasks/AISDLC-1795 - decisions show does not put a counter-argument under another option.md

## Design decisions

The pull request is a draft. The full build, test, lint and format:check run passed before the commit and rebase; after the rebase only the build was re-run, and the pre-push hook passed with 100% patch coverage (10/10 lines). `backlog-drift check` showed no errors. The commit includes the task file's status change to In Progress, which was already in the worktree. The task file has not been moved to backlog/completed/; that is left to finalize.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (2157 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
