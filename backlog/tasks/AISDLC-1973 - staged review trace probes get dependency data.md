---
id: AISDLC-1973
title: 'fix(pipeline-cli): the staged review connects the dependency lookup its trace probes need'
status: To Do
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

- [ ] #1 A test through `executeStagedReview`, with no hook passed, shows that a trace probe on a TypeScript file runs and receives its callers.
- [ ] #2 A test shows that the baseline has no trace probe for a Markdown, YAML or image hunk.
- [ ] #3 A test shows that a search probe over the limit is narrowed, and is refused when the narrowed scope is still too large.
- [ ] #4 A test shows the refusal and the single record when the parser cannot load.
- [ ] #5 The PR body gives the time the lookup adds to one run on this repository.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- After AISDLC-1972, because more evidence only helps once it reaches the verdict; both edit `pipeline.ts`.
- DEC-0040 (coverage) and AISDLC-679 (comparison window).
