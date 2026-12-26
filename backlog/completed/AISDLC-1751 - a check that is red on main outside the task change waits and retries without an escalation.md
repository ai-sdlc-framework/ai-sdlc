---
id: AISDLC-1751
title: 'feat(pipeline-cli): a check that is red on main outside the task change waits for main and retries, without an escalation'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - session-hierarchy
  - pipeline-cli
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/playbook.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a task must pass verification before review; that stands. That an executor must open a decision when the failure is not its own does not: DEC-0647 and half of DEC-0648 (2026-12-25) were "format:check fails on 34 files my task does not name, and main fails the same way", and the answer was fixed in advance: wait for main, rebase, go on. 2. Deleted: the escalation and its answer for this case. 3. Simplified: one test decides the case, from data the pipeline already has. 4. Accelerated: the task resumes on the tick after main turns green. 5. Automated: no session decides.

**Change.**

1. **The test.** After a failed verification step, the pipeline asks: does every failing file or failing test lie outside the files the task changed (the diff against its base), and does the same command fail the same way on `origin/main` at its current head (for a format or lint failure: the same files; for tests: the same test names)? Both yes means "red on main".
2. **Red on main.** The executor writes a verdict that says so, with the command, the failing items and main's sha, and parks the task with the reason `waiting for main`; it opens no decision and uses no repair round. Dispatch reports it once to the planner as one line naming the failing items, so someone repairs main.
3. **Resume.** When the same command passes on a later `origin/main`, the tick re-enters the task with a note to rebase and rerun. No planner action.
4. **Not red on main.** Anything else is handled as today, escalation included. A failure that is on main only some of the time (a flaky test) is not "red on main" and is not retried by this rule.
5. The re-entry is done where dispatch re-enters tasks today (`pipeline-cli/src/hierarchy/reconcile.ts`, `pipeline-cli/src/hierarchy/playbook.ts`), and `docs/operations/cli-hierarchy.md` gets a section for the rule.

## Acceptance Criteria

- [x] #1 A test: failing files outside the diff that also fail on main give a parked verdict with reason `waiting for main`, no decision record and no repair round used.
- [x] #2 A test: a failure inside the diff, and a failure outside it that passes on main, are handled as before.
- [x] #3 A test: when main passes again the task is re-entered once, with the rebase note.
- [x] #4 The planner gets one line for each red-main cause, not one for each parked task.
- [x] #5 Replayed on the case of DEC-0647 (base baeab969d, 34 files under `.ai-sdlc/decisions/evidence/`), the rule parks the task and resumes it after PR #4021; the PR body shows the replay.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "isn't this mostly a deterministic workflow process couldn't we automate the majority of it?" and, on the proposal, "Okay, file those tasks".
- **Records.** DEC-0647 and DEC-0648 are the worked examples. The executor step that runs verification and writes the escalation is to be located first (`/ai-sdlc execute` pipeline steps); name it in the PR.
- **Knowledge store.** `cli-context query "decision automation late-pr alarm planner notice evidence draft"` returned no entries on 2026-12-25.

## Final Summary

## Summary

Fixed the six review findings on the red-on-main rule and added the missing tests, committed on top of PR #4114 and not pushed. The main fix: the run on main no longer expands `pnpm test`, so a red test on main is now recognised.

## Changes

- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/dispatch/red-main.ts
- pipeline-cli/src/dispatch/red-main.test.ts
- pipeline-cli/src/hierarchy/dispatch-loop.test.ts
- pipeline-cli/src/hierarchy/reconcile.test.ts
- pipeline-cli/src/hierarchy/red-main-recheck.ts
- pipeline-cli/src/next-step/init.ts
- pipeline-cli/src/next-step/init.test.ts
- pipeline-cli/src/steps/red-main-check.ts
- pipeline-cli/src/steps/red-main-check.test.ts
- pipeline-cli/src/steps/verify-commands.ts

## Design decisions

All six findings are fixed, so nothing needed adding to the PR body. Not rebased or pushed, as instructed for a resumed round. `pnpm dark-code:check` also passes. `.ai-sdlc/reviews/aisdlc-1751.jsonl` was already modified in the worktree before this round; I left it uncommitted and untouched. Unattributable output (finding 5) now covers vitest unhandled or startup errors, a `pnpm -r` package reported `Failed` with no failing item, a node:test failure total above the named tests, an unlocated `error TS` line and eslint's max-warnings message. All of these are handled as an ordinary failure. The detection relies on those output formats; a failure printed in some other form would not be caught.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (28752 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
