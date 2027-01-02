---
id: AISDLC-2004
title: 'fix(pipeline-cli): local verify tests the dependent packages in a task worktree'
status: Done
assignee: []
created_date: '2027-01-02'
labels:
  - pipeline-cli
  - verify
  - time-to-land
priority: high
dependencies: []
references:
  - pipeline-cli/src/steps/verify-commands.ts
  - pipeline-cli/src/steps/verify-commands.test.ts
  - docs/operations/quality-gate.md
dispatchable: true
---

## Description

**Problem.** Local verify must test the changed packages and their dependents (DEC-0423, DEC-0372). In a task worktree it tests no dependents. `pnpmAffected` in `verify-commands.ts` asks `pnpm ls -r --filter "...[<ref>]"`, and that returns an empty list, with exit 0, in a worktree under `.worktrees/`.

**Cause.** `getChangedPackages` in pnpm 10.34.9 first searches upwards for a `.git` that is a directory. In a worktree `.git` is a file, so pnpm finds the `.git` directory of the main checkout and resolves the changed paths against the wrong root. No package matches. The changed packages still run, because the code finds them by path itself; only the dependents are lost, without a message.

Measured on 2027-01-02 with the same commit (`2e17260f8`) and base (`0aa488103`):

| Checkout | Affected packages |
|---|---|
| `.worktrees/aisdlc-1907` | none |
| plain clone | root, pipeline-cli, mcp-server, control-service, dashboard, dogfood, orchestrator, conformance runner, mcp-advisor |
| worktree of that clone, outside its folder | the same list as the clone |

**Effect.** Two PRs passed local verify and failed in CI on a `control-service` test after a `pipeline-cli` change: #4637 (`board-evidence.test.ts`) and #4658 (`runs.test.ts`). Each cost a repair round and made the PR late (DEC-0811, DEC-0814).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: dependents must run locally; DEC-0423 decided it, and two late PRs show the cost of not doing it. 2. Deleted: the question to pnpm about what changed in git; the code already has the changed files. 3. Simplified: pnpm answers only which packages depend on a folder. 4. Accelerated: a break in a dependent shows before the push. 5. Automated last: no new automation.

- Work out the changed packages from the changed files the code already lists, then ask pnpm for them and their dependents by folder: `--filter "...{./<dir>}"`, one filter per package. Checked in `.worktrees/aisdlc-1907`: `...{./pipeline-cli}` returns pipeline-cli and its seven dependents.
- Use it in the first round and in later rounds.
- A changed package that is missing from the answer of pnpm means the scope is unknown: take the existing path for a failed git or pnpm call, never an empty scope.
- Correct the filter text in the two affected-only entries of `docs/operations/quality-gate.md`.

**Measure.** The local run becomes longer, since up to seven more suites run for a `pipeline-cli` change. Give the verify time before and after for one such change in the PR text. Do not narrow the scope, raise the number of verify slots or add a setting because of it; the planner decides on the measured time.

**Not in this task.** The same filter in `.github/workflows/ci.yml`: CI uses a plain clone, where it works.

## Acceptance Criteria

- [x] #1 With a real git repository, a real pnpm workspace and a worktree inside that repository, a change in package A puts A and its dependent B in the scope (test that does not stub pnpm or git; it fails on the code before this change).
- [x] #2 The same holds for a later round after a clean pass (test).
- [x] #3 A changed package that pnpm does not return takes the path of a failed scope and never gives an empty scope (test).
- [x] #4 A change of only Markdown files selects the same tests as before (test).
- [x] #5 The PR text states the verify time before and after for a `pipeline-cli` change.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers this. The fix restores what DEC-0423 and DEC-0372 decided.
- **Decisions.** DEC-0423 (first round), DEC-0372 (later rounds), DEC-0713 (no automatic full run here), DEC-0811 and DEC-0814 (the two late PRs).
- **Related.** AISDLC-1188, AISDLC-1377, AISDLC-1817 and AISDLC-1830 (completed) built the scope; their tests stub pnpm, so they could not show this.

## Final Summary

## Summary

Local verify now tests the dependents of a changed package in a task worktree. pnpm gets the changed package directories instead of a git ref, and a changed package missing from its answer counts as a failed selection. Draft PR #4664 is open.

## Changes

- pipeline-cli/src/steps/verify-commands.ts
- pipeline-cli/src/steps/verify-commands.test.ts
- pipeline-cli/src/steps/full-runs-manual.test.ts
- docs/operations/quality-gate.md

## Design decisions

cli-verify passed on the committed branch, using its affected-only scope rather than a bare `pnpm test`. The full pipeline-cli suite ran once during development; its one failure was a test that assumed pnpm does not report untracked files, which I updated and re-ran. Against the old source, 5 of the 6 new tests fail; the Markdown-only one passes on both, as AC4 intends.

Verify time for a pipeline-cli change: about 3m10s before and 5m34s after. The 'before' figure is derived by subtracting the dependents step (2m26s, measured separately) from the 'after' run, on a loaded machine. The PR body says this.

Beyond the ACs: a package.json directory not listed in pnpm-workspace.yaml (for example ucvg-demo) is counted under its nearest workspace member, so it cannot cause a permanent retry under fullRuns: manual.

The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-2004/backlog/tasks/ has an uncommitted status change (To Do to In Progress) that was there before my commit. I left it for finalize. The push hook also logged 'AISDLC-2004 not found in backlog/tasks/ (nothing to move)' although the file is there, so check that finalize moves it to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (2013 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
