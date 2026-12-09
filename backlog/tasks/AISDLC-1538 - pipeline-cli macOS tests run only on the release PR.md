---
id: AISDLC-1538
title: "pipeline-cli tests (macOS) run only on the release-please PR, so a macOS runner shortage blocks the release, never a regular PR (DEC-0472)"
status: In Progress
priority: high
labels:
  - ci
  - quality-gate
dependencies: []
references:
  - .github/workflows/ai-sdlc-gate.yml
  - .github/workflows/__tests__/ai-sdlc-gate.test.mjs
  - .ai-sdlc/gates.yaml
  - docs/operations/quality-gate.md
---

## Description

GitHub failed to acquire a macOS arm64 hosted runner for the `pipeline-cli tests (macOS)` job three times in a week (DEC-0464 PR #3234, DEC-0466 PR #3286, DEC-0471 PR #3371). Each time `ai-sdlc/pr-ready` went red and a regular PR blocked until the job was re-run. The operator ruled (DEC-0472, option `release-only`) that the job gates only the release PR: a release blocked by a shortage is re-run until it passes; regular PRs never wait on it.

Today `pipeline-cli-macos` (`.github/workflows/ai-sdlc-gate.yml:387-401`, `runs-on: macos-latest`) runs on every non-draft code PR touching `pipeline-cli/**` (`if:` at line 390). It is in `pr-ready.needs` (line 1461) and in `allowed-skips` (line 1521), so a skip passes the rollup and a cancel fails it. Branch protection requires only `ai-sdlc/pr-ready` and `Backlog Drift`; `cli-merge-if-eligible --source-kind release` checks the same contexts, so it sees the macOS job only through `pr-ready`.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1021 added the macOS job to catch platform-specific pipeline-cli breakage before merge; DEC-0472 keeps that check before every release, not before every PR. 2. Deleted: the macOS run on regular PRs. 3. Simplified: one `if:` change; the job stays in `pr-ready.needs` and `allowed-skips`, so no branch-protection, rollup or merge-code change is needed. 4. Accelerated: regular PRs no longer wait for a macOS runner. 5. Automated: the gate workflow test pins the new condition.

- The `pipeline-cli-macos` job runs only when the PR head ref is `release-please--branches--main` and the head repo is this repo (the same guard `release-content` uses, lines 705-747), without the `pipeline_cli` path filter, so every release PR runs it. Every other PR skips it.
- It stays in `pr-ready.needs` and `allowed-skips`: skipped on regular PRs (rollup passes), run on the release PR (a failure or cancel keeps the release blocked until re-run).
- Add `timeout-minutes` to the job so a stuck queue cannot hold a release run for the 360-minute default; pick a value that fits today's test duration with margin and state it in the PR.
- Out of scope: the post-merge `Pipeline Canary (macOS)` in `main-health-monitor.yml` and branch protection.

## Context

No knowledge entries matched (`cli-context query "macOS runner release gate pr-ready"`). Authority: DEC-0472 (operator, 2026-12-07, filing PR #3374), superseding the "no required-check change" part of DEC-0464 and DEC-0466 for this job. Origin of the job: AISDLC-1021. Gate registry entry: `.ai-sdlc/gates.yaml:44-49` (`gate-job:pipeline-cli-macos`, DEC-0056).

## Acceptance Criteria
- [ ] #1 `pipeline-cli-macos` runs on a same-repo PR from `release-please--branches--main` regardless of changed paths, and is skipped on every other PR (workflow test in `.github/workflows/__tests__/ai-sdlc-gate.test.mjs`).
- [ ] #2 The job is still in `pr-ready.needs` and `allowed-skips`, and still runs on `macos-latest` (test).
- [ ] #3 The job has a `timeout-minutes` value (test asserts it is set).
- [ ] #4 `.ai-sdlc/gates.yaml` entry `gate-job:pipeline-cli-macos` says the job runs only on the release PR and cites DEC-0472.
- [ ] #5 `docs/operations/quality-gate.md` macOS row says it gates the release PR only, is skipped on other PRs, and that a runner shortage on a release PR is handled by re-running the job (DEC-0472).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
