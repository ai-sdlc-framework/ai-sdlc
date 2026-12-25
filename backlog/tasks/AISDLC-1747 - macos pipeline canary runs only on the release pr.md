---
id: AISDLC-1747
title: 'fix(ci): the macOS pipeline canary runs only on the release PR'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - ci
  - dependency-limit
priority: high
dependencies: []
references:
  - .github/workflows/main-health-monitor.yml
  - .github/workflows/ai-sdlc-gate.yml
  - .github/workflows/__tests__/main-health-monitor.test.mjs
  - docs/operations/main-health-monitor.md
  - scripts/pipeline-canary.mjs
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the canary (AISDLC-1023) exists because executors run on macOS, whose filesystem is case-insensitive, and Linux hid the 2026-10-21 Step 10.5 outage. That requirement stands; running it after every push to main does not: GitHub assigned no macOS runner 12 times since 2026-12-24T05:00Z, and each time main was reported red with no code failure. The operator decided (DEC-0655): "We should only need to run the mac os run on release prs". 2. Deleted: the `pipeline-canary` job and its notify step leave `main-health-monitor.yml`, with the daily scheduled canary. 3. Simplified: the same script runs as one job of `ai-sdlc-gate.yml`, with the condition `pipeline-cli-macos` already uses (DEC-0472). 4. Accelerated: a push to main no longer waits for a macOS runner. 5. Automated: the job is part of the `ai-sdlc/pr-ready` rollup, so a red canary blocks the release without anyone watching.

**Change.**

1. Remove the job `Pipeline Canary (macOS)` from `.github/workflows/main-health-monitor.yml`, and every reference to it in that file (rollup, summary, comments).
2. Add a job to `.github/workflows/ai-sdlc-gate.yml` that runs `node scripts/pipeline-canary.mjs` on `macos-latest`, only when the event is a pull request whose head branch is `release-please--branches--main` in the same repository and the PR is not a draft: the condition of `pipeline-cli-macos`. Give it a timeout.
3. Put the job in the `pr-ready` rollup's `needs`, so a red canary blocks the release, and in its `allowed-skips`, so its skip does not fail every other PR.
4. The notify step (`pipeline-canary-red` and `pipeline-canary-green` to the dispatch webhook) moves with the job and keeps its "no webhook configured; skipping notify" exit. The repository has no webhook secret today, so the step does nothing; do not add a secret. It sends the PR's head sha, not the merge sha.
5. Update `.github/workflows/__tests__/main-health-monitor.test.mjs` (and the gate workflow's test, if one covers its jobs) and `docs/operations/main-health-monitor.md`: where the canary runs, that a runner shortage now blocks only a release and is cleared by a re-run, and that a break showing only on macOS is found at the release PR.
6. `pipeline-cli/src/hierarchy/canary.ts` and the webhook receiver are not changed.

**Not in this task.** Any spacing, retry or softening of the job; a self-hosted runner; configuring the webhook.

## Acceptance Criteria

- [ ] #1 `main-health-monitor.yml` has no job on a macOS runner; a push to main starts no macOS job.
- [ ] #2 The gate workflow runs the canary only on the same-repo release-please PR; a workflow test proves the condition and that the job is in both `needs` and `allowed-skips` of `pr-ready`.
- [ ] #3 On a regular PR the job is skipped and `ai-sdlc/pr-ready` still passes; on the release PR a failing canary fails `ai-sdlc/pr-ready`.
- [ ] #4 The notify step is kept, exits cleanly without the secrets, and sends the head sha.
- [ ] #5 `docs/operations/main-health-monitor.md` describes the new place and the trade-off, and names DEC-0655.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0655, answered `release-pr-only` by the operator on 2026-12-25; it supersedes DEC-0654. Earlier rulings on the same limit: DEC-0472 (pipeline-cli tests on macOS), DEC-0518 (desktop app build).
- **Evidence.** `.ai-sdlc/decisions/evidence/DEC-0655.json`: counts of runs, the missing webhook secrets (run 51724711529 logged `no webhook configured; skipping notify`), and the rollup rule.
- **Knowledge store.** `cli-context query "macOS runner canary release PR main health"` returned no entries on 2026-12-25.
