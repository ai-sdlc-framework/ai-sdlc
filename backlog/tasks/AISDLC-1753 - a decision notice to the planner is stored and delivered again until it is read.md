---
id: AISDLC-1753
title: 'fix(pipeline-cli): a decision notice to the planner is stored and delivered until the planner has read it'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - session-hierarchy
  - decisions
priority: high
dependencies: []
references:
  - pipeline-cli/src/decisions/escalation-chain.ts
  - pipeline-cli/src/hierarchy/brief-notify.ts
  - pipeline-cli/src/hierarchy/orient.ts
  - ai-sdlc-plugin/hooks/hierarchy/planner.ts
  - docs/operations/decision-authority.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: when a decision moves up to the planner tier the planner must learn of it (AISDLC-1109); that stands. 2. Deleted: reliance on text typed into a tmux pane as the only copy. 3. Simplified: one stored list of notices; delivery reads it. 4. Accelerated: the planner hears on its next turn, not at its next orientation. 5. Automated: redelivery.

**Problem.** `notifyTier` (`pipeline-cli/src/decisions/escalation-chain.ts`) tells the planner through `createTmuxBriefSender` (`tmux send-keys`), and the notice is stored nowhere (docs/operations/decision-authority.md, "Tier promotion notices"). On 2026-12-25 four decisions (DEC-0650 to DEC-0653) moved to the planner tier at 04:48Z. The planner session was a resumed session outside the roster's pane (the roster entry held a dead pid) and learned of them only when the operator asked, about an hour later.

**Change.**

1. Every notice to a tier is appended to a file on the board (decision id, tier, time, text) before it is sent, and marked read when the receiving session acknowledges it.
2. Delivery to the planner uses the session message path the dispatch session already uses for reports (it reached this planner all night), not typed keys. When no session answers for the planner's roster name, the notice stays unread.
3. The planner hooks module shows unread notices at the start of the planner's next turn and marks them read; `cli-hierarchy orient --role planner` lists any that are still unread.
4. A roster entry for the planner whose pid is dead while another session holds the role is reported by the watchdog's component-liveness row, naming both.

## Acceptance Criteria

- [ ] #1 A test: a promotion to the planner tier writes the notice before sending, and a failed send leaves it unread.
- [ ] #2 A test: the planner's next turn shows an unread notice once and marks it read; a second turn shows nothing.
- [ ] #3 A test: `orient` lists unread notices and never cuts them.
- [ ] #4 A test: a dead planner pid in the roster with unread notices raises one watchdog item.
- [ ] #5 No notice is typed into a pane with `tmux send-keys`.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "Why weren't you aware of the decisions and why didn't they get answered right away? what triggers a review from the planner agent?" and, on the proposal, "Okay, file those tasks".
- **Not verified.** That the four notices were typed into a dead pane is inferred from the roster and the documented send path; the first step is to confirm it from the board's logs and say so in the PR.
- **Knowledge store.** `cli-context query "decision automation late-pr alarm planner notice evidence draft"` returned no entries on 2026-12-25.
