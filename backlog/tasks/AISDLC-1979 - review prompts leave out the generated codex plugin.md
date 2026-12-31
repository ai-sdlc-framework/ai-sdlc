---
id: AISDLC-1979
title: 'chore(repo): review prompts leave out the generated codex plugin'
status: To Do
assignee: []
created_date: '2026-12-30'
labels:
  - review
  - token-cost
priority: critical
dependencies: []
references:
  - ai-sdlc-plugin/scripts/generate-codex-plugin.mjs
  - ai-sdlc-plugin/scripts/generate-codex-plugin.test.mjs
dispatchable: true
---

## Description

**Problem.** `codex-plugin/` is generated from `ai-sdlc-plugin/`, so a change to a plugin prompt or hook appears twice in the diff and reviewers read both copies. The review of AISDLC-1915, which added the folder, cost about 29 USD-equivalent over 3 rounds, 9% of that day's spend (token audit of 2026-12-30).

The review step (`07-build-review-prompts.ts`, not changed here) already leaves out the body of files marked `linguist-generated` and keeps their path and line counts (AISDLC-1510). The repository has no `.gitattributes` file, so nothing is marked.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a reviewer needs the source of a generated file, not the copy, as long as a check proves that the copy matches. 2. Deleted: the second copy in the review prompt. 3. Simplified: one line in `.gitattributes`; no new code in the review step. 4. Accelerated: smaller review prompts. 5. Automated last: the existing `--check` test proves the match.

- Add `.gitattributes` with `codex-plugin/** linguist-generated`.
- Before relying on it, confirm that the required PR checks run `generate-codex-plugin.test.mjs` for a PR that changes only files in `codex-plugin/`. If they do not, make them run it in the same PR: without that check, a hand edit to a copied hook would reach main unread.

## Acceptance Criteria

- [ ] #1 `git check-attr linguist-generated` reports `set` for a file directly in `codex-plugin/`, for one in a subfolder and for `codex-plugin/.mcp.json`, and `unspecified` for a file in `ai-sdlc-plugin/`.
- [ ] #2 A test asserts criterion 1 on the repository's own `.gitattributes`.
- [ ] #3 The PR body names the required check that runs the `--check` test for a PR that changes only `codex-plugin/`, with the file and line that select it.
- [ ] #4 No other path is marked as generated.

## Context

- AISDLC-1510 built the stub. It reads the attribute from the base branch, so a PR cannot hide its own files, and the saving starts with the first PR after this one lands.
- AISDLC-1915 (RFC-0074) added the generator and its `--check` test.
