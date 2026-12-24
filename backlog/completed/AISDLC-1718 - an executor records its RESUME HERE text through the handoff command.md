---
id: AISDLC-1718
title: 'An executor records its RESUME HERE text through the handoff command, not a file edit the path guard refuses'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - plugin
  - bug
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - ai-sdlc-plugin/hooks/hierarchy/planner.ts
  - pipeline-cli/src/hierarchy/handoff.ts
  - pipeline-cli/src/cli/hierarchy.ts
priority: medium
dispatchable: true
---

## Description

**Gap.** The executor's handoff routine tells it to run `handoff write` and then rewrite the `## RESUME HERE` block in the file. The file is `.ai-sdlc/dispatch/handoff/<name>.md` in the main checkout. While the session's working directory is a task worktree, `enforce-blocked-actions.js` refuses the edit: "outside the agent's active worktree/project root".

**Seen.** An adopter's executor on 0.56.0, 2026-12-24T05:09:51Z, during the context rotation prompt. The refusal text suggests `permittedExternalPaths`, which is the wrong remedy here.

**Effect.** The session loses turns finding another way. If it finds none, rotation has no proof of a new RESUME block and waits out its grace period.

## Context

`cli-context query "fixesPr next-step branch"` was the only knowledge query run for this report and it returned nothing. Prior work: AISDLC-1448 (no clear before the handoff is written), AISDLC-1490 (one generated block), AISDLC-1575 (one handoff file).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: the session must supply the RESUME text, because only it knows what it was doing. It stands. Editing the file by hand is not required.
2. Deleted: the hand edit from the executor's routine.
3. Simplified: one command writes the generated block and the RESUME text.
4. Accelerated: no refused edit during a rotation.
5. Automated: the command replaces the one block, so a second block cannot appear.

The path guard is not changed.

## Acceptance Criteria

- [x] AC-1: `handoff write` takes the RESUME text from a file or standard input and replaces the single `## RESUME HERE` block. Without that input it behaves as before.
- [x] AC-2: the executor's handoff prompt uses this command and asks for no file edit.
- [x] AC-3: a test runs the command with a task worktree as the working directory; the main checkout's handoff file gets the text, and the rotation's handoff proof accepts it.
- [x] AC-4: the planner's routine can use the same command; its RESUME contract is unchanged.
- [x] AC-5: `enforce-blocked-actions.js` still refuses a direct edit of the main checkout from a task worktree.

## Final Summary

## Summary

`handoff write --resume-file <path|->` now replaces the `## RESUME HERE` block, and the executor's handoff prompt uses it on standard input instead of asking for a file edit. A draft PR is open.

## Changes

- pipeline-cli/src/hierarchy/handoff.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/handoff-resume.test.ts
- ai-sdlc-plugin/hooks/hierarchy/executor.ts
- ai-sdlc-plugin/mods/tests/hierarchy.test.ts
- ai-sdlc-plugin/hooks/enforce-blocked-actions.test.mjs
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1718 - an executor records its RESUME HERE text through the handoff command.md

## Design decisions

The planner's handoff prompt is unchanged: the command works for the planner role, and the planner can edit its own file. The `enforce-blocked-actions.js` hook is also unchanged, so its refusal message still suggests `permittedExternalPaths` for a handoff file. The task file's status change to In Progress was already in the worktree and is included in the commit. The task file has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
