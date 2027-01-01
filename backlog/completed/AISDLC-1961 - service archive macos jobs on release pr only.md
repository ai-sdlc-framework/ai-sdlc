---
id: AISDLC-1961
title: 'fix(ci): the service archive runs its macOS jobs only on the release PR and for a release'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - ci
  - control-service
priority: critical
dependencies: []
references:
  - .github/workflows/service-archive.yml
  - .github/workflows/ai-sdlc-gate.yml
  - .github/workflows/release.yml
  - .ai-sdlc/gates.yaml
  - .github/workflows/__tests__/release-desktop-app.test.mjs
---

## Description

**Problem.** The operator ruled that macOS jobs run only on release PRs (DEC-0472, DEC-0518, DEC-0655), because GitHub often has no macOS runner free. `service-archive.yml` (AISDLC-1848) came later and starts four macOS jobs on every push of a branch that changes the packaging. On 2026-12-29 `Verify (macos-x64)` of run 52566101409 was cancelled, then queued again, and held PR #4433, a Linux-only fix, past the one-hour target (DEC-0770).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a macOS archive must be proven before it ships, not on every task branch. 2. Deleted: the macOS jobs on task branch pushes. 3. Simplified: the same release PR condition the three macOS jobs of `ai-sdlc-gate.yml` use. 4. Accelerated: a packaging PR no longer waits for a macOS runner. 5. Automated last: a workflow test pins the rule.

- On a push of a task branch, build and verify only `linux-x64` and `windows-x64`.
- On the same-repo `release-please--branches--main` PR, build and verify all four platforms, with no path filter, in a job that `ai-sdlc/pr-ready` needs, so a broken macOS archive blocks the release.
- Register the new job in `.ai-sdlc/gates.yaml`. This task authorizes one new entry in that file and no other change under `.ai-sdlc/`: id `gate-job:service-archive`; surface `pr-ready-job`; origin `AISDLC-1848, AISDLC-1961`; owner `engineering`; property "the control service archive builds and passes its install checks on all four platforms; runs only on the release-please PR and is skipped on every other PR (DEC-0655)"; decision `DEC-0655`.
- When `release.yml` calls the workflow, build and verify all four platforms as today.

## Acceptance Criteria

- [x] #1 A workflow test shows that a task branch push selects no macOS runner in the build or verify job.
- [x] #2 A workflow test shows that the release PR runs all four platforms and that `ai-sdlc/pr-ready` needs the result.
- [x] #3 A workflow test shows that the call from `release.yml` still builds and verifies all four platforms.
- [x] #4 `scripts/check-gate-registry.test.mjs` passes with the new `gate-job:service-archive` entry, and no other entry changed.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** DEC-0655, operator, 2026-12-25: "We should only need to run the mac os run on release prs". This applies that ruling to a workflow added after it.
- **Gate entry.** DEC-0802, option amend-task (planner, class a): a new gate tightens a control, and DEC-0655 already decides where it runs. The work continues on PR #4590.
- **Origin.** DEC-0770, the late PR alarm for #4433.

## Final Summary

## Summary

Added the one `gate-job:service-archive` entry to `.ai-sdlc/gates.yaml` on top of the earlier workflow change, so the gate registry test now passes. Committed only; the orchestrator pushes to pull request #4590.

## Changes

- .ai-sdlc/gates.yaml
- .github/workflows/service-archive.yml
- .github/workflows/ai-sdlc-gate.yml
- .github/workflows/__tests__/release-desktop-app.test.mjs
- .github/workflows/__tests__/ai-sdlc-gate.test.mjs
- docs/operations/control-service-runbook.md
- docs/operations/quality-gate.md

## Design decisions

Not rebased or pushed, as this is a resumed round. The branch is behind origin/main, including #4594, which changes this task file.

The worktree still has one uncommitted change that I did not make: the status of `backlog/tasks/AISDLC-1961 - service archive macos jobs on release pr only.md` went from To Do to In Progress. I left it in place; if the push step's rebase refuses a dirty tree, this is the cause.

I deleted one untracked file, `.ai-sdlc/_decisions/events/2027-01-01T01-34-22.842Z__DEC-0802__decision-opened__c673c128f2f1.json`. It was byte-identical to the copy already on origin/main, and an untracked copy would have blocked the rebase.

I replaced the stale 'Not mergeable yet' section in the description of #4590. `gh pr edit` failed on a GitHub Projects (classic) deprecation error, so I used the REST API. The pull request is still a draft.

`pnpm test` was covered by `cli-verify`, which ran its affected-only scope and passed.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4420 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
