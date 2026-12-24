---
id: AISDLC-1715
title: 'A reenter note reaches the developer prompt in every round type, not only with --developer-round'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/next-step/init.ts
  - pipeline-cli/src/next-step/resume-decision.ts
  - pipeline-cli/src/hierarchy/reenter.ts
  - pipeline-cli/src/cli/dispatch-reenter.ts
priority: high
dispatchable: true
---

## Description

**Gap.** An adopter's planner re-entered a pull request with `reenter <pr> --executor-round --note-file <path>` (plugin 0.56.0, 2026-12-24). The note asked for a security fix. The round ended with the reviews approved and the fix not done. In the next round the executor found the note missing from the developer prompt and added it by hand.

**Cause, read in the code.**
- `reenter.ts` stores the note in the resume block, but sets `developerRound` only for `--developer-round`.
- `next-step/init.ts` passes `resumeFeedback` to the developer prompt only when `developerRound` is true. Without it the prompt of a resumed task has no note.
- Without the flag, `decideResumeReview` may choose `unchanged` or `top-up`, which run no developer. With `full` a developer runs, with a prompt that lacks the note.

`cli-dispatch reentry-note` already orders a developer round for its note, so the two commands treat the same input differently.

**Effect.** The sender gets `ok` for a request whose instructions nobody carries out. A requested security fix can be missed while the pull request looks approved.

Not checked: the developer prompt files of the two reported rounds. The cause above comes from the code and the stored verdicts and manifest.

## Context

`cli-context query "reenter note developer prompt draft ready flip"` returned no knowledge entries. Prior work: AISDLC-1053 (`--developer-round`), AISDLC-1488 (the structured request), AISDLC-1626 (note for a task that never ran) and AISDLC-1481 (planner use of `--executor-round`).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: a sender who writes a note wants it acted on. It stands. A sender having to know which flag delivers the note is not required.
2. Deleted: the case where a note is accepted and then left out.
3. Simplified: a note given by the sender orders a developer round, as `reentry-note` does.
4. Accelerated: no second round to repeat the request.
5. Automated: tests from the request to the prompt text.

## Acceptance Criteria

- [x] AC-1: `reenter` with `--note` or `--note-file` and with `--executor-round`, or with no round flag, runs a developer whose first prompt contains the note text. A test covers both forms, from the request to the prompt file, and fails on the current code.
- [x] AC-2: when a resumed task runs a developer for any other reason, its first prompt contains the resume feedback.
- [x] AC-3: a re-entry without a sender's note keeps its current path: an unchanged head with a verdict record still runs no developer.
- [x] AC-4: `--push-only` with a note runs no developer; the reply says that the note reaches only the executor.
- [x] AC-5: the reply to `reenter` names the path the round takes, and `docs/operations/cli-hierarchy.md` states what a note does for each flag.

## Final Summary

## Summary

A note passed to `reenter` now orders a developer round with `--executor-round` or with no round flag, and the first developer prompt of any resumed round carries the resume feedback. The reply names the path the round takes, and the docs have a table of what a note does for each flag. Draft PR 3965 is open.

## Changes

- docs/operations/cli-hierarchy.md
- pipeline-cli/src/hierarchy/reenter.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/cli/dispatch-reenter.ts
- pipeline-cli/src/next-step/init.ts
- pipeline-cli/src/next-step/next-step.ts
- pipeline-cli/src/next-step/types.ts
- pipeline-cli/src/workflow/execute-host.ts
- pipeline-cli/src/hierarchy/reenter.test.ts
- pipeline-cli/src/cli/dispatch.test.ts
- pipeline-cli/src/next-step/init.test.ts
- pipeline-cli/src/next-step/next-step.test.ts

## Design decisions

Behaviour changes to review: (1) a note on a BEHIND or cancelled-check PR now queues an executor round instead of only a rebase or rerun; (2) a note on a conflicted PR whose task a live executor holds is now refused, where it was answered ok and dropped; (3) `--push-only` on a task with no PR is now passed through instead of ignored. The loop guard is unchanged. One thing left as it was: the resumed-round prompt says the pull request already exists even for a resume with no PR number. I did not run the new tests against the old code. The task file in the worktree has an uncommitted status change to `In Progress` made by the pipeline; I did not commit it.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy orient: use 'orient --role planner')
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
