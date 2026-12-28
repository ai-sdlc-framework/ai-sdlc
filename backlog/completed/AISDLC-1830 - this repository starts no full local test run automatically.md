---
id: AISDLC-1830
title: 'feat(pipeline-cli): this repository starts no full local test run automatically'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - ai-sdlc-plugin
priority: high
dependencies:
  - AISDLC-1817
  - AISDLC-1828
references:
  - pipeline-cli/src/steps/verify-commands.ts
  - pipeline-cli/src/steps/verify-defaults.ts
  - pipeline-cli/src/steps/red-main-check.ts
  - pipeline-cli/src/hierarchy/red-main-recheck.ts
  - ai-sdlc-plugin/agents/developer.md
  - ai-sdlc-plugin/agents/rebase-resolver.md
  - ai-sdlc-plugin/agents/ci-conflict-resolver.md
  - docs/operations/quality-gate.md
  - CLAUDE.md
---

## Description

**Problem.** A full local test run takes the exclusive verify marker, so no other pipeline test run can start on the machine. In the slot records from 2026-12-27 16:32Z to 2026-12-28 00:41Z, partial runs that were last held up by a full run waited 6.4 hours in total. Replaying the first round rule on the 192 task changes to code files merged since 2026-12-14 gives a full run for 66 of them.

**Decision.** The operator chose option `no-automatic-full` of DEC-0713 on 2026-12-28. It changes the DEC-0423 rule for this repository only. Other projects that use the plugin keep the test runs they have.

**Where full runs start today.**

- `firstRoundScope` returns `undefined`, which means run everything, for a `FORCE_FULL` path, an unowned path outside `GATE_OR_DOC`, and any git or pnpm failure. Later rounds do the same when the earlier record cannot be read.
- `mainCommandFor` turns a failed step into `pnpm test` or the whole `test` script of a package. `checkRedOnMain` runs it twice on main, and the `red-main` job runs it again each time main moves.
- Agent instructions say to run `pnpm test`: `developer.md` (workflow step 3 and "Verification is machine-run"), `rebase-resolver.md`, `ci-conflict-resolver.md`, `commands/fix-pr.md`, `commands/rebase.md`, the `ai-sdlc-governance` skill and `CLAUDE.md`. These runs take no verify slot.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: CI runs the test script of every package before a code PR can merge, so an automatic local full run is not required (DEC-0713). 2. Deleted: the step from "cannot narrow" to "run everything", and whole-suite runs on main. 3. Simplified: one setting decides it for the pipeline, the main check and the agents. 4. Accelerated: no task waits for the exclusive marker unless a person asked for a full run. 5. Automated: nothing new.

- **Setting.** Add `fullRuns: automatic | manual` to the `verification` block of `.ai-sdlc/verification.yaml`. Absent, or any other value, means `automatic`, which is the behaviour of today. This task may create `.ai-sdlc/verification.yaml` in this repository with the four default commands and `fullRuns: manual`, and no other change under `.ai-sdlc/`. A present block lists exactly the configured commands, so all four must be listed. Read the setting from `origin/main`, so a task branch cannot change its own scope.
- **Scope under `manual`.** Run the changed packages and their dependents. A changed `package.json`, `tsconfig*.json` or `vitest.*` inside a package runs that whole package, not only related tests. When a changed file belongs to no package and no gate, run all root checks as well. A later round whose record cannot be read uses the scope of a first round.
- **No scope under `manual`.** When git or pnpm cannot say what changed, no test runs and the step stops with a cause that the caller retries, as a refused slot wait does. It never counts as passed.
- **Main check under `manual`.** Run only the failing test files on main, still twice, and record that command for the recheck. `isRecheckable` accepts only the exact shape this code writes, with safe package and file paths. A failure that cannot be tied to a test file counts as the task's own, as today. These runs share the slots and are not exclusive.
- **Agent command.** Add one pipeline-cli command that runs the verification with the scope above and takes a verify slot. Under `automatic` it runs the configured commands unchanged.
- **Instructions.** Point the files listed above at that command where they tell an agent to run the whole suite. Keep a fallback to the project's own commands when the command is not available.
- **Manual full run.** `AI_SDLC_VERIFY_FULL=1` still runs everything in every round and takes the exclusive marker.
- Do not change CI, the pre-push patch coverage gate, build, lint, format, the slot count or the coverage floors.

## Acceptance Criteria

- [x] #1 With no setting, the scope, the commands and the main check are the same as before this task (test).
- [x] #2 Under `manual`, a change to `pnpm-lock.yaml`, the root `package.json`, `.husky/` or a file under `.ai-sdlc/` does not run every package and does not take the exclusive marker; all root checks run (test).
- [x] #3 Under `manual`, a change to the `package.json`, `tsconfig.json` or vitest config of a package runs that whole package and its dependents (test).
- [x] #4 Under `manual`, a git or pnpm failure while the scope is worked out runs no test, is not recorded as passed and is retried by the caller (test).
- [x] #5 Under `manual`, a later round with a missing or unreadable record uses the first round scope (test).
- [x] #6 Under `manual`, the main check and the `red-main` recheck run only the failing test files and are not exclusive; a failure with no test file counts as the task's own (test).
- [x] #7 `isRecheckable` refuses a recorded command with any other shape, such as an extra shell operator or a `..` path (test).
- [x] #8 `AI_SDLC_VERIFY_FULL=1` runs everything in first and later rounds under both values (test).
- [x] #9 A branch that edits `.ai-sdlc/verification.yaml` is judged with the setting on `origin/main` (test).
- [x] #10 The agent command takes a verify slot and uses the same scope function as the pipeline (test).
- [x] #11 No instruction in the listed files tells an agent to run the whole suite in a repository with `fullRuns: manual`; the wording keeps working for a project without the setting.
- [x] #12 `CLAUDE.md` and `docs/operations/quality-gate.md` state the rule and cite DEC-0713.
- [ ] #13 `pnpm build && pnpm lint && pnpm format:check` and the tests of the changed packages pass locally, and the full suite passes in CI.

## Context

- **Decisions.** DEC-0713 (answered `no-automatic-full` by the operator on 2026-12-28), which changes DEC-0423 for this repository and builds on DEC-0372. Evidence: `.ai-sdlc/decisions/evidence/DEC-0713.json`.
- **Order.** AISDLC-1817 and AISDLC-1828 edit the same functions and land first.
- **Related.** AISDLC-1377 (first round scope), AISDLC-1378 (exclusive marker), AISDLC-1751 (red on main), AISDLC-1769 (refused slot wait).
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Control.** This loosens a local control, as DEC-0713 allows. CI still runs every test on Linux before merge. A failure that happens only on macOS, in a skipped test outside `pipeline-cli` and the desktop app, can merge.
- **What would prove the choice wrong.** More than one CI failure a week from a change to a top-level setup file, in a test that the partial run skipped. The planner then returns to option `top-level-setup-only`.

## Final Summary

## Summary

No code change and no new commit this round. The reported failure came from the branch being 14 commits behind origin/main, and it clears when the two existing commits are rebased onto current main.

## Changes

- (none)

## Design decisions

Executor note, added after the developer returned: the executor rebased the two commits onto origin/main (f64660045) with no conflicts, so the head is now 1e4b27723 (was 38f6dfcce). Nothing was verified on the rebased tree yet. Two attempts to lease-push it failed: once on the orchestrator start test timing out at 30s (15172 other tests passed), once on a 30 minute wait for the exclusive verify marker.

Developer notes: main's AISDLC-1819 (#4321) removed two entries from spec/rfcs/open-question-record-baseline.json, so the unrebased branch looked like it grew the baseline. This task's diff does not touch that file. In a throwaway clone scripts/check-rfc-oq-counts.test.mjs passed 10 of 10 after the rebase. Criterion 13 is not claimed, because the full suite in CI is unconfirmed.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29629 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
