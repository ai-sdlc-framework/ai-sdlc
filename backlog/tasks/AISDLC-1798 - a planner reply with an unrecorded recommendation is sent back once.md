---
id: AISDLC-1798
title: 'feat: a planner reply with an unrecorded recommendation is sent back once'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - hierarchy
  - governance
priority: high
dependencies:
  - AISDLC-1774
references:
  - ai-sdlc-plugin/hooks/question-gate.js
  - ai-sdlc-plugin/hooks/lib/question-gate.js
  - ai-sdlc-plugin/.claude-plugin/plugin.json
  - pipeline-cli/src/hierarchy/handoff.ts
  - pipeline-cli/src/hierarchy/handoff.test.ts
  - docs/operations/cli-hierarchy.md
  - docs/operations/decision-authority.md
---

## Description

**Problem.** The planner recommends things in chat and asks for a go it does not need. When the operator does not answer, nothing happens. On 2026-12-26 the operator said that this gap must be closed: no reply does not mean no.

A written rule did not close it. DEC-0692 already let the planner file routine fixes at once, and a planner session still asked for each one the same day. Two places let an ask through without a check:

- `question-gate.js` checks questions sent with `AskUserQuestion`. An ask written as text in a reply passes no check.
- `handoff note --kind asked` accepts any ask. It does not record why only the operator can answer it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator should see only what the operator alone can do; the rest needs an outcome, not a question. 2. Deleted: asks for class (a) and (b) items. 3. Simplified: the ledger and the decision classes that exist are used; no new store. 4. Accelerated: the item is handled in the turn that raises it. 5. Automated: last, one check at the end of the turn, because the written rule alone failed.

- **Reason on an ask.** `handoff note --kind asked` needs `--operator-only <legal|money|credentials|identity|outward-post>`. Without it the command refuses and names the other ways: do or file a class (a) item, or open a decision with a timebox for class (b). Asks already in the ledger stay readable.
- **End of turn.** A Stop hook, active only in a planner session of the hierarchy, reads the last reply. When the reply recommends an action or asks for a go, and neither names a task, decision or pull request for it nor follows a ledger entry of the same turn, the hook sends the reply back once with the three ways above.
- **Bounds.** It sends back at most once per turn, never when the turn already continues because of a Stop hook, and allows the reply on any error of its own. The phrases it looks for are one list in one file. Each send-back is logged, so false alarms can be counted.

The hook does not file, decide or post anything itself. Class (c) items, posts to other people and an explicit no or hold from the operator work as before.

## Acceptance Criteria

- [ ] #1 `handoff note --kind asked` without a valid `--operator-only` value is refused with the three ways named; with one it is recorded and shown with its reason (tests).
- [ ] #2 Ledger entries written before this change still load and print (test).
- [ ] #3 A planner reply that asks for a go and names no task, decision, pull request or ledger entry of the same turn is sent back once (test).
- [ ] #4 A reply whose recommendations all carry an id, a reply without a recommendation, and a session with another role or no role pass (tests).
- [ ] #5 A second Stop in the same turn passes, and an error inside the hook passes (tests).
- [ ] #6 The PR body gives the result of running the phrase list over at least 30 past planner replies: how many it would send back, and how many of those were false alarms.
- [ ] #7 `docs/operations/cli-hierarchy.md` and `docs/operations/decision-authority.md` describe both checks.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-26 in the planner session how to prevent this gap in the future.
- **Related.** AISDLC-1774 (records and reports open proposals), AISDLC-1782 (the written rule), AISDLC-1443 (the question gate), DEC-0692 (the planner files routine fixes at once).
- **Control.** Tightening: two checks are added and none is removed. What the planner may decide is not widened.
