---
id: AISDLC-1732
title: 'fix(pipeline-cli): generated commits name no fixed model and follow the project settings'
status: To Do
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

- [ ] #1 No generated commit message or developer prompt names a fixed model.
- [ ] #2 With `commitAttribution: false`, none of the five places writes a trailer.
- [ ] #3 With no settings, subjects are as today.
- [ ] #4 `chore: mark task complete ({taskId})` works in both completion paths, and a template without `{taskId}` is refused with a clear message.
- [ ] #5 The protection against CI skip markers still applies to the finished message.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issues #3625 and #3640. Open pull request #3645 changes `ship.ts`; rebase if it lands first.
