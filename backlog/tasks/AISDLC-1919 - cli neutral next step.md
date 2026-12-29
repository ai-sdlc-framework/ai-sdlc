---
id: AISDLC-1919
title: 'feat(pipeline-cli): next-step instructions fit any CLI and a run keeps the CLI it started with'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - next-step
  - codex
  - rfc-0074
priority: medium
dependencies: []
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - pipeline-cli/src/next-step/types.ts
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/next-step/staged-round.ts
  - pipeline-cli/src/next-step/init.ts
  - pipeline-cli/src/cli/next-step.ts
  - pipeline-cli/src/workflow/execute-host.ts
  - ai-sdlc-plugin/commands/execute.md
---

## Description

**Problem.** `next-step` tells the model to start agents with the Agent tool of Claude Code, so another CLI cannot follow it. The run state also does not say which CLI develops the task, so a resume could change it halfway.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one sequence must serve both CLIs. 2. Deleted: tool names in the instructions. 3. Simplified: an instruction names a role, a prompt and an output shape; each CLI has one driver for the rest. 4. Accelerated: the Claude Code driver changes only in wording. 5. Automated last: a resume in the other CLI is refused by code.

- **Instructions.** `spawn-developer` and `spawn-reviewers` carry the role, the prompt file and the output shape. The mapping to `ai-sdlc:<agent>` and the Agent tool moves to `execute.md`. Both the machine and the workflow engine emit the same shape.
- **Compatibility.** The installed command and the runtime can differ in version. Keep the present fields for the Claude Code driver, so that an older `execute.md` still works.
- **Choice.** A launch option picks the CLI that develops the task, with one default per project and `claude` when neither is set. The project setting gets a new name, because `harness` in `.ai-sdlc/model-routing.yaml` already means the reviewers. Read it from the base ref.
- **State.** The run state records the CLI of the developer. A state file without the field counts as Claude Code.
- **Resume.** Until the pull request is open, a call for the same run from the other CLI is refused, and the message names the CLI to use.
- Until the Codex driver lands, choosing Codex stops with a clear message.

**Not in this task.** Any Codex process, and a choice of CLI per role (OQ-1 rejected it).

## Acceptance Criteria

- [ ] #1 A test shows that the role, the prompt file and the output shape are enough to run each instruction, without a tool name in those fields.
- [ ] #2 A test runs the instruction fields that the present `execute.md` reads and finds them unchanged.
- [ ] #3 Tests cover the order launch option, project default, `claude`, and that an edit in the working tree does not change the default.
- [ ] #4 The state file records the CLI; an old state file resumes as Claude Code (test).
- [ ] #5 A resume from the other CLI is refused before anything is written (test), for the machine and for the workflow engine.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-1 (DEC-0748, option b) and "Steps" in the Proposal.
- **Open detail.** The decision asks for a new setting name and gives none. The PR body states the name and the file.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
