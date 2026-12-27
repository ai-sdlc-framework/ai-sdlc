---
id: AISDLC-1786
title: 'fix(plugin): the Codex reviewers receive the conventions of the project'
status: Done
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

- [x] #1 The prompt of both Codex reviewers contains the conventions and the review policy of the base branch when they exist (test).
- [x] #2 A pull request that edits `CLAUDE.md`, `AGENTS.md` or the review policy is reviewed against the base-branch text (test).
- [x] #3 `AGENTS.md` is used only when there is no `CLAUDE.md`, and a project with none of the files gets the prompt of today (tests).
- [x] #4 A file that exists on the base branch but cannot be read is named in the review summary (test).
- [x] #5 One run on a fixture project shows a Codex reviewer reporting a breach of a rule written only in `CLAUDE.md`; the PR body gives the finding.
- [x] #6 `docs/operations/cross-harness-review.md` states what a Codex reviewer receives, and that imports are not expanded.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found while answering RFC-0037 OQ-2 (DEC-0662): it was the strongest argument against using `CLAUDE.md`. The operator approved filing this task in the planner session on 2026-12-26.
- **Control.** This adds rules to a reviewer and removes none, so it is not a weakening.
- **Related.** AISDLC-1785 (the page that tells projects where conventions go).

## Final Summary

## Summary

Both Codex reviewer bridges now add the base branch's CLAUDE.md (or AGENTS.md) and review policy to the `codex exec` prompt through one script, codex-conventions-block.mjs. Step 7 names the base ref in the review prompt, and the runbook states what a Codex reviewer receives. Draft PR opened.

## Changes

- ai-sdlc-plugin/agents/code-reviewer-codex.md
- ai-sdlc-plugin/agents/test-reviewer-codex.md
- ai-sdlc-plugin/scripts/codex-conventions-block.mjs
- ai-sdlc-plugin/scripts/codex-conventions-block.test.mjs
- docs/operations/cross-harness-review.md
- pipeline-cli/src/steps/07-build-review-prompts.ts
- pipeline-cli/src/steps/07-build-review-prompts.test.ts
- backlog/tasks/AISDLC-1786 - codex reviewers receive the project conventions.md

## Design decisions

AC5: a fixture run with codex-cli 0.177.3 reported a major finding for a missing `fx_` function prefix, a rule written only in CLAUDE.md. It exercised the agent's prompt template, the script and `codex exec`, not the Claude bridge agent itself.

Beyond the task text, both bridges now pass `-c project_doc_max_bytes=0` so Codex does not also load an AGENTS.md from the checkout. No test proves that flag's effect; the tests only check that it is present. A CLAUDE.md symlink is followed inside the base tree.

The backlog task file is committed with status In Progress (the change already in the worktree); it was not moved to completed/.

The cross-harness runbook also has stale text outside this task, for example on attestation signing and on unavailable Codex returning a critical finding; it was left unchanged.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29115 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
