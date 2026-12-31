---
id: AISDLC-1923
title: 'test(pipeline-cli): three real tasks developed in Codex merge through the unchanged gate'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - validation
  - codex
  - rfc-0074
priority: medium
dependencies:
  - AISDLC-1920
  - AISDLC-1922
  - AISDLC-1981
assumes: [RFC-0074]
blocked:
  reason: >-
    Needs a paid Codex plan: the free plan of this account offers neither gpt-6.2-sol (developer) nor gpt-6.3-astra (security replay). Paying for a plan is the decision of the operator (class c, DEC-0751).
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - docs/operations/codex-execution-path.md
  - .ai-sdlc/model-routing.yaml
  - pipeline-cli/src/usage/replay-commands.ts
---

## Description

**Problem.** Phase 2 of RFC-0074 is done when three real tasks of this repository, developed in Codex, merge through the unchanged gate. Tests with a stub cannot show that.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the RFC names three merged tasks as the proof. 2. Deleted: made-up tasks; use small open ones. 3. Simplified: no new code, except fixes that the runs show to be needed. 4. Accelerated: the replay runs in the same period on the same plan. 5. Automated last: nothing.

- Run three open, trusted, small tasks with Codex as the developer, from the preflight to the merge. Their reviews run in Claude Code.
- Run the security replay with `gpt-6.3-astra` as the candidate and the present security model as the reference, within an agreed item and unit limit.
- Record the three pull requests, the Codex version, the models, failed runs and the replay result in `docs/operations/codex-execution-path.md`.
- A fault in a guard, the sandbox or the commit step stops the runs until it is fixed.

**Not in this task.** Changing the gate, and letting a Codex review count. The security reviewer decides on that with the replay result.

## Acceptance Criteria

- [ ] #1 Three merged pull requests are linked, and the run state of each names Codex as the CLI of the developer.
- [ ] #2 Each of the three has a verdict record with every required reviewer, and `verdict-check.ts` and the gate workflow were not changed for them.
- [ ] #3 For each run, the record shows a passed preflight and a session file with the model of the table.
- [ ] #4 The replay report is linked, with recall and false-block rate for both models and the number of items, and is compared with the bar of RFC-0050.
- [ ] #5 Every failed run is listed with its cause.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). "Done when" of Phase 2; OQ-4 (DEC-0751).
- **Why blocked.** The Codex account here is on the free plan and offers only the luna models. Paying for a larger plan is the decision of the operator (class c). Everything that can be tested without it is in the other tasks.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
