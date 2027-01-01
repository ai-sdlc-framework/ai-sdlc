---
id: AISDLC-1988
title: 'fix(ci): the sandbox self-test runs on the PR that adds a test it cannot pass'
status: In Progress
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

- [ ] #1 A PR whose only change is a test file that runs a script starts the self-test for that package (test).
- [ ] #2 A PR that changes test files without starting a process does not start it (test).
- [ ] #3 Every present trigger still starts it for both packages (test).
- [ ] #4 The PR body gives the share of the last 50 merged task PRs that the new rule would have matched, and the added runner minutes.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-31 for the tasks that fix the late time to land (DEC-0702). The planner read the failed gate runs 52987000027 and 52646981645.
- **Decisions.** DEC-0687 (only the sandbox may skip these tests), DEC-0702 (open record of the late KPI).
- **Related.** AISDLC-1760 (self-test per package), AISDLC-1312 (self-test passes on this repository).
