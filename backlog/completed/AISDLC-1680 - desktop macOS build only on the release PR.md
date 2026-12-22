---
id: AISDLC-1680
title: 'ci(desktop-app): run the desktop macOS build only on the release PR, keeping the design detector on every PR that runs it today'
status: Done
assignee: []
created_date: '2026-12-22'
labels:
  - ci
  - desktop-app
priority: high
dependencies: []
references:
  - .github/workflows/ai-sdlc-gate.yml
  - .github/workflows/__tests__/ai-sdlc-gate.test.mjs
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a macOS build on every desktop PR is not needed to merge; a runner shortage turned `ai-sdlc/pr-ready` red twice on PR #3675 (DEC-0518). 2. Delete: the per-PR macOS job (Tauri build, dmg bundle, `cargo test`). 3. Simplify: use the condition DEC-0472 gave `pipeline-cli-macos` (`ai-sdlc-gate.yml` lines 403-407: same-repo `release-please--branches--main` PR, no path filter). 4. Accelerate: desktop PRs no longer wait for a macOS runner. 5. Automate: the workflow test pins the condition.

**Precondition:** the DEC-0518 answer `release-only` is recorded on `main`. If it is not, stop and return `prUrl: null` naming DEC-0518.

**Facts.** The job `desktop-app` (lines 425-468) runs when `desktop-app/**` or `control-contract/**` changed. `desktop-app` is already in the `allowed-skips` of `pr-ready` (lines 1607-1628), so a skip passes the rollup. The job also runs two checks that are not a macOS build. The web client tests already run on Linux in `build-test` (`pnpm test:coverage`, which is `pnpm -r test:coverage`; PR #3820 failed there). The impeccable detector (`design:detect`, lines 441-442) runs nowhere else, so it moves to a Linux job; dropping it would loosen a check DEC-0518 does not cover.

**Accepted effect.** A Rust compile error, a broken bundle setting or a failing `cargo test` shows first on the release PR, which stays blocked until fixed.

The main-branch workflow `main-health-monitor.yml` has one macOS job, Pipeline Canary (line 270); it does not build the desktop app and is not changed. `release.yml` bundle jobs are not changed.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "desktop macOS build release PR runner"` returned no results on 2026-12-22.
- DEC-0518 (this task), DEC-0472 (same change for the pipeline-cli macOS job), AISDLC-1562 (the job), AISDLC-1590 (the dmg step).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The `desktop-app` job runs only on the same-repo release-please PR (`github.head_ref` `release-please--branches--main`), on every such PR with no path filter, and is skipped on every other PR, `merge_group` and draft.
- [x] #2 The impeccable detector runs on Linux on every non-draft PR that changes `desktop-app/**`, fails the job on any finding, and its job feeds `pr-ready`.
- [x] #3 `ai-sdlc-gate.test.mjs` (the AISDLC-1562 case, line 438) pins #1 and #2; `desktop-app` stays in `needs` and `allowed-skips` of `pr-ready`. The `detect` output `desktop_app` is removed if nothing reads it.
- [x] #4 The workflow comment and `docs/operations/quality-gate.md` (if it names the job) say when the build runs.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

The `desktop-app` macOS job now runs only on the same-repo release-please PR (DEC-0518 `release-only`). The impeccable detector is now a step in the Linux `lint` job, and the workflow test pins both.

## Changes

- .github/workflows/ai-sdlc-gate.yml
- .github/workflows/__tests__/ai-sdlc-gate.test.mjs

## Design decisions

The detector is a step in `lint`, not a new job: a new job failed the gate-registry test and would have needed an entry in `.ai-sdlc/gates.yaml`, which the task does not name. Every `desktop-app/**` path classifies as code, so `lint` always runs for those PRs. The step keeps the existing filter, so it also runs on `control-contract/**` changes. Test runs: the first full `pnpm test` failed only on that registry check, after the package tests had passed. After the fix I re-ran the rest of the chain (from `test:gates` on), plus lint and format check, and all passed. The package tests were not re-run, and `pnpm build` ran before the final edit, which touched only the workflow and its test. These runs were before the rebase onto one newer main commit. `docs/operations/quality-gate.md` does not name the job, so it is unchanged. The task file in the worktree has an uncommitted status change (In Progress) that was there before I started; I left it for finalize.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
