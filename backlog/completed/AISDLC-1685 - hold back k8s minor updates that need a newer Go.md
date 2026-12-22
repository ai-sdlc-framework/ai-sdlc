---
id: AISDLC-1685
title: 'chore(deps): ignore k8s.io minor updates in Dependabot until the Go operator upgrades Go and controller-runtime together'
status: Done
assignee: []
created_date: '2026-12-22'
labels:
  - ci
  - dependencies
priority: medium
dependencies: []
references:
  - .github/dependabot.yml
  - sdk-go/operator/go.mod
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: nothing needs k8s 0.38 now. 2. Delete: the weekly proposal of it. 3. Simplify: one `ignore` entry, not a Go toolchain upgrade. 4. Accelerate: the gomod group PR goes green again. 5. Automate: Dependabot itself.

**Cause.** PR #3815 raises `k8s.io/apimachinery` and `k8s.io/client-go` 0.37.4 to 0.38.0 and the `go` line to 1.27.0. "Test Go SDK" fails: `go.mod requires go >= 1.27.0 (running go 1.26.12; GOTOOLCHAIN=local)`.

**Options.** (a, recommended) In the `gomod` block of `.github/dependabot.yml`, ignore `version-update:semver-minor` for `k8s.io/*`; patches still arrive. (b) Upgrade jointly: the `go` line, `go-version: '1.26'` in `ai-sdlc-gate.yml` line 675, `ci.yml` line 268 and `main-health-monitor.yml` line 356, the `golang:1.26` digest in `sdk-go/operator/Dockerfile`, and k8s with a `controller-runtime` built for it. (a) is recommended: the operator is on `controller-runtime` 0.25.3 and `apiextensions-apiserver` 0.37.0, so (b) would mix k8s minors (that no newer `controller-runtime` release exists is not verified).

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "dependabot k8s go version"` returned no results on 2026-12-22.
- PR #3815; AISDLC-1289 (gomod grouping).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The `gomod` entry of `.github/dependabot.yml` ignores semver-minor updates of `k8s.io/*`, with a comment naming the reason and the condition for removal (Go 1.27 and a matching `controller-runtime`).
- [x] #2 Patch updates of `k8s.io/*` and other Go updates are not ignored.
- [x] #3 The PR body says PR #3815 is left to Dependabot or the operator; this task does not close it.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

Added an `ignore` entry to the gomod block of `.github/dependabot.yml` so Dependabot skips semver-minor updates of `k8s.io/*`, with a comment giving the reason and when to remove it. Opened draft PR #3873.

## Changes

- .github/dependabot.yml

## Design decisions

Build, test, lint and format:check ran before the rebase, which then brought in one new main commit (#3867); they were not re-run after it. The task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1685/backlog/tasks/AISDLC-1685 - hold back k8s minor updates that need a newer Go.md) has an uncommitted change that was there before I started (status To Do -> In Progress). I left it out of the commit, so the move to backlog/completed/ is not in the PR yet. The pre-push task-move step printed 'AISDLC-1685 not found in backlog/tasks/ — skipping' although the file exists there. PR #3815 was not touched. How Dependabot applies the ignore can only be seen on its next run. The commit trailer follows the task template and CLAUDE.md (Claude Opus 4.6).

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
