---
id: AISDLC-1730
title: 'fix(pipeline-cli): a pinned executor is started once'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - ai-sdlc-plugin
  - hierarchy
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/up.ts
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - ai-sdlc-plugin/hooks/hierarchy/register.tsx
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a pinned executor needs one start, and it gets two. 2. Deleted: the second start. 3. Simplified: the launch prompt stays the only start, because it also works when the hook is not loaded. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** The launcher gives an executor its first prompt on the command line, and the `session.start` hook then runs the same command through `startPinnedTask`. GitHub issue #3617 shows both prompts in one pane. The reporter saw stalls on Windows; that the double start causes them is not proven.

**Change.** First show the double start in a test that covers the launcher and the hook together. Then have the hook skip its own start when the launcher already supplied the prompt, and log the skip. The launcher tells the hook through an environment variable set with the others in `buildClaudeCommand`. A session with no launch prompt is still started by the hook.

## Acceptance Criteria

- [ ] #1 A pinned executor launched with a prompt gets one start.
- [ ] #2 A pinned executor launched without a prompt is started by the hook.
- [ ] #3 With the hook missing, the launch prompt still starts the task.
- [ ] #4 Unpinned executors and other roles keep their prompts.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3617, RFC-0059.
