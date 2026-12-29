---
id: AISDLC-1869
title: 'feat(evals): cli-evals run drives the production execute path per case'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - evals
  - rfc-0055
priority: medium
dependencies:
  - AISDLC-1868
assumes: [RFC-0055]
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - pipeline-cli/src/usage/replay-git.ts
  - pipeline-cli/src/usage/replay-sandbox.ts
  - pipeline-cli/src/usage/replay-run.ts
  - pipeline-cli/src/execute-pipeline.ts
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/usage/report.ts
  - pipeline-cli/src/usage/claude-transcript.ts
---

## Description

**Problem.** Replaying old transcripts cannot show that a changed developer prompt produces a different diff. A case has to be run again through the real developer and reviewers, without publishing anything.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: OQ-1 chose real execution over replay and over `claude plugin eval`. 2. Deleted: a second runner. 3. Simplified: one worktree per case at `baseSha`, the existing `/ai-sdlc execute` steps with a no-publish switch. 4. Accelerated: `--case` and `--subset-for` run one or a few cases. 5. Automated last: triggers are a later task.

- `cli-evals run [--case <id>] [--subset-for <paths>] [--baseline <run>] [--plan-gate off|enforce]` creates an isolated worktree per case at `baseSha`, applies the case fixtures and runs the execute path with the agent files of the commit under test.
- No push, no pull request, no verdict ref and no write to the live dispatch board, decision catalog or parent checkout. The guard is enforced in code, not by the prompt.
- Cost is read from the usage ledger and attributed to an `evals` pool; the run stops at the corpus `budgetUsd` and reports partial.
- Subscription path only: with no `claude` CLI the run refuses; it never falls back to `ANTHROPIC_API_KEY`.

## Acceptance Criteria

- [ ] #1 With a fake spawner, `run --case` produces a graded result record from a fixture case (test).
- [ ] #2 A test shows that a run attempting a push or a PR fails the case and nothing leaves the machine.
- [ ] #3 The run stops at the budget cap and the summary says partial (test).
- [ ] #4 Missing `claude` refuses with a message and no API-key spawner is built (test).
- [ ] #5 The PR body shows one real run of one case with its cost.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.
- The RFC-0050 replay plumbing (`pipeline-cli/src/usage/replay-*.ts`) is to be reused where it fits; its sandbox is read-only and cannot host a developer run as it is.
