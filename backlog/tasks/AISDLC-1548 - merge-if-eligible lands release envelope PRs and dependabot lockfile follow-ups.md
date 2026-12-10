---
id: AISDLC-1548
title: "merge-if-eligible lands release envelope PRs and dependabot PRs with a lockfile follow-up commit"
status: In Progress
priority: high
labels:
  - fix
  - governance
  - pipeline-cli
dependencies: []
references:
  - pipeline-cli/src/governance/merge-if-eligible.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - .github/workflows/release.yml
---

## Description

Implements DEC-0475 (option a, operator ruling 2026-12-09). Two PR shapes need an operator hand merge today, and neither needs one:

- **Release envelope PRs** (#3176, #3218, #3259, #3279, now #3396). `release.yml` signs the mcp-server tarball and opens `ai-sdlc/mcp-envelope-<version>` with exactly one file, `.ai-sdlc/attestations/mcp-server-<version>.dsse.json`, committed as `release-bot@ai-sdlc.io` (`release.yml:276`). That email has no GitHub login, so `evaluatePrTrust` refuses: "the head commit author is not linked to a GitHub account" (`merge-if-eligible.ts:902`). The reconciler files these as lane `task` and routes them to the planner.
- **Dependabot PRs with a follow-up tidy commit** (#3366). The deps lane requires the head commit author to be dependabot (`merge-if-eligible.ts:904`). #3366 has a dependabot commit and then an allow-listed `deefactorial` commit touching only `sdk-go/operator/go.mod` and `go.sum`, so it is refused.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the commit-author check exists so that only trusted identities' code lands without review. For one machine-signed file on an in-repo branch opened by an allow-listed author, and for a lockfile-only commit by an allow-listed author on top of dependabot's, the check adds nothing that write access, the diff shape and green CI do not already give. 2. Delete: drop the commit-author check for these two shapes only; do not change `release.yml` (its identity no longer matters for the envelope shape). 3. Simplify: one new `PrKind`/`SourceKind` (`envelope`) plus a widened deps rule; no new configuration key. 4. Accelerate: the reconciler arms these PRs on its next tick, no planner routing. 5. Automate: tests pin each refusal that must stay.

- **Envelope rule.** New source kind `envelope` (reconciler `PrKind` and `SourceKind`). Eligible only when all hold: not a fork; base `main`; head ref matches `ai-sdlc/mcp-envelope-<semver>`; PR author on `spec.governance.mergeAuthors`; the diff is exactly one added or modified file, `.ai-sdlc/attestations/mcp-server-<same semver>.dsse.json`. No head-commit-author check and no backlog task file check for this kind. Required checks green and `mergeStateStatus == CLEAN` as for every lane. The reconciler classifies such a branch as `envelope` (before the generic `ai-sdlc/` task classification) and arms it like the docs lane.
- **Deps follow-up rule.** On the deps lane, keep the dependabot PR author and `dependabot/` head checks. A head commit not authored by dependabot is accepted when every commit after the last dependabot commit is authored by an allow-listed login, and every file those commits touch is a dependency manifest or lockfile: `go.mod`, `go.sum`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock` (basename match, any directory). `package.json` is not in the list (scripts can run code). Refuse otherwise, naming the first offending commit and file.
- **Unchanged.** Every other refusal stays as it is, including an unlinked head author on the task lane.

## Acceptance Criteria

- [ ] #1 An envelope PR shaped like #3396 (branch `ai-sdlc/mcp-envelope-0.51.0`, one file `.ai-sdlc/attestations/mcp-server-0.51.0.dsse.json`, head author with no GitHub login, allow-listed PR author) is eligible (test).
- [ ] #2 The envelope rule refuses: a second file in the diff, a version mismatch between branch and file, a non-allow-listed PR author, a fork, and a non-`main` base (one test each).
- [ ] #3 The reconciler classifies `ai-sdlc/mcp-envelope-*` as `envelope` and arms it on green+CLEAN with no planner routing (test).
- [ ] #4 A deps PR shaped like #3366 (dependabot commit, then an allow-listed commit touching only `go.mod`/`go.sum`) is eligible (test).
- [ ] #5 The deps rule refuses a follow-up commit by a non-allow-listed author, and one touching any non-listed file such as `package.json` or a `.go` file, naming the commit and file (tests).
- [ ] #6 A task-lane PR with an unlinked head commit author is still refused (regression test).
- [ ] #7 `docs/operations/merge-without-queue.md` (or the lane reference it links) describes both rules and cites DEC-0475.

## Context

DEC-0475 (operator ruling, option a). `cli-context query "merge eligibility dependabot lane release envelope signing PR"` returned no entries on 2026-12-09. Related: AISDLC-439 (envelope signing), AISDLC-1091 (deps lane), AISDLC-1387 (standing trust refusals). Once this lands, #3396 and #3366 become eligible as they are.
