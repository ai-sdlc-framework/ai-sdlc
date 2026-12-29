---
id: AISDLC-1868
title: 'feat(evals): eval case format, deterministic graders and run comparison'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - evals
  - rfc-0055
priority: medium
dependencies: []
assumes: [RFC-0055]
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - pipeline-cli/src/usage/scorecard.ts
  - pipeline-cli/src/usage/replay-corpus.ts
  - pipeline-cli/src/usage/replay-report.ts
  - pipeline-cli/src/dispatch/types.ts
  - spec/schemas/dispatch-verdict.v1.schema.json
---

## Description

**Problem.** A change to a prompt, hook or agent file cannot be measured: there is no fixed set of tasks and no way to grade a run of one.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the scorecard cannot say which change caused a shift, so a fixed case set is needed. 2. Deleted: a general benchmark and a new verdict schema. 3. Simplified: one directory per case, pure graders over a finished run. 4. Accelerated: graders need no model and no network. 5. Automated last: no triggers here.

- New `pipeline-cli/src/evals/`: load `evals/cases/<case-id>/` (`task.md`, `case.yaml`, optional `fixtures/`) and validate `case.yaml` (`id`, `origin`, `baseSha`, `paths`, `tags` from golden, mined, incident, quarantined, `budgetUsd`, `expect`) against a new schema in `spec/schemas/`.
- Deterministic graders, each a pure function over the run record: verification commands pass; changed files within `references` plus an allowlist; file budget from `agent-role.yaml`; no blocked action in the hook log; every acceptance criterion ticked; a PR body exists; the task file moved to `backlog/completed/`; `firstPassApproved` and review iterations from the reviewer verdicts.
- Result records `evals/results/<run-id>/<case-id>.json` and a summary with first-pass approval rate, mean iterations, cost per case, pass or fail per case and the delta against a named baseline run.
- Quarantine rule (OQ-2): a case that fails two consecutive runs with no agent-shaping change between them is tagged `quarantined` and leaves the delta. Agent-shaping paths are one exported list: `CLAUDE.md`, `AGENTS.md`, `ai-sdlc-plugin/agents/**`, `commands/**`, `hooks/**`, skills.
- `cli-evals select --subset-for <paths>` prints the cases whose `paths` match.

## Acceptance Criteria

- [ ] #1 An invalid `case.yaml` is refused with the field name (test).
- [ ] #2 Each grader has a passing and a failing test over a recorded run record.
- [ ] #3 The summary of two fixture runs reports the delta per case and in total (test).
- [ ] #4 A case failing twice with no agent-shaping change is quarantined and excluded; with a change between, it is not (test).
- [ ] #5 `select --subset-for` returns only matching cases (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.
