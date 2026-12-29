---
id: AISDLC-1863
title: 'feat(pipeline-cli): a project can declare an added reviewer and check the file'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - review
  - rfc-0038
priority: medium
dependencies: []
assumes:
  - RFC-0038
references:
  - spec/rfcs/RFC-0038-adopter-defined-reviewer-extension-point.md
  - pipeline-cli/src/steps/reviewer-set.ts
  - pipeline-cli/src/workflow/graph.ts
  - pipeline-cli/src/attestation/reviews-ledger.ts
  - pipeline-cli/src/cli/reviews.ts
---

## Description

**Problem.** RFC-0038 lets a project add its own reviewer. No code or schema reads `.ai-sdlc/reviewers.yaml` or `adopterReviewers`, so nobody can declare one.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a project enforces a rule the built-in reviewers do not know, with its own reviewer. 2. Deleted: shared reviewer packs (DEC-0668), the plugin path (DEC-0669), skip flags (DEC-0671), a `maxReviewers` setting (DEC-0665), and `classifierKey` and `fanOutWeight`, for which no rule says which changes they match. 3. Simplified: one file, one loader that returns all entries or all errors. 4. Accelerated: one command finds a mistake before the merge. 5. Automated: nothing.

- **Schema** (`spec/schemas/reviewers.schema.json`, new). `adopterReviewers` is a list of entries with `id`, `agentDefinition` (a repository-relative path), `description` and optional `gating` (default true, DEC-0667). Unknown fields are refused, including `classifierKey` and `fanOutWeight`, with a message that they are not built.
- **Ids.** Lowercase letters, digits and hyphens, unique, and not starting with the name of a built-in or staged reviewer, because `normalizeReviewerRole` matches by prefix.
- **Loader** (`pipeline-cli/src/steps/reviewer-registry.ts`, new). It reads the file and each agent definition from a given git ref with `git show`, as `reviewer-set.ts` does. An absent file gives no entries. Any other fault (git error, parse error, schema error, missing or empty definition, path outside the repository) gives an error that lists every fault. It never falls back to an empty list.
- **Count.** At most `REVIEW_FANOUT_CAP - 3` entries, advisory ones included (DEC-0665). With the cap at 4 this is one entry. The message names the cap and the number.
- **Command.** `cli-reviews check-config` validates the checkout, or a ref with `--ref`, prints each fault and exits non-zero. Until the follow-up task lands it also says that runs do not use the file yet.

**Not in this task.** Running the reviewer and the merge check (AISDLC-1864).

## Acceptance Criteria

- [ ] #1 An absent file gives no entries and `check-config` exits 0 (test).
- [ ] #2 A valid file with one entry loads from a git ref, with the text of its definition; a change only in the working tree does not alter the result (test).
- [ ] #3 A parse error, an unknown field, a duplicate or reserved id, a missing definition and a path outside the repository each give an error and a non-zero exit (tests).
- [ ] #4 Two entries are refused with a message that names the cap of 4; one entry passes; the limit is derived from `REVIEW_FANOUT_CAP` (test).
- [ ] #5 A git error other than a missing file is an error, not an empty list (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decisions.** DEC-0665 (`share-ceiling`, answered by the operator on 2026-12-28), DEC-0666 (check the whole file, from the base branch, stop on error), DEC-0667, DEC-0668.
- **Placement.** DEC-0666 leaves the choice of file to the plan. This task uses `.ai-sdlc/reviewers.yaml` (RFC-0038 section 4.1); the workflow document cannot hold the entries.
- **Provisional.** The answers hold until Alexander Kline (Product owner, RFC author) reviews them.
