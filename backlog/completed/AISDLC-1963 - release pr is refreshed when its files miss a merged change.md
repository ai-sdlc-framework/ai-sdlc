---
id: AISDLC-1963
title: 'fix(ci): the release PR is refreshed when its files miss a merged change'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - ci
  - release
priority: high
dependencies:
  - AISDLC-1961
references:
  - .github/workflows/release.yml
  - release-please-config.json
  - pipeline-cli/src/governance/release-merge.ts
---

## Description

**Problem.** When two PRs merge seconds apart, release-please can read the files from the older main and commit them on top of the newer main. The release PR then removes the newer change. On 2026-12-29, #4439 merged at 19:20:35Z and #4410 at 19:20:50Z. Release run 52595249398, started for #4439, wrote commit 627bceaa3 with parent f570c1a1c (#4410) but with `pipeline-cli/package.json` from before it, so `bin.cli-evals` was removed. The `Release content allowlist` job refused it, correctly. The runs for the next pushes (52595295699 and 52596514965) said "PR 4344 remained the same", because the release notes had not changed. The release PR therefore stays red until another releasable commit lands.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the allowlist must keep refusing such a head; only the repair is missing. 2. Deleted: the manual repair and the wait for an unrelated merge. 3. Simplified: reuse the existing release content check as the staleness test. 4. Accelerated: the release PR is repaired in the same workflow run. 5. Automated last: a workflow test pins the step.

- After the release-please step in `release.yml`, run the existing release content check on the head of the open release PR against its merge base with main.
- Only when it fails, make release-please rewrite the PR from current main, then check once more. A second failure fails the workflow with the check's message.
- Do not rewrite the PR on every push: each new head restarts its macOS jobs. This is why release-please's `always-update` setting is not enough by itself; confirm its behaviour in the release-please documentation before using it for the refresh.
- Do not loosen the allowlist, and do not add a way around it.

## Acceptance Criteria

- [x] #1 A test with a release head that lacks a `bin` entry present on its parent shows that the refresh runs.
- [x] #2 A test with a correct release head shows that no refresh runs and the head does not change.
- [x] #3 A test shows that a second failed check fails the workflow and names the file and key.
- [x] #4 The release content allowlist still refuses the head of case #1.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Release PR #4344, gate run 52595452256, job "Release content allowlist": `pipeline-cli/package.json: key "bin.cli-evals" changed and is not a version value`.
- **Authority.** Class (a), planner fix filing (DEC-0692). It tightens nothing and loosens nothing.

## Final Summary

## Summary

The release workflow now runs the release content check on the open release PR head. Only when it fails does it mark the PR body so release-please rewrites the PR from current main, then checks again; a second failure fails the job and names the file and key.

## Changes

- .github/workflows/release.yml
- .github/workflows/__tests__/release-pr-refresh.test.mjs
- pipeline-cli/src/cli/release-content-check.ts
- pipeline-cli/src/cli/release-content-check.test.ts
- docs/operations/release-and-plugin-reference.md
- package.json

## Design decisions

Draft PR. The refresh relies on a comment line after the PR body footer surviving release-please's body re-parsing; I read this in the release-please 17.13.1 source but have not run it against GitHub. If release-please moves an oversized body into its overflow file, the line is ignored and the second check fails the job. A GitHub API failure inside the content check fails closed, so it can trigger one unneeded rewrite. The allowlist is unchanged. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1963/backlog/tasks/ still has an uncommitted status change (To Do to In Progress) that was not made by me; I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4446 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
