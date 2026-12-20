---
id: AISDLC-1668
title: 'fix(kpi): PR alarms raise one decision per key and remember what fired'
status: In Progress
assignee: []
created_date: '2026-12-19'
labels:
  - kpi
  - hierarchy
priority: high
dependencies: []
references:
  - pipeline-cli/src/kpi/pr-alarms.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `runPrAlarmTick` in `pipeline-cli/src/kpi/pr-alarms.ts` (AISDLC-1594) raises each alarm once, as one decision record, keyed `<cause>/<pr>/<sha>/<workflow>` and remembered in `<board>/kpi-alarms.json` (`state.fired`). The requirement stands; the code breaks it twice. 2. Deleted: nothing. 3. Simplified: one decision per key. 4. Accelerated: none. 5. Automated: the open-decision check below.

**What happened on 2026-12-19.** PR #3715 (AISDLC-1650) has two runs of AI-SDLC PR Ready Gate on head 09d10cd2c (runs 49892098047, 49892101670). The dispatch tick opened 14 identical `kpi-alarm:duplicate-gate-run` decisions at 22:55:51.082Z (DEC-0529 to DEC-0542, withdrawn by #3772), then 13 more at 23:25:03.616Z (DEC-0543 to DEC-0555), each routed to the planner as a separate "needs an answer" message.

1. **No de-duplication inside a tick.** `duplicateRuns` groups by workflow and check name, so every job of the gate workflow with two run ids yields a candidate with the same key; `found` is filtered against `state.fired` once, before the loop, so each copy opens its own decision.
2. **Fired state is not kept.** `<board>/kpi-alarms.json` does not exist on the live board (`.ai-sdlc/dispatch/`) after both batches, so the next tick raises the same keys again. Find why `writeState` does not persist (an earlier throw, a different board dir, or a sweep removing the file) and fix it.

**Change.**

1. Collapse candidates by key before opening decisions (one decision per key per tick).
2. Persist `state.fired` reliably, and before opening a decision also skip a key whose decision already exists in the catalog in any lifecycle (open, answered, withdrawn) for the same PR and head, so a lost state file never reopens a withdrawn alarm.

## Acceptance Criteria

- [ ] #1 Test: a PR whose gate workflow has several jobs, each with two run ids on one head, opens exactly one `duplicate-gate-run` decision.
- [ ] #2 Test: a second tick with the same snapshot opens nothing, including when `kpi-alarms.json` is missing but the catalog has the decision (open or withdrawn).
- [ ] #3 The root cause of the missing `kpi-alarms.json` on the live board is named in the PR body and fixed.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "kpi alarm duplicate gate run decision"` on 2026-12-19: no entries.
- **Records.** AISDLC-1594 (per-PR flow alarms), DEC-0528 to DEC-0555, PR #3772.
- **Operator, 2026-12-19:** "just do the action rather than asking me to do the action".
