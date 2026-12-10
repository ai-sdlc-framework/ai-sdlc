---
id: AISDLC-1548
title: "merge-if-eligible lands release envelope PRs and dependabot PRs with a lockfile follow-up commit"
status: Done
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

- [x] #1 An envelope PR shaped like #3396 (branch `ai-sdlc/mcp-envelope-0.51.0`, one file `.ai-sdlc/attestations/mcp-server-0.51.0.dsse.json`, head author with no GitHub login, allow-listed PR author) is eligible (test).
- [x] #2 The envelope rule refuses: a second file in the diff, a version mismatch between branch and file, a non-allow-listed PR author, a fork, and a non-`main` base (one test each).
- [x] #3 The reconciler classifies `ai-sdlc/mcp-envelope-*` as `envelope` and arms it on green+CLEAN with no planner routing (test).
- [x] #4 A deps PR shaped like #3366 (dependabot commit, then an allow-listed commit touching only `go.mod`/`go.sum`) is eligible (test).
- [x] #5 The deps rule refuses a follow-up commit by a non-allow-listed author, and one touching any non-listed file such as `package.json` or a `.go` file, naming the commit and file (tests).
- [x] #6 A task-lane PR with an unlinked head commit author is still refused (regression test).
- [x] #7 `docs/operations/merge-without-queue.md` (or the lane reference it links) describes both rules and cites DEC-0475.

## Context

DEC-0475 (operator ruling, option a). `cli-context query "merge eligibility dependabot lane release envelope signing PR"` returned no entries on 2026-12-09. Related: AISDLC-439 (envelope signing), AISDLC-1091 (deps lane), AISDLC-1387 (standing trust refusals). Once this lands, #3396 and #3366 become eligible as they are.

## Final Summary

## Summary

Added the `envelope` merge lane and the deps follow-up commit rule (DEC-0475). The reconciler now classifies `ai-sdlc/mcp-envelope-*` as `envelope` and arms it on green and CLEAN. The deps lane accepts an allow-listed lockfile-only commit on top of a dependabot commit. Build, test, lint and format:check all exited 0, and the pre-push patch-coverage gate showed 144/144 changed lines covered.

## Changes

- pipeline-cli/src/governance/merge-if-eligible.ts
- pipeline-cli/src/governance/merge-if-eligible.test.ts
- pipeline-cli/src/hierarchy/reconcile.ts
- pipeline-cli/src/hierarchy/reconcile.test.ts
- pipeline-cli/src/cli/merge-if-eligible.ts
- ai-sdlc-plugin/hooks/lib/role-tool-policy.js
- docs/operations/merge-without-queue.md
- docs/operations/release-flow.md
- backlog/tasks/AISDLC-1548 - merge-if-eligible lands release envelope PRs and dependabot lockfile follow-ups.md

## Design decisions

The deps follow-up check only runs when the caller passes the PR number to `evaluatePrTrust`. `runMergeIfEligible` now passes it. Without a PR number the old refusal for a non-dependabot head author still applies, so the existing deps test is unchanged. The `release.yml` workflow is untouched. I also added `envelope` to the `NON_RELEASE_KINDS` set in `role-tool-policy.js` and to the `--source-kind` CLI choices. The PR was rebased on origin/main with no conflicts and is a draft.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
