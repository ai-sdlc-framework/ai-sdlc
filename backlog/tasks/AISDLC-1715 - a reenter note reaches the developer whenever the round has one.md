---
id: AISDLC-1715
title: 'A reenter note reaches the developer prompt in every round type, not only with --developer-round'
status: To Do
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

- [ ] AC-1: `reenter` with `--note` or `--note-file` and with `--executor-round`, or with no round flag, runs a developer whose first prompt contains the note text. A test covers both forms, from the request to the prompt file, and fails on the current code.
- [ ] AC-2: when a resumed task runs a developer for any other reason, its first prompt contains the resume feedback.
- [ ] AC-3: a re-entry without a sender's note keeps its current path: an unchanged head with a verdict record still runs no developer.
- [ ] AC-4: `--push-only` with a note runs no developer; the reply says that the note reaches only the executor.
- [ ] AC-5: the reply to `reenter` names the path the round takes, and `docs/operations/cli-hierarchy.md` states what a note does for each flag.
