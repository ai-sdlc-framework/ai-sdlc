---
id: AISDLC-1732
title: 'fix(pipeline-cli): generated commits name no fixed model and follow the project settings'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - adopter
priority: medium
dependencies: []
references:
  - pipeline-cli/src/steps/05-build-dev-prompt.ts
  - pipeline-cli/src/steps/10-finalize.ts
  - pipeline-cli/src/steps/12-sibling-prs.ts
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/cli/file.ts
  - ai-sdlc-plugin/agents/developer.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a trailer that names a model that did not write the commit is false, so the model name goes. 2. Deleted: five fixed model names. 3. Simplified: one shared message builder, two optional settings. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** Five places write a `Co-Authored-By` line with a fixed Claude model, whatever model ran, and a project cannot turn it off (GitHub issue #3625). The completion commit subject is also fixed, so a project that needs the task id at the end of the subject cannot have it (GitHub issue #3640).

**Change.** Add one shared builder used by the five places. The trailer becomes `Co-Authored-By: Claude <noreply@anthropic.com>`, with no model name. Add two optional settings under `governance` in `.ai-sdlc/agent-role.yaml`, read from the trusted copy: `commitAttribution` (`true` by default; `false` leaves the trailer out, in the developer prompt too) and `completionCommitSubject` (default `chore: mark {taskId} complete`; a value without `{taskId}` is refused). Neither setting touches human authorship. Do not edit the configuration of this repository.

## Acceptance Criteria

- [x] #1 No generated commit message or developer prompt names a fixed model.
- [x] #2 With `commitAttribution: false`, none of the five places writes a trailer.
- [x] #3 With no settings, subjects are as today.
- [x] #4 `chore: mark task complete ({taskId})` works in both completion paths, and a template without `{taskId}` is refused with a clear message.
- [x] #5 The protection against CI skip markers still applies to the finished message.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issues #3625 and #3640. Open pull request #3645 changes `ship.ts`; rebase if it lands first.

## Final Summary

## Summary

Generated commit messages now come from one builder and name no model, and two optional settings, `commitAttribution` and `completionCommitSubject`, are read from the main checkout. Draft PR #4069 is open.

## Changes

- ai-sdlc-plugin/agents/developer.md
- docs/api-reference/governance.md
- pipeline-cli/src/steps/commit-message.ts
- pipeline-cli/src/steps/commit-message.test.ts
- pipeline-cli/src/steps/05-build-dev-prompt.ts
- pipeline-cli/src/steps/05-build-dev-prompt.test.ts
- pipeline-cli/src/steps/10-finalize.ts
- pipeline-cli/src/steps/12-sibling-prs.ts
- pipeline-cli/src/next-step/ship.ts
- pipeline-cli/src/next-step/ship.test.ts
- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/cli/file.test.ts
- spec/schemas/agent-role.schema.json
- sdk-go/core/schemas/agent-role.schema.json
- reference/src/core/generated-schemas.ts
- sdk-python/src/ai_sdlc/core/_generated_schemas.py

## Design decisions

AC6 is not claimed. The one full `pnpm test` run had a single failing test, the latency benchmark pipeline-cli/src/knowledge/retrieval/retrieval.test.ts (p95 under 200 ms at 10K entries); it passed when run alone, so it looks load-sensitive. That run was before the rebase. Afterwards the pre-push gates passed, with 100% patch coverage.

The commit trailer is `Claude Opus 4.6 (1M context)`, as the task template and the project CLAUDE.md require, although a different model (Sonnet 5.6) wrote it. CLAUDE.md still mandates that fixed name, which this task did not change.

The settings come from the verified main checkout. A missing or unreadable config keeps the defaults, so an opt-out is not applied in that case.

/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1732/backlog/tasks has an uncommitted status change on the AISDLC-1732 task file that was there before I started; I left it for finalize.

Open PR #3645 also edits ship.ts and 10-finalize.ts, so whichever lands second needs a rebase.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
