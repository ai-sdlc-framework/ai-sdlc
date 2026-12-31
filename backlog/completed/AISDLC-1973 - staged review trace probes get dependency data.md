---
id: AISDLC-1973
title: 'fix(pipeline-cli): the staged review connects the dependency lookup its trace probes need'
status: Done
assignee: []
created_date: '2026-12-30'
labels:
  - pipeline-cli
  - review
  - rfc-0052
priority: high
dependencies:
  - AISDLC-1972
assumes: [RFC-0052]
references:
  - pipeline-cli/src/review-staged/pipeline.ts
  - pipeline-cli/src/review-staged/pipeline.test.ts
  - pipeline-cli/src/review-plan/executor.ts
  - pipeline-cli/src/review-plan/baseline.ts
  - pipeline-cli/src/review-risk-map/tree-sitter-provider.ts
  - docs/operations/staged-review.md
dispatchable: true
---

## Description

**Problem.** Every `trace` probe of the staged review ("who calls the changed code?") is refused. In the saved runs 2,686 probes were refused with `dependency-query-unavailable`; it is the largest refusal reason by a factor of ten. The review therefore never looks at callers.

**Cause.** `executePlan` refuses a trace probe when `hooks.dependencyQuery` is absent. `createTreeSitterDependencyQuery` in `tree-sitter-provider.ts` builds that hook, but only its own test imports it. `executeStagedReview` never passes one.

A second, smaller reason: 264 `search` probes were refused with `scope-too-large`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a review should see the callers of changed code; the normal reviewers can. 2. Deleted: trace probes for files that have no callers to look up (documents, backlog files, images, configuration). 3. Simplified: use the hook that exists. 4 and 5: nothing further.

- `executeStagedReview` passes `createTreeSitterDependencyQuery()` as the default `dependencyQuery`; a hook given by the caller still wins.
- The baseline adds a trace probe only for a hunk in a language the provider can parse.
- A `search` probe over the scope limit is narrowed to the folders of its changed files. It is refused only when that is still too large.
- When the parser cannot load, the probe is refused as today and the dispatch record says so once.

## Acceptance Criteria

- [x] #1 A test through `executeStagedReview`, with no hook passed, shows that a trace probe on a TypeScript file runs and receives its callers.
- [x] #2 A test shows that the baseline has no trace probe for a Markdown, YAML or image hunk.
- [x] #3 A test shows that a search probe over the limit is narrowed, and is refused when the narrowed scope is still too large.
- [x] #4 A test shows the refusal and the single record when the parser cannot load.
- [x] #5 The PR body gives the time the lookup adds to one run on this repository.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- After AISDLC-1972, because more evidence only helps once it reaches the verdict; both edit `pipeline.ts`.
- DEC-0040 (coverage) and AISDLC-679 (comparison window).

## Final Summary

## Summary

The staged review now passes the tree-sitter dependency lookup by default, so trace probes run and receive callers. The baseline asks for trace probes only on parseable files, over-limit searches are narrowed to the changed files' folders, and a parser that cannot load is recorded once in dispatch.json. Draft PR opened.

## Changes

- docs/operations/staged-review.md
- pipeline-cli/src/cli/staged-review.ts
- pipeline-cli/src/review-plan/baseline.ts
- pipeline-cli/src/review-plan/executor.ts
- pipeline-cli/src/review-plan/executor.test.ts
- pipeline-cli/src/review-plan/review-plan.test.ts
- pipeline-cli/src/review-risk-map/tree-sitter-provider.ts
- pipeline-cli/src/review-risk-map/tree-sitter-provider.test.ts
- pipeline-cli/src/review-staged/pipeline.ts
- pipeline-cli/src/review-staged/pipeline.test.ts
- pipeline-cli/src/review-staged/run-store.ts

## Design decisions

Time added (AC5): about 79 s on this repository with this change's own diff (31 trace probes, 10 distinct queries, 4 at a time). It was about 142 s before identical queries were answered once. The figure is in the PR body.

Beyond the task text: (a) the lookup now matches qualified symbol names such as Job.run, without which a changed method got no callers; (b) BASELINE_CHECKLIST_VERSION is bumped to 2; (c) identical queries are answered once per run.

Limits seen and not changed: on large files the lookup hits its caps (200 files parsed, 10 s per query, 100 searched names), so caller lists can be incomplete. The structural facts in prepare were unavailable for most hunks of this diff, so their trace probes carried no symbols. The parser-cannot-load record is written only when none of the needed grammars loads; a partial failure shows as 'unavailable (no-grammar)' in the probe data.

Verification: the last cli-verify run was affected-only, after rebasing on origin/main. An earlier run passed all 15626 pipeline-cli tests, before the query-once commit. backlog-drift check exits 1 with only info and warning lines, no error lines seen. The task file under backlog/tasks/ has an uncommitted status change (In Progress) that was there when I started; I left it out of the commits.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (2525 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
