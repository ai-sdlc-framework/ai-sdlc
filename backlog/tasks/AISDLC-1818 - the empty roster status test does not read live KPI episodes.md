---
id: AISDLC-1818
title: 'fix(pipeline-cli): the empty roster status test does not read live KPI episodes'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - pipeline-cli
priority: critical
dependencies: []
references:
  - pipeline-cli/src/cli/hierarchy.test.ts
---

## Description

**Problem.** The test `status prints an empty roster as text and json` in `pipeline-cli/src/cli/hierarchy.test.ts` fails while a KPI episode is open in the decision catalog of this repository. DEC-0702 (time-to-land) opened on 2026-12-27 at 18:59Z and its event is on `main`. The test then fails on `main` itself, and any push whose gate runs this file is refused. AISDLC-1779 was approved in two review rounds and was blocked by this at its final push (PR 4246). The episode reads a rolling week, so it can stay open for days.

**Cause.** The test calls `runHierarchyCli(['status'], overrides())`. `overrides()` sets no `cwd`, so `hierarchyStatus` uses the working directory of the test run. `kpiStatusLines(resolveProjectRoot(deps.cwd), ...)` then reads the real catalog, also from a linked worktree, and adds a `KPI time-to-land: breached` line that the exact list in the test does not contain.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the exact list of lines is worth keeping; reading the real repository is not. 2. Deleted: the dependency of the test on live repository state. 3. Simplified: the test uses a temporary directory, as other tests in the file already do. 4. Accelerated: pushes no longer wait for a KPI episode to close. 5. Automated: nothing.

- Give the test a `cwd` under its temporary directory, so no decision catalog of the real repository is read.
- Check the other tests in the same file that compare the full output of `status`, and give them the same isolation when they read the real catalog.
- Do not change `status`, `kpiStatusLines` or the KPI line itself. Do not loosen the exact list and do not filter KPI lines out of the output.

## Acceptance Criteria

- [ ] #1 The test passes while the decision catalog of the repository has an open KPI episode (DEC-0702 is one on 2026-12-27).
- [ ] #2 A test with an open KPI episode in a temporary project root still shows the `KPI` line in the `status` output; an existing test that covers this is enough, and the PR names it.
- [ ] #3 The diff changes no file outside tests, the task file and generated records.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Escalated by the executor of AISDLC-1779 as DEC-0703 (option `fix-first`). The planner reproduced the failure on the main checkout on 2026-12-27.
- **Related.** AISDLC-1533 added the KPI lines; AISDLC-1442 isolated the judgment line of the same test in the same way.
- **Knowledge store.** `cli-context query` returned no entries for test isolation on 2026-12-27.
- **Control.** The exact comparison stays, so this weakens no check.
