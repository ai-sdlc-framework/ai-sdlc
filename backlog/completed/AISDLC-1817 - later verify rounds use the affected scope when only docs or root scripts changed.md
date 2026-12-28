---
id: AISDLC-1817
title: 'fix(pipeline-cli): later verify rounds use the affected scope when only docs or root scripts changed'
status: Done
assignee: []
created_date: '2026-12-27'
labels:
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/steps/verify-commands.ts
  - pipeline-cli/src/steps/verify-commands.test.ts
---

## Description

**Problem.** The second verify round of a task that changes documentation runs the full test suite and holds the exclusive verify marker of the machine. On 2026-12-27 the second round of AISDLC-1778 (four Markdown pages and one root script test) held the marker from about 18:55Z and again from 19:16Z. The patch coverage step in the pushes of AISDLC-1779 and AISDLC-1795 waited 17 and 14 minutes and then exited 1, while CPU was about 36 percent idle.

**Cause.** `runVerifyCommands` uses `firstRoundScope` in the first round and `affectedPackages` in later rounds. `firstRoundScope` accepts a root file that matches `GATE_OR_DOC` (`docs/`, `backlog/`, `spec/`, `scripts/`, any `.md`). `affectedPackages` has no such rule: one changed file without an owning package returns `undefined`, which means run everything. It also returns `undefined` when the record of the earlier round is not a clean pass. A run without a scope takes the exclusive marker.

**Second cause.** The review step writes `.ai-sdlc/reviews/<task-id>.jsonl` into the worktree. In a later round that file is part of the change. `firstRoundScope` treats every path under `.ai-sdlc/` as `FORCE_FULL`, so the first round rule alone would still give a full run. AISDLC-1778 had this file untracked in its worktree.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0423 says local verify runs affected tests only and CI runs all, so a later round has no reason to run more than a first round. 2. Deleted: the direct step from "cannot narrow" to "run everything" in later rounds. 3. Simplified: one rule for root files, the one `firstRoundScope` has. 4. Accelerated: other tasks no longer wait on the exclusive marker for a documentation change. 5. Automated: nothing.

- When `affectedPackages` cannot narrow in a later round, use `firstRoundScope` for that round. It compares with the merge base, so it covers every change of the branch.
- Run everything when `firstRoundScope` also returns `undefined`, and when the record of the earlier round is missing or cannot be read (DEC-0423).
- Leave the review ledger of the task itself, `.ai-sdlc/reviews/<task-id>.jsonl`, out of the changed files in both functions. It is output of the run and not configuration. Every other path under `.ai-sdlc/` still forces a full run.
- Do not change the other `FORCE_FULL` paths, `GATE_OR_DOC`, `AI_SDLC_VERIFY_FULL=1`, the exclusive marker or CI.

## Acceptance Criteria

- [x] #1 A later round that changes only a file under `docs/` since the last clean pass has scope `affected` and does not take the exclusive marker (test).
- [x] #2 The same holds for a root file under `scripts/`, and the gates related to the diff still run (test).
- [x] #3 A later round whose record is readable but not a clean pass uses the scope of a first round; a missing or unreadable record still runs everything (test).
- [x] #4 A later round that changes a `FORCE_FULL` path, or an unowned path outside `GATE_OR_DOC`, still runs everything (test).
- [x] #5 `AI_SDLC_VERIFY_FULL=1` still runs everything in a later round (test).
- [x] #6 A later round that changes only package files is narrowed as before (test).
- [x] #7 The task's own review ledger, untracked or modified, does not force a full run; another file under `.ai-sdlc/`, or the ledger of another task, does (test).
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner on 2026-12-27 while four green draft PRs waited on one verify run.
- **Decisions.** DEC-0423 (every local round is affected only; an unreadable record forces a full run), DEC-0372 (later rounds narrow since the last clean pass).
- **Related.** AISDLC-1188 added `affectedPackages`, AISDLC-1377 added `firstRoundScope`, AISDLC-1378 added the exclusive marker.
- **Knowledge store.** `cli-context query` returned no entries for verify scope on 2026-12-27.
- **Control.** CI still runs every test, and a path that forces a full run still does. It weakens no check.

## Final Summary

## Summary

> Note: this summary was written before the pipeline pushed this branch; any statement in it about a refused push or a missing PR is out of date.

Fixed the failing ledger path gate: verify-commands.ts now names the task's review ledger with reviewsLedgerRelativePath from reviews-ledger.ts instead of building the path itself. Committed on top of the earlier work; not pushed, as this round requires.

## Changes

- pipeline-cli/src/steps/verify-commands.ts
- pipeline-cli/src/steps/verify-commands.test.ts
- docs/operations/quality-gate.md

## Design decisions

prUrl is null because no pull request exists for this branch: `gh pr view` reports 'no pull requests found', and the feedback names none, although the round prompt says one already exists. I did not rebase, push or open one, as instructed, so the orchestrator needs to push and open it. The run of build, test, lint, format:check, test:gates, rfc:check, dark-code:check, parity:check, git-env-hygiene:check, lint:publishable and knowledge:check exited 0 with the fix in place. The backlog task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1817/backlog/tasks has an uncommitted status change (To Do to In Progress) that was there before this round; I left it unstaged.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29390 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
