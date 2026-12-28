---
id: AISDLC-1829
title: 'fix(desktop-app): automatic alarms stand apart from decisions in the app'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
  - decisions
  - decision-map
priority: high
dependencies: []
references:
  - pipeline-cli/src/decisions/decision-graph.ts
  - pipeline-cli/src/decisions/decision-graph.test.ts
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/DecisionsView.module.css
  - desktop-app/src/views/decisions-groups.test.tsx
  - desktop-app/src/views/decision-map-layout.ts
---

## Description

**Problem.** On 2026-12-27 the operator opened the Decisions screen and said there are many open decisions, a lot of them miss research and a lot are missing from the map. The screen showed "Open 10". Two were design questions, both researched and both on the map. The other eight were automatic: one KPI episode (DEC-0702), six late PR alarms (DEC-0706 to DEC-0711) and one session rotation alarm (DEC-0712). They belong to the dispatch session or close by themselves, and no research belongs to them.

**Cause.**

1. The list puts every open record in one "Open" group. The map leaves alarms out (AISDLC-1803), so the two disagree and nothing says why.
2. An alarm row carries the badge "no research", which reads as missing work.
3. `isAlarmScope` in `decision-graph.ts` does not know the scope `kpi:`. A KPI episode is therefore drawn on the map, and it is marked "needs you" once its timebox moves it to the operator tier, while its body names `operator-dispatch` as the owner.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator needs to see what waits for an answer; alarms are worth seeing, but not as decisions. 2. Deleted: the research badge and the "No links recorded yet" line on alarm rows, and the KPI box on the map. 3. Simplified: the list uses the `alarm` mark the graph already returns, so the list and the map follow one rule. 4. Accelerated: the "Open" count is the number of decisions to answer. 5. Automated: nothing new.

- `isAlarmScope` also matches `kpi:`.
- The list shows open alarms in their own group, "Alarms", below "Open" and above "Closed", with its count. It is collapsed at first and opens with the keyboard. One sentence says that these are opened automatically and handled by the dispatch session. The group is not shown when there are none.
- The "Open" count and its list hold only decisions that are not alarms.
- An alarm row shows its state, id, age and summary, with no research badge and no line about links. Opening it shows the same detail as today, and it can still be answered there.
- When the graph cannot be read, or the service is older than contract 1.18.0 and sends no `alarm` mark, all open records stay in "Open" as today.
- Do not change when an alarm is opened, routed or closed.

## Acceptance Criteria

- [ ] #1 A test shows that an open decision with scope `kpi:time-to-land` is marked as an alarm and is not drawn on the map, also at the operator tier.
- [ ] #2 A test shows that alarms of each scope (`kpi:`, `kpi-alarm:`, `session-rotation:`, `webhook-health`) are in the "Alarms" group and not in "Open", and that both counts are right.
- [ ] #3 A test shows that an alarm row has no research badge and no line about links, and that a design decision without research still has its badge.
- [ ] #4 A test shows that an alarm can be opened from the group with the keyboard and that its detail is shown.
- [ ] #5 A test shows that the group is absent with no alarms, and that all open records are in "Open" when the graph cannot be read or sends no `alarm` mark.
- [ ] #6 The PR body has screenshots at 1920x1080, light and dark, with the group closed and open.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-27:** "I see a whole bunch of open decisons a lot of them are missing research, and a lot are missing from the map".
- **Standing requirement, 2026-12-24:** nothing the screen already shows is removed; alarms move to a group of their own.
- **Related.** AISDLC-1803 took alarms off the map, AISDLC-1750 closes a late PR alarm after its merge, AISDLC-1820 stops the watchdog asking for research on a KPI episode.
- **Knowledge store.** `cli-context query` was run on 2026-12-27; no entry is cited.
- **Control.** Alarms stay visible, answerable and routed as before, so no control is weakened.
