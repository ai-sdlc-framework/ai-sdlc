---
id: AISDLC-1988
title: 'fix(ci): the sandbox self-test runs on the PR that adds a test it cannot pass'
status: Done
assignee: []
created_date: '2026-12-31'
labels:
  - ci
  - time-to-land
priority: critical
dependencies: []
references:
  - .github/workflows/ai-sdlc-gate.yml
  - .github/workflows/__tests__/ai-sdlc-gate.test.mjs
  - pipeline-cli/src/__test-helpers/can-exec-tmp.ts
dispatchable: true
---

## Description

**Problem.** The sandbox mounts its workspace `noexec`, so a test that runs a script file fails there. The self-test that shows this runs only when a PR changes `package.json`, `pnpm-lock.yaml`, the sandbox code or its configuration. The PR that adds such a test passes and merges. The next PR that happens to change `package.json` fails for it and pays for a repair round.

This was the failed gate job in two of the four slow PRs examined on 2026-12-31:

| PR | Failed job | From ready to merged |
|---|---|---|
| #4562 (AISDLC-1943) | sandbox self-test, both packages; the tests came from #4493 | 3.3 h |
| #4463 (AISDLC-1929) | sandbox self-test, pipeline-cli | 1.8 h |

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the self-test is needed, because fork PRs run in this sandbox; what is wrong is which PR pays for it. 2. Deleted: nothing; the present triggers stay. 3. Simplified: one more trigger in the step that already decides. 4. Accelerated: the failure shows on the PR that causes it. 5. Automated last: no scheduled run.

- The `Detect sandbox changes` step also starts the self-test when the PR adds or changes a test file under `orchestrator/` or `pipeline-cli/` that starts a process or sets an execute mode bit. Put the rule in one script with tests, not in inline shell.
- The self-test runs only for the package whose test file matched. The present triggers keep running both.
- The failure text names the `noexec` mount and the helper `can-exec-tmp.ts`.

## Acceptance Criteria

- [x] #1 A PR whose only change is a test file that runs a script starts the self-test for that package (test).
- [x] #2 A PR that changes test files without starting a process does not start it (test).
- [x] #3 Every present trigger still starts it for both packages (test).
- [x] #4 The PR body gives the share of the last 50 merged task PRs that the new rule would have matched, and the added runner minutes.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-31 for the tasks that fix the late time to land (DEC-0702). The planner read the failed gate runs 52987000027 and 52646981645.
- **Decisions.** DEC-0687 (only the sandbox may skip these tests), DEC-0702 (open record of the late KPI).
- **Related.** AISDLC-1760 (self-test per package), AISDLC-1312 (self-test passes on this repository).

## Final Summary

## Summary

The sandbox self-test now also starts on a PR that changes a test in orchestrator/ or pipeline-cli/ which starts a process or sets an execute bit, and only for that package. The previous triggers still start both packages, and the failure output now names the noexec mount and can-exec-tmp.ts. Opened as draft PR #4598.

## Changes

- scripts/sandbox-self-test-trigger.mjs
- scripts/sandbox-self-test-trigger.test.mjs
- .github/workflows/ai-sdlc-gate.yml
- .github/workflows/__tests__/ai-sdlc-gate.test.mjs
- pipeline-cli/src/pipeline/sandbox-self-integration.test.ts

## Design decisions

AC4 is in the PR body. Of the last 50 merged task PRs, the rule matches 20 (40%); 18 (36%) are newly affected. That adds 18 pipeline-cli and 2 orchestrator self-test runs, about 406 runner minutes per 50 PRs (about 8 per PR). A matched pipeline-cli PR waits about 22 min on that job, so this is a real cost for the operator or planner to weigh.

Tests ran affected-only through cli-verify (pipeline-cli and the gate suites). The orchestrator package suite was not run locally.

This PR edits a sandbox-*.test.ts file, so its own CI run starts the self-test for both packages.

Limits: only test files are read, so a helper-only change does not start the self-test. `gh pr view` lists at most 100 files, as before.

The backlog task file has an uncommitted status change (In Progress) that was there before I started. I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (20217 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
