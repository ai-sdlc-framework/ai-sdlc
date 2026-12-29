---
id: AISDLC-1883
title: 'feat(pipeline-cli): queue tracker references from briefs, the hook and execute, with runbook and doctor check'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - dispatch
  - tracker
  - rfc-0065
  - plugin
priority: medium
dependencies:
  - AISDLC-1882
assumes: [RFC-0065, RFC-0060]
references:
  - spec/rfcs/RFC-0065-native-tracker-issue-execution.md
  - pipeline-cli/src/hierarchy/scheduler-hook.ts
  - pipeline-cli/src/hierarchy/brief.ts
  - pipeline-cli/src/hierarchy/brief-format.ts
  - pipeline-cli/src/next-step/args.ts
  - orchestrator/src/cli/commands/doctor-checks.ts
  - ai-sdlc-plugin/commands/execute.md
  - docs/concepts/index.md
---

## Description

**Problem.** A tracker reference cannot be named in a brief, passed by a scheduler plugin or given to `execute` except for `gh:<n>`, and nothing checks the setup.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: three ways in were chosen (OQ-9). 2. Deleted: a saved-query feed. 3. Simplified: all three go through the same enqueue and gate. 4. Accelerated: existing parser. 5. Automated last: doctor reports only.

- Briefs accept references; the hook `enqueue` passes a reference through `guardEnqueue`; `/ai-sdlc execute jira:PROJ-123` and `linear:ENG-12` work and `gh:<n>` is unchanged.
- Operator runbook and concept page (the RFC `requiresDocs`, deadline 2027-03-31).
- `doctor` reports, per configured source, a missing token variable or empty account list.

## Acceptance Criteria

- [ ] #1 Each of the three entry paths is tested to run the trust gate and refuse an unlisted author.
- [ ] #2 A repository with no source configuration behaves as before (test).
- [ ] #3 Doctor tests cover missing variable and empty list.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0065, OQ-1 to OQ-9 resolved by the operator on 2026-12-13 (DEC-0495 to DEC-0503); approved on 2026-12-28. Engineering, Operator and Security signed; Product review is pending (Alexander Kline) and the id form, adapter placement, write-back and issue form are provisional until then.
- **State on main (2026-12-28).** No tracker work-item code exists; `gh:<n>` is the only issue path, outside the board.
