---
id: AISDLC-1919
title: 'feat(pipeline-cli): next-step instructions fit any CLI and a run keeps the CLI it started with'
status: Done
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

- [x] #1 A test shows that the role, the prompt file and the output shape are enough to run each instruction, without a tool name in those fields.
- [x] #2 A test runs the instruction fields that the present `execute.md` reads and finds them unchanged.
- [x] #3 Tests cover the order launch option, project default, `claude`, and that an edit in the working tree does not change the default.
- [x] #4 The state file records the CLI; an old state file resumes as Claude Code (test).
- [x] #5 A resume from the other CLI is refused before anything is written (test), for the machine and for the workflow engine.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-1 (DEC-0748, option b) and "Steps" in the Proposal.
- **Open detail.** The decision asks for a new setting name and gives none. The PR body states the name and the file.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.

## Final Summary

## Summary

`next-step` spawn instructions now carry a role, a prompt file and an output shape that name no tool. The state file records the developer CLI, and a resume from the other CLI is refused until the pull request is open. Draft PR #4531 is open.

## Changes

- pipeline-cli/src/next-step/developer-cli.ts
- pipeline-cli/src/next-step/developer-cli.test.ts
- pipeline-cli/src/next-step/next-step.ts
- pipeline-cli/src/next-step/next-step.test.ts
- pipeline-cli/src/next-step/types.ts
- pipeline-cli/src/workflow/execute-host.ts
- pipeline-cli/src/cli/next-step.ts
- pipeline-cli/src/cli/next-step.test.ts
- pipeline-cli/README.md
- ai-sdlc-plugin/commands/execute.md

## Design decisions

The new setting is `execute.developerCli` in `.ai-sdlc/execute.yaml`, read from origin/<target branch>; this PR does not create the file. The launch option is `next-step --cli claude|codex`; `/ai-sdlc execute` takes no such argument itself. A call without `--cli` counts as Claude Code, and the `reply` command does not carry `--cli`, so the Codex driver task must pass `--cli codex` on every call. In `cli-verify`, build, tests, gate tests and lint passed; format:check failed on pipeline-cli/src/cli/next-step.ts. I ran Prettier on it, then format:check and lint passed; I did not repeat the full test run. The pre-push patch coverage gate passed (77/77 changed lines). The backlog task file has an uncommitted status change to In Progress in the worktree, made before this round; I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1031 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
