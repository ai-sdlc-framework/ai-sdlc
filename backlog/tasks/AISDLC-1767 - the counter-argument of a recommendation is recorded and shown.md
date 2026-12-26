---
id: AISDLC-1767
title: 'feat(pipeline-cli): the counter-argument of a recommendation is recorded and shown on the Decisions screen'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - decisions
  - desktop-app
priority: high
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/cli/decisions-evidence.test.ts
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/decisions/decision-record.ts
  - pipeline-cli/src/decisions/event-log.ts
  - pipeline-cli/src/decisions/projection.ts
  - pipeline-cli/src/decisions/decision-support-surface.ts
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/views.test.tsx
  - ai-sdlc-plugin/skills/decision-rubric/SKILL.md
  - docs/operations/decision-authority.md
---

## Description

**Problem.** On 2026-12-25 the operator opened the researched RFC questions on the Decisions screen and asked where the counter-arguments were. Each stored draft has one, but the reader has to find it in the middle of the "Recommendation" paragraph under "What this is about".

**Cause 1, no field.** `evidence attach` records a recommended option and a reason in the `research-recommendation` event. It has no place for the case against the recommendation, so it stays inside the draft text.

**Cause 2, an empty row.** The research block of `DecisionsView.tsx` has an "Against it" row. It reads only `status.evaluation.stageC.counterArguments`, which `stage-c.ts` always writes as an empty list. The row therefore never appears for a real decision.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a person who sees only the reason for a recommendation cannot weigh it, and the rubric already demands the counter-argument, so the rule stands. 2. Deleted: nothing is parsed out of draft text, because the drafts word it in different ways. 3. Simplified: one text field beside the reason, shown in the row that exists. 4. Accelerated: the operator reads the case against next to the recommendation without opening the draft. 5. Automated: the research command refuses without it, so no prompt has to remind an agent.

- **Research command.** `evidence attach` gets `--counter-argument "<text>"`. It is required with `--recommend` and refused without it. The `research-recommendation` event stores it.
- **Other commands.** `add` and `escalate` accept the same flag as optional, and the opening event stores it. It stays optional there because machine callers open records without a rubric.
- **Old records.** The field is optional when events are read. A record without it projects as today.
- **It belongs to its recommendation.** The projection keeps the counter-argument that came with the recommendation it shows. When the recommendation of the opening event stands, a counter-argument from a later `evidence attach` for another option is not shown against it.
- **Screen.** The "Against it" row shows the recorded counter-argument, directly under "Why". Without one it falls back to the Stage C list, and with neither the row is absent. The draft stays readable in full under "What this is about".
- **Terminal.** `cli-decisions show` prints it in the counter-arguments section that exists.
- **Prompts and docs.** The decision-rubric skill and `docs/operations/decision-authority.md` show the flag wherever they show `--recommend` or `--recommended`.

**Not in this task.** The planner adds the counter-arguments to the open RFC records with the new command after this lands. Closed decisions are not changed. No decision is answered.

## Acceptance Criteria

- [ ] #1 `evidence attach --recommend` without `--counter-argument`, or with a blank one, exits non-zero and writes no event; `--counter-argument` without `--recommend` is refused too (tests).
- [ ] #2 `evidence attach` with `--recommend`, `--reason` and `--counter-argument` stores the text in the event, and the projected decision carries it (test); it also survives `--file --pr` (test).
- [ ] #3 `add` and `escalate` store the text when the flag is given and work as today without it (tests).
- [ ] #4 A log of old events without the field projects to the same decisions as before the change (test).
- [ ] #5 A counter-argument recorded for an option other than the recommendation shown is not shown against that recommendation (test).
- [ ] #6 The Decisions screen shows the recorded text in the "Against it" row under "Why", falls back to the Stage C list, and leaves the row out when there is neither (tests).
- [ ] #7 `cli-decisions show` prints the recorded counter-argument (test).
- [ ] #8 The decision-rubric skill and `docs/operations/decision-authority.md` show the flag.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator request in the planner session, 2026-12-25; the operator approved filing this task.
- **Related.** AISDLC-1765 (options and recommendation through `evidence attach`), AISDLC-1661 (`evidence attach`), AISDLC-1744 (`--structure`), AISDLC-1764, AISDLC-1745 and AISDLC-1746 (same screen).
- **Knowledge store.** `cli-context query "counter-argument decision recommendation Decisions screen"` returned no entries on 2026-12-25.
