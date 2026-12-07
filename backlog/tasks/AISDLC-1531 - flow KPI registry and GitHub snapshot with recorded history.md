---
id: AISDLC-1531
title: "flow KPI registry and GitHub snapshot, with open-task-PR history and a status command (RFC-0063, phase 1)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - flow-kpi
  - phase-1
dependencies: []
references:
  - spec/rfcs/RFC-0063-flow-kpis-and-agent-accountability.md
  - pipeline-cli/src/kpi/pr-throughput.ts
  - pipeline-cli/src/kpi/closed-unmerged.ts
  - pipeline-cli/src/cli/kpi.ts
  - pipeline-cli/src/hierarchy/pr-snapshot.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/status.ts
  - docs/operations/kpi.md
---

## Description

RFC-0063 phase 1, "Measure": compute the flow KPIs from GitHub on the dispatch tick, with no targets and no episodes yet. This gives the baseline the later phases need.

**Registry.** One module lists the v1 KPIs with id, definition, direction and default owner: `time-to-land` (task PR opened to merged, p50 and p90 over a rolling 7 days), `open-task-prs` (open unmerged task PRs now, and the age of the oldest), `landing-ratio` (landed / opened per day, 3-day rolling), `rework-rounds` (force-pushes per landed PR, p90), `time-blocked` (time per state: DIRTY, BEHIND, waiting on CI, waiting on review), `closed-unmerged` (count in the window; owner planner). Every other KPI is owned by operator-dispatch. PRs landed per day is reported and is not a KPI that can breach (OQ-6).

**Source (OQ-4).** Each checkout computes every number from GitHub; nothing is committed or shared, and the numbers agree because the source is the same. Local landing history may add detail and never changes a KPI value. The tick reads landed task PRs (today only `cli-kpi` reads them) through the existing cached PR snapshot, so the extra reads appear in the `gh calls last hour` status line. No throttle, sleep, spacing or cap is added against GitHub quota; a quota hit is escalated under DEC-0433.

**GitHub-only check (OQ-4 Check).** GitHub's timeline has force-push, draft/ready and review events, and check runs have start and end times, but it has no event for mergeability changes. Where `time-blocked` (DIRTY, BEHIND) or `rework-rounds` cannot be computed from GitHub alone, that KPI is computed from what this checkout observed and is marked "per checkout" in every output.

**History (OQ-2 gap).** Nothing records `open-task-prs` or the oldest age over time. The tick appends one sample per snapshot refresh to a file under the dispatch board directory (count, oldest age, timestamp), kept for at least 30 days, so the phase 2 seed command can read a 30-day peak.

**Surface.** `cli-kpi status` prints every KPI with its current value and window (and `--format json`). `cli-kpi pr-throughput` keeps working unchanged. The rolling windows are implemented here; `pr-throughput.ts` has none today.

Out of scope: targets, `.ai-sdlc/kpi.yaml`, breach detection, episodes, the `KPI` line in `cli-hierarchy status` (phase 2 and 3 tasks).

## Context

No knowledge entries matched (`cli-context query "kpi time to land breach episode operator-dispatch model"`). Source: RFC-0063 (flow KPIs with accountable owners), all six Open Questions resolved by the operator on 2026-12-07 (PR #3345) and Signed Off in PR #3347; the resolutions this task implements are restated above.

## Acceptance Criteria
- [ ] #1 A registry module exports the six KPIs with definition, direction and default owner; a test pins the list.
- [ ] #2 `time-to-land` p50/p90 over 7 days, `landing-ratio` over 3 days, `open-task-prs` with oldest age and `closed-unmerged` are computed from GitHub data only (tests with fixture PR lists; two fixtures with different local state give the same values).
- [ ] #3 `rework-rounds` and `time-blocked` are computed; any part not derivable from GitHub is marked "per checkout" in the text and JSON output (test).
- [ ] #4 The dispatch tick refreshes the KPI values from the cached PR snapshot and appends an `open-task-prs` sample (count, oldest age, time) to a history file under the board directory; samples older than the retention are pruned (tests).
- [ ] #5 `cli-kpi status` prints all KPIs in text and JSON; `cli-kpi pr-throughput` output is unchanged (tests).
- [ ] #6 No throttle, sleep, spacing or cap against GitHub is added; the reads are counted in the existing gh-call record (test or documented check).
- [ ] #7 `docs/operations/kpi.md` describes the registry, the tick computation, the history file and `cli-kpi status`, and no longer says the numbers are a manual run only.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
