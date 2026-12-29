---
id: AISDLC-1871
title: 'feat(ci): run agent evals nightly and report-only on agent-shaping pull requests'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - evals
  - rfc-0055
  - ci
priority: medium
dependencies:
  - AISDLC-1870
assumes: [RFC-0055]
blocked:
  reason: 'operator must choose the model credential and spend cap for evals in CI (class c)'
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - .github/workflows/ai-sdlc-gate.yml
  - .github/workflows/ai-sdlc-review.yml
  - .github/workflows/flaky-tests.yml
---

## Description

**Problem.** Nothing runs the cases on a schedule or when an agent-shaping file changes.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: PRs only need the cases their paths touch. 2. Deleted: a full run per PR. 3. Simplified: the path list of the eval module, one scheduled job and one gate job. 4. Accelerated: subset selection. 5. Automated last: report-only, outside `ai-sdlc/pr-ready`.

- A nightly full run on `main` that keeps its results for the next baseline.
- An `agent-shaping` group in the `detect` job of `ai-sdlc-gate.yml` and an `agent-evals` job that runs the selected subset, posts one summary comment and an `ai-sdlc/evals` status.
- The job is not part of the `pr-ready` rollup. Promotion is a later recorded decision after 30 nightly runs with golden flake under 2% per case (OQ-4).
- Fork pull requests and untrusted authors never get the model credential.

## Acceptance Criteria

- [ ] #1 Workflow tests show the job runs only when the `agent-shaping` group changed (or on schedule) and is absent from the rollup inputs.
- [ ] #2 A fork pull request runs no eval and receives no secret (workflow test).
- [ ] #3 The budget cap ends the job green with a partial report.
- [ ] #4 The PR body links one scheduled and one pull request run.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.
- **Blocked.** Running the agents in CI spends money on a model credential. Which credential and what monthly cap is an operator decision (class (c)); the RFC does not settle it, and the subscription path of CLAUDE.md does not exist on a hosted runner.
