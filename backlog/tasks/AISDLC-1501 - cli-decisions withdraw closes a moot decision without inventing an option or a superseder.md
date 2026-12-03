---
id: AISDLC-1501
title: "cli-decisions withdraw closes a moot decision without inventing an option or a superseder"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - decisions
  - feature
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - docs/operations/decision-authority.md
---

## Description

Requested by the ai-sdlc-enterprise planner (pipeline-cli 0.49.0). Two of their decisions have gone moot and have no options. DEC-0004 is a rotation escalation for an executor that no longer exists. DEC-0060 is about Actions billing, which has since been fixed. They can't be closed:

- `resolve` and `answer` need a declared option.
- `supersede` requires `--by DEC-NNNN` (AISDLC-1162). Nothing overruled either decision, so citing an unrelated one would falsify the audit trail.

On main the subcommands are `answer`, `resolve`, `supersede`, `override`, `extend`, `auto-expire` and `promote-expired`. None closes a decision as moot.

**Five-step review (requirements first).**
1. Question: the requirement is "a decision that no longer needs answering can be closed truthfully, with a reason and an actor, and the operator can see that it happened". Making `--by` optional on `supersede` would blur two meanings: overruled by another decision, and moot. A separate verb keeps the audit trail honest.
2. Delete: no new routing, no new state machine beyond one closed state.
3. Simplify: add `cli-decisions withdraw <id> --reason <text> --actor <id>`. It appends one `decision-withdrawn` event. The projection shows the decision as closed (`withdrawn`), and it no longer counts as open in `list`, digests or the dispatch tick. It supports `--file --pr` like `supersede`, including the AISDLC-1388 append path for a decision that is still on its add PR. It refuses an answered, archived, superseded or already-withdrawn decision, and an unknown id.
4. Accelerate: `operator-digest` lists every withdrawal since it was last marked, with the actor and reason. The operator sees each one and can reverse it by re-adding.
5. Automate: none.

## Acceptance Criteria
- [ ] #1 `withdraw <id> --reason --actor` appends a `decision-withdrawn` event. The decision projects as withdrawn and leaves every open list (`list`, `operator-digest` pending section, dispatch tick). Tests cover a decision with options and one with an empty option list.
- [ ] #2 It refuses an answered, archived, superseded or already-withdrawn decision, and an unknown id. Tests cover each.
- [ ] #3 `--file --pr` files the event as `ai-sdlc/file-<dec>-withdrawn-<hhmm>`, and the AISDLC-1388 append path works for a decision still on its add PR. Tests cover both.
- [ ] #4 `operator-digest` lists withdrawals with actor and reason.
- [ ] #5 `docs/operations/decision-authority.md` documents `withdraw` versus `supersede`.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
