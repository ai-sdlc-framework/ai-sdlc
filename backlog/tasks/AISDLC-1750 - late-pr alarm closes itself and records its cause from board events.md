---
id: AISDLC-1750
title: 'feat(pipeline-cli): a late-pr alarm records its cause from board events and closes when the PR merges'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - kpi
  - decisions
  - session-hierarchy
priority: medium
dependencies: []
references:
  - pipeline-cli/src/kpi/pr-alarms.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/decisions/operator-digest.ts
  - docs/operations/kpi.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a PR that is open too long must be noticed (`late-pr`, docs/operations/kpi.md); that stands. That every such alarm waits for a session to choose `mitigate` or `dismiss` does not: on 2026-12-25 four alarms (DEC-0650 to DEC-0653) each needed a draft, a research agent and an answer PR, and all four answers were lookups. 2. Deleted: the wait for an answer in the common cases. 3. Simplified: the tick that raises the alarm also resolves it. 4. Accelerated: no model call for a merged PR. 5. Automated: cause and closing are computed.

**Change.**

1. **Closes itself.** When the PR of an open `kpi-alarm:late-pr` record has merged, the dispatch tick answers the record `dismiss` with a rationale naming the merge time and the PR's age at merge. No session is involved.
2. **Computed cause.** When the alarm is raised, and again when it is closed, the record's body lists what the board knows happened while the PR was open, each with its times: main red (`main-health.json`), a board hold, an executor limit of 0 and its reason, a machine restart (boot time later than the PR's opening), the task's failed or escalated verdict. A draft PR says so, because a draft is credited no blocked state.
3. **Raised to a session only when it is still unexplained.** The record is routed to its owner for an answer only if the PR is still open one target period after the last listed event ended, or if no event is listed. Otherwise it stays a log entry that the operator digest counts.
4. `mitigate` and `dismiss` stay as options for the routed case. Evidence for the automatic `dismiss` is the merge record; the decision gate's ledger rule for a model's answer is unchanged.
5. `docs/operations/kpi.md` describes the three cases.

## Acceptance Criteria

- [ ] #1 A test: an open late-pr record whose PR merged is answered `dismiss` by the tick, once, with the merge time.
- [ ] #2 A test: the body lists a red-main interval, an executor limit of 0 and a restart that overlap the PR's life, and none that do not.
- [ ] #3 A test: an explained alarm is not routed; an alarm still open one target period after its last event, or with no event, is routed once.
- [ ] #4 Replayed on the board state of 2026-12-25, DEC-0653's case closes itself and the other three are not routed while the executor limit is 0; the PR body shows the replay.
- [ ] #5 The operator digest counts self-closed alarms by cause.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "isn't this mostly a deterministic workflow process couldn't we automate the majority of it?" and, on the proposal, "Okay, file those tasks".
- **Records.** DEC-0650 to DEC-0653 and their ledgers under `.ai-sdlc/decisions/evidence/` are the worked examples.
- **Knowledge store.** `cli-context query "decision automation late-pr alarm planner notice evidence draft"` returned no entries on 2026-12-25.
