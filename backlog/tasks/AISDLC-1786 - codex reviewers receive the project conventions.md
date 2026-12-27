---
id: AISDLC-1786
title: 'fix(plugin): the Codex reviewers receive the conventions of the project'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - plugin
  - review
  - bug
priority: medium
dependencies: []
assumes:
  - RFC-0037
references:
  - ai-sdlc-plugin/agents/code-reviewer-codex.md
  - ai-sdlc-plugin/agents/test-reviewer-codex.md
  - ai-sdlc-plugin/agents/agents.test.mjs
  - docs/operations/cross-harness-review.md
  - pipeline-cli/src/steps/07-build-review-prompts.ts
---

## Description

**Problem.** `code-reviewer-codex` and `test-reviewer-codex` write their own prompt file for `codex exec`. That prompt holds fixed guidelines and the diff. It does not hold the project's `CLAUDE.md` or its `.ai-sdlc/review-policy.md`, so a Codex reviewer can approve a change that breaks a written convention. The Claude reviewers get both: the harness loads `CLAUDE.md`, and Step 7 adds the policy.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a review must not depend on which harness ran it. 2. Deleted: nothing. 3. Simplified: the two bridges use the same block, defined once. 4. Accelerated: nothing. 5. Automated: nothing new.

- **Conventions block.** Both prompt templates gain one block with the root `CLAUDE.md`, or `AGENTS.md` when there is no `CLAUDE.md`, and `.ai-sdlc/review-policy.md` when it exists.
- **Read from the base branch.** The text comes from the base ref of the review (for example `git show <base>:CLAUDE.md`), never from the checkout of the pull request, so a change cannot rewrite the rules it is reviewed against.
- **Order.** The block sits outside `<REVIEW_INPUT>`, which stays data only. The JSON envelope, the severity rules and the read-only sandbox are unchanged, and the block cannot override them.
- **Absent files.** A project with none of these files gets today's prompt. A file that exists but cannot be read is named in the review summary instead of being skipped silently.
- **Imports.** `@path` lines are not expanded; the operations page says so.

## Acceptance Criteria

- [ ] #1 The prompt of both Codex reviewers contains the conventions and the review policy of the base branch when they exist (test).
- [ ] #2 A pull request that edits `CLAUDE.md`, `AGENTS.md` or the review policy is reviewed against the base-branch text (test).
- [ ] #3 `AGENTS.md` is used only when there is no `CLAUDE.md`, and a project with none of the files gets the prompt of today (tests).
- [ ] #4 A file that exists on the base branch but cannot be read is named in the review summary (test).
- [ ] #5 One run on a fixture project shows a Codex reviewer reporting a breach of a rule written only in `CLAUDE.md`; the PR body gives the finding.
- [ ] #6 `docs/operations/cross-harness-review.md` states what a Codex reviewer receives, and that imports are not expanded.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found while answering RFC-0037 OQ-2 (DEC-0662): it was the strongest argument against using `CLAUDE.md`. The operator approved filing this task in the planner session on 2026-12-26.
- **Control.** This adds rules to a reviewer and removes none, so it is not a weakening.
- **Related.** AISDLC-1785 (the page that tells projects where conventions go).
