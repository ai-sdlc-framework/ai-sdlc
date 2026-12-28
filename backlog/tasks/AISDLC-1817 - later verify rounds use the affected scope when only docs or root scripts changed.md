---
id: AISDLC-1817
title: 'fix(pipeline-cli): later verify rounds use the affected scope when only docs or root scripts changed'
status: In Progress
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

- [ ] #1 A later round that changes only a file under `docs/` since the last clean pass has scope `affected` and does not take the exclusive marker (test).
- [ ] #2 The same holds for a root file under `scripts/`, and the gates related to the diff still run (test).
- [ ] #3 A later round whose record is readable but not a clean pass uses the scope of a first round; a missing or unreadable record still runs everything (test).
- [ ] #4 A later round that changes a `FORCE_FULL` path, or an unowned path outside `GATE_OR_DOC`, still runs everything (test).
- [ ] #5 `AI_SDLC_VERIFY_FULL=1` still runs everything in a later round (test).
- [ ] #6 A later round that changes only package files is narrowed as before (test).
- [ ] #7 The task's own review ledger, untracked or modified, does not force a full run; another file under `.ai-sdlc/`, or the ledger of another task, does (test).
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner on 2026-12-27 while four green draft PRs waited on one verify run.
- **Decisions.** DEC-0423 (every local round is affected only; an unreadable record forces a full run), DEC-0372 (later rounds narrow since the last clean pass).
- **Related.** AISDLC-1188 added `affectedPackages`, AISDLC-1377 added `firstRoundScope`, AISDLC-1378 added the exclusive marker.
- **Knowledge store.** `cli-context query` returned no entries for verify scope on 2026-12-27.
- **Control.** CI still runs every test, and a path that forces a full run still does. It weakens no check.
