---
id: AISDLC-1509
title: "An executor escalation checks whether its requested action is already done, and routes actions the planner can take to the planner instead of the operator"
status: In Progress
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
- [ ] #1 The PR description traces DEC-0209 and names where it was raised; an escalation whose remedy is a planner action (such as setting `dispatchable: false`) routes to the planner.
- [ ] #2 `cli-decisions escalate` with a target whose expected state already holds records nothing and prints the observed state.
- [ ] #3 Escalations without a class-(c) scope route to the planner, not the operator; class-(c) scopes still reach the operator.
- [ ] #4 The developer agent's escalation guidance passes the target when the request is a PR or task state.
- [ ] #5 Vitest covers both; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
