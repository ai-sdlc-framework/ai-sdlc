---
id: AISDLC-1483
title: "journey-wcag-version test passes in the dependency-PR sandbox without a git checkout"
status: In Progress
priority: high
labels:
  - orchestrator
  - ci
  - bug
dependencies: []
references:
  - orchestrator/src/journey-wcag-version.test.ts
---

## Description

Dependabot PR #3210 (`@inquirer/prompts` 8.8.0 -> 8.8.1, touches only `orchestrator/package.json` and `pnpm-lock.yaml`) fails Integration Tests on one test unrelated to the bump. `orchestrator/src/journey-wcag-version.test.ts` > "old advisory name retired (AISDLC-1401 AC #3)" runs `git grep` with `cwd` at the repo root. The dependency-PR sandbox runs the suite in `/sandbox` with no `.git`. `git grep` exits 128 (`fatal: not a git repository (or any parent up to mount point /sandbox)`), and the catch rethrows every status except 1. Run 46376279062. Every dependency PR whose sandbox runs the orchestrator suite fails the same way, so #3208 likely fails on it too.

**Five-step review (requirements first).**
1. Question: the requirement is "the retired advisory name `wcag-version-superseded` appears nowhere outside RFCs, changelogs and backlog history". It concerns the source tree, not git history, so it does not need git.
2. Delete: drop the `git grep` dependency.
3. Simplify: walk the files under the repo root with `node:fs` (`readdirSync` recursive), skipping `node_modules`, `dist`, `.git`, `.worktrees`, `spec/rfcs`, `backlog` and any `CHANGELOG.md`. Report each file whose text contains the name, which is still built at runtime so the test file does not match itself. Do not skip the test when git is missing: a skip would hide the check in exactly the run that lacks git.
4. Accelerate: none.
5. Automate: the test itself.

## Acceptance Criteria
- [ ] #1 The test no longer spawns `git` and passes from a copy of the repository without `.git` (verify by running it from a `git archive` export or a directory copy without `.git`).
- [ ] #2 The test still fails when a file outside the excluded paths contains `wcag-version-superseded` (prove it with a temporary fixture or a unit test of the walker using a temporary directory).
- [ ] #3 The excluded set matches today's: `spec/rfcs/**`, `**/CHANGELOG.md`, `CHANGELOG.md`, `backlog/**`, plus build and vendor directories that git ignores (`node_modules`, `dist`, `.worktrees`).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
