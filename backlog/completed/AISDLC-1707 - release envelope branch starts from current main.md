---
id: AISDLC-1707
title: 'The release envelope branch starts from current main, so a workflow change merged during the release cannot block its push'
status: Done
assignee: []
created_date: '2026-12-23'
labels:
  - ci
  - release
  - bug
dependencies: []
references:
  - .github/workflows/release.yml
  - .github/workflows/__tests__/release-mcp-envelope-pr.test.mjs
  - docs/operations/mcp-server-signing.md
priority: medium
dispatchable: true
---

## Description

**Gap.** Release run 51469674925 (0.56.0, 2026-12-24) published all seven npm packages, then failed in the step `Commit signed MCP server tarball envelope` of `.github/workflows/release.yml`. The push of `ai-sdlc/mcp-envelope-0.56.0` was rejected: `refusing to allow a Personal Access Token to create or update workflow .github/workflows/ai-sdlc-gate.yml`.

**Cause.** The step creates the branch from the release commit (1a5e733e2). While the job ran, #3941 (fd96f37dc) merged to `main` and changed a file under `.github/workflows/`. The new branch therefore carried a workflow file that differs from the one on `main`, and the token has no workflow permission. The envelope commit itself touches one JSON file.

**Effect.** The signed envelope was written on the runner and lost, and the publish job is red although publishing succeeded. Rerunning the job checks out the same release commit, so it is expected to fail the same way.

## Context

`cli-context query "release envelope push workflow token"` returned no knowledge entry. Prior work: AISDLC-1253 (land the envelope through a PR) and AISDLC-1245 (sign step reports its own failure).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: every published MCP server tarball needs its signed envelope on `main`. It stands. Nothing requires the branch to start at the release commit.
2. Deleted: the dependency on the release commit as the branch base. No permission is added to the token.
3. Simplified: fetch `origin/main` right before the commit and build the one-file commit on it. The runner's tree has modified tracked files at this point (file modes and `npm-shrinkwrap.json`), so the base switch must tolerate them and must not carry them into the commit.
4. Accelerated: no manual signing after a release that overlaps a merge.
5. Automated: a test covers the overlap case.

## Acceptance Criteria

- [x] AC-1: the step fetches `origin/main` immediately before it creates `ai-sdlc/mcp-envelope-<version>`, and the envelope commit's parent is that fetched commit.
- [x] AC-2: the commit contains only the envelope file, also when the runner's tree has other modified tracked files; the envelope content is the one the sign step wrote.
- [x] AC-3: a test in `.github/workflows/__tests__/` runs the step's git commands against a temporary repository in which `main` gained a workflow change after the checkout, and asserts that the pushed branch differs from `main` by the envelope file only. It fails on the current step.
- [x] AC-4: the token's permissions are unchanged, the step never pushes to `main`, and the existing idempotent behaviour (lease push, no second PR) still passes its tests.
- [x] AC-5: `docs/operations/mcp-server-signing.md` states that the branch starts from current `main`, in the automatic and in the manual recovery section.

## Final Summary

## Summary

The release envelope step now fetches origin/main and builds the one-file envelope commit on it, so a workflow change merged during the release no longer enters the push. It also gives the push lease an explicit remote commit, because a rerun on the depth-1 checkout was rejected as stale.

## Changes

- .github/workflows/release.yml
- .github/workflows/__tests__/release-mcp-envelope-pr.test.mjs
- docs/operations/mcp-server-signing.md

## Design decisions

The full run passed build, test and lint and failed only format:check on the test file. After prettier --write, format:check and the 7 tests in that file passed; I did not repeat the full suite. The two new tests failed on the previous step before the fix. The task file in the worktree has an uncommitted status change (To Do to In Progress) that was there when I started; I left it out of the commit and have not moved it to backlog/completed/. release-mcp-envelope-pr.test.mjs is not named in any package.json test script that I found; main-health-monitor.yml runs it through its __tests__ glob, so it may not run on PRs. A workflow change merged between the fetch and the push, a window of seconds, would still be refused. The lost 0.56.0 envelope is not restored by this change; the manual recovery in docs/operations/mcp-server-signing.md applies.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
