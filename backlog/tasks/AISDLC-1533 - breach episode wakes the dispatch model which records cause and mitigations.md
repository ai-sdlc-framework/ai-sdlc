---
id: AISDLC-1533
title: "a breach episode wakes the dispatch model, which records cause and mitigations; digest section and status line (RFC-0063, phase 3)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - ai-sdlc-plugin
  - hierarchy
  - decisions
  - flow-kpi
  - phase-3
dependencies:
  - AISDLC-1532
  - AISDLC-1528
references:
  - spec/rfcs/RFC-0063-flow-kpis-and-agent-accountability.md
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/commands/operator-dispatch.md
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/decisions/operator-digest.ts
  - pipeline-cli/src/cli/decisions.ts
  - docs/operations/cli-hierarchy.md
  - docs/operations/kpi.md
---

## Description

RFC-0063 phase 3, "Accountability": the owner of a breached KPI answers for it. The owner of the flow KPIs is operator-dispatch, which has a model again (DEC-0469). The tick, sweep and reconcile stay deterministic code in the hooks module.

**Wake (OQ-1, option a).** The dispatch model is prompted only when a breach episode opens or reopens, and once more if the episode is still unacknowledged when its acknowledgement window ends. No fixed-cadence review, and no prompt for PRs routed to the planner. Code opens the episode and attaches the numbers and the driving PRs; the model writes the cause and the mitigations. The model stays `sonnet`.

**Gap to close first.** Nothing lets the hooks module prompt the dispatch model today: the module has no prompt-submit port, and `commands/operator-dispatch.md` says "model-less host". This task adds the way for the dispatch hooks module to submit one prompt to its own session per wake, and rewrites the command file to describe the role: code runs the loop, the model diagnoses a breach and records the episode. If the harness gives a hooks module no way to submit a prompt to its own session, stop and report that in the verdict notes with what was tried; do not substitute pane typing or a polling loop.

**Acknowledgement.** Within the acknowledgement window (a `kpi.yaml` key with a default) the owner records a **cause** from a fixed list (CI red or slow, review backlog, rebase churn, executor capacity, external dependency, task too large, other with text) and the **mitigations** taken or queued, through a `cli-decisions` path that appends to the episode record. Time to acknowledge is recorded.

**Escalation.** An episode with no acknowledgement in its window, or one that reopens three times in 7 days, goes to the operator through the notification channel of AISDLC-1528. Code sends it; the model is not involved.

**Operator surface (OQ-5, option a).** `cli-hierarchy status` prints one `KPI` line per breached KPI. The operator digest gets a new "KPI episodes" section listing episodes open and closed since the last digest with cause, mitigations, time to acknowledge and time to recover, plus per-owner totals: episodes opened, median time to acknowledge, median time to recover, reopen count. No GitHub issue is posted per episode.

Out of scope: carrying out mitigations (AISDLC-1534).

## Context

No knowledge entries matched (`cli-context query "kpi time to land breach episode operator-dispatch model"`). Source: RFC-0063 (flow KPIs with accountable owners), all six Open Questions resolved by the operator on 2026-12-07 (PR #3345) and Signed Off in PR #3347; the resolutions this task implements are restated above.

## Acceptance Criteria
- [ ] #1 The dispatch hooks module submits one prompt to the dispatch session when an episode opens or reopens, and one more when the acknowledgement window ends unacknowledged; no other event prompts the model (tests over the module's decision function).
- [ ] #2 `ai-sdlc-plugin/commands/operator-dispatch.md` describes the role with a model pinned to `sonnet`, no longer says "model-less", and tells the model what to record for an episode.
- [ ] #3 A `cli-decisions` path records cause (from the fixed list; "other" requires text) and mitigations on the episode and stamps the acknowledgement time; an unknown cause is refused (tests).
- [ ] #4 An unacknowledged episode at window end, and an episode reopened three times in 7 days, are sent to the operator through the AISDLC-1528 channel exactly once each (tests).
- [ ] #5 `cli-hierarchy status` prints one `KPI` line per breached KPI and none when nothing is breached (tests).
- [ ] #6 The operator digest has a "KPI episodes" section with open and closed episodes, cause, mitigations, time to acknowledge, time to recover and the per-owner totals; it is omitted when there are no episodes (tests).
- [ ] #7 `docs/operations/cli-hierarchy.md` and `docs/operations/kpi.md` document the wake rule, the cause list, the acknowledgement window, the escalation and the two operator surfaces.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
