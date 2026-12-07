---
id: AISDLC-1509
title: "An executor escalation checks whether its requested action is already done, and routes actions the planner can take to the planner instead of the operator"
status: Done
priority: medium
labels:
  - pipeline-cli
  - ai-sdlc-plugin
  - decisions
  - fix
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - ai-sdlc-plugin/agents/developer.md
  - pipeline-cli/src/hierarchy/stuck-pr-decision.ts
---

## Description

Reported by the arcana-website planner (friction report item 16): executor escalations ask the operator for actions the planner could take, or that are already true (example: put the `ai-sdlc/hold` label on a PR that already has it).

AISDLC-1443 gates operator questions for sessions (answered-from-record, class (a)/(b) self-decided) and AISDLC-1200 announces each escalation once. Neither checks whether the requested state already holds, and `cli-decisions escalate` has no precheck. DEC-0468 (planner resolves class (a)/(b)) makes the routing half of this concrete.

**Five-step review (requirements first).**
1. Question: trace the real arcana escalation to confirm where the request originates (the developer agent's escalation guidance, the reconciler's stuck-PR decision, or `escalate` itself). The arcana planner named it: **DEC-0209** (task ARC-389, `subagent-escalation`; DEC-0091 has the same shape). An executor was dispatched a task labelled `manual` and escalated to the operator with options to "keep it off the board", which the planner does itself with `dispatchable: false`. `manual` is not a dispatch convention (no code reads it); `dispatchable: false` is, so no label-based skip is added. Do not build a general "is it done" engine.
2. Delete: escalations whose requested state is already observable as true (PR label present, PR merged or closed, task already done).
3. Simplify: in `cli-decisions escalate`, accept an optional machine-checkable target (`--pr <n>` with `--expect label:<name>|merged`), and when the check already holds, record nothing and print why. Route escalations that do not carry a class-(c) scope (legal, money, credentials, operator identity, dependency-limit) to the planner (`route: design`), per DEC-0468.
4. Accelerate: none.
5. Automate: Vitest for the precheck and the routing; update the developer agent's escalation guidance to pass the target.

## Context

No knowledge entries matched (`cli-context query "escalation already done operator question"`). Related: AISDLC-1443, AISDLC-1200, DEC-0468.

## Acceptance Criteria
- [x] #1 The PR description traces DEC-0209 and names where it was raised; an escalation whose remedy is a planner action (such as setting `dispatchable: false`) routes to the planner.
- [x] #2 `cli-decisions escalate` with a target whose expected state already holds records nothing and prints the observed state.
- [x] #3 Escalations without a class-(c) scope route to the planner, not the operator; class-(c) scopes still reach the operator.
- [x] #4 The developer agent's escalation guidance passes the target when the request is a PR or task state.
- [x] #5 Vitest covers both; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

> Note: this summary was written before the pipeline pushed this branch; any statement in it about a refused push or a missing PR is out of date.

`cli-decisions escalate` now takes `--target-pr <n> --expect label:<name>|merged|closed`. When that state already holds, it records nothing and prints the observed state. A scope that isn't class (c) routes to the planner (`design`). A class-(c) scope (`legal`, `money`, `credentials`, `operator`, `dependency-limit:<x>`) routes to the operator, and `--route operator` is refused for any other scope. The developer agent guidance and the developer reference doc now tell agents to pass the target.

## Changes

- pipeline-cli/src/decisions/escalation-precheck.ts
- pipeline-cli/src/decisions/escalation-precheck.test.ts
- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-escalation.test.ts
- pipeline-cli/src/decisions/decision-record.ts
- pipeline-cli/src/decisions/escalation-chain.test.ts
- ai-sdlc-plugin/agents/developer.md
- docs/operations/developer-agent-reference.md

## Design decisions

I did not push or open a PR, as instructed. Verification: build, lint and prettier passed; Vitest ran only src/cli/decisions and src/decisions (47 files, 1012 tests passed). DEC-0209 was raised in the arcana-website repo on task ARC-389, source subagent-escalation; DEC-0091 has the same shape. An executor dispatched a task labelled manual escalated to the operator with options to keep it off the board, which the planner does itself with dispatchable: false. manual is not a dispatch convention, so no label-based skip was added. The flag is --target-pr, not --pr (global boolean --pr conflict). operator is now a valid value in ESCALATION_ROUTES.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: /var/folders/9m/pr5_1b052qz0b3sgjlkr__3m0000gn/T/pipeline-cli-test-9jcaZy/backlog/tasks/aisdlc-100 - verify-gate.md absent from origin/main; usin...)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
