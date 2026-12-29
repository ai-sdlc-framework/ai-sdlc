---
id: AISDLC-1870
title: 'feat(evals): mine cases from failures, propose them in the digest and report the metrics'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - evals
  - rfc-0055
priority: medium
dependencies:
  - AISDLC-1869
assumes: [RFC-0055]
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - pipeline-cli/src/decisions/operator-digest.ts
  - pipeline-cli/src/dispatch/resume.ts
  - pipeline-cli/src/dispatch/red-main.ts
  - pipeline-cli/src/kpi/registry.ts
  - pipeline-cli/src/cli/kpi.ts
---

## Description

**Problem.** A failed task or a red main is not replayed against the agents, so the same behaviour can return unseen, and the corpus has no cases.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: every failure does not need a case; a person chooses. 2. Deleted: automatic case creation. 3. Simplified: one command writes a skeleton; the digest carries the exact command. 4. Accelerated: seed from tasks already run. 5. Automated last: nothing files a case by itself (OQ-7).

- `cli-evals mine --verdict <task-id>` and `--sha <red main sha>` write a case skeleton; `expect` is left for the planner.
- `cli-decisions operator-digest` gains "Proposed eval cases": one row with the `mine` command per `failed` or `iteration-exhausted` verdict and per routed red main sha. Rows for the same cause are grouped.
- `cli-kpi evals` reports first-pass approval, iterations and delta per run.
- Seed `evals/cases/` with 20 mined cases (ten recent first-pass approvals, ten recent failures with distinct causes) and tag about ten `golden`. Review the frozen task copies for secrets and private content; the repository is public.

## Acceptance Criteria

- [ ] #1 `mine` produces a case that loads and validates, from a fixture verdict and from a fixture red sha (test).
- [ ] #2 The digest lists a command for a failed verdict and nothing creates a case by itself (test).
- [ ] #3 Fourteen failures with one cause give one grouped row (test).
- [ ] #4 `cli-kpi evals` prints the metrics of two fixture runs (test).
- [ ] #5 20 cases load and validate, with `golden` tags on about ten (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.
