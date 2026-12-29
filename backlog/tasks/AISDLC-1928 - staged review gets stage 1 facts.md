---
id: AISDLC-1928
title: 'fix(review): the live staged review runs with structural facts and the developer results'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - review
  - rfc-0052
dependencies: []
priority: high
assumes: [RFC-0052]
references:
  - spec/rfcs/RFC-0052-staged-review-pipeline.md
  - pipeline-cli/src/cli/staged-review.ts
  - pipeline-cli/src/review-staged/pipeline.ts
  - pipeline-cli/src/review-risk-map/tree-sitter-provider.ts
  - pipeline-cli/src/review-risk-map/build.ts
  - pipeline-cli/src/review-risk-map/stage0.ts
  - pipeline-cli/src/cli/staged-review.test.ts
---

## Description

**Problem.** Stage 1 does not run in production. `TreeSitterStructuralProvider` is built and exported but `cli/staged-review.ts` passes no `structural` provider, so `prepareStagedReview` uses the provider with no facts. A live risk map (`_staged-review/AISDLC-1796/risk-map.json`) shows `structural: unavailable` on every hunk. The same call passes no developer verification results to Stage 0. The provider also returns empty `coverageLines` and `schemaConsumers`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC section 1 gives stages 0 and 1 to code, and the comparison window measures the pipeline as designed. 2. Deleted: nothing new to build for symbols and callers. 3. Simplified: construct the provider in the CLI at the reviewed commit. 4. Accelerated: the provider's existing limits. 5. Automated last: a provider failure stays `unavailable` and keeps the hunk high risk.

- Pass the tree-sitter provider from the `prepare` command.
- Pass the developer's build, test, lint and format results when the run has them.
- Fill coverage lines from the patch-coverage report when one exists, and schema consumers for changed schema files.

## Acceptance Criteria

- [ ] #1 `prepare` on a fixture repository with a changed TypeScript function records its symbol and caller in the risk map (test through the CLI).
- [ ] #2 A grammar or git failure records `unavailable` and the run continues (test).
- [ ] #3 Developer results appear in the Stage 0 record when supplied and are absent otherwise (test).
- [ ] #4 A changed line reported by patch coverage and a consumer of a changed schema appear on the hunk (tests).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0052 Signed Off, section 1 stages 0 and 1.
- **Effect on AISDLC-679.** Cases compared so far ran without Stage 1; the operator decides whether they count.
