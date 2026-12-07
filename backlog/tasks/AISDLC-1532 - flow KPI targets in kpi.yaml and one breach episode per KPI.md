---
id: AISDLC-1532
title: "flow KPI targets in .ai-sdlc/kpi.yaml, a one-time seed command, and one breach episode per KPI (RFC-0063, phase 2)"
status: To Do
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - decisions
  - flow-kpi
  - phase-2
dependencies:
  - AISDLC-1531
references:
  - spec/rfcs/RFC-0063-flow-kpis-and-agent-accountability.md
  - pipeline-cli/src/kpi/pr-throughput.ts
  - pipeline-cli/src/cli/kpi.ts
  - pipeline-cli/src/hierarchy/webhook-health.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/cli/decisions.ts
  - docs/operations/kpi.md
---

## Description

RFC-0063 phase 2, "Target and episode": committed targets, breach detection on the tick, and one shared episode record per breached KPI.

**Targets file.** `.ai-sdlc/kpi.yaml` holds, per KPI, `target`, `window`, `owner` and `breachAfter` (how long the KPI must stay past target before an episode opens). This task adds the schema, the loader and the seed command; it does not commit a `kpi.yaml` for this repository (the operator runs the seed).

**Seed command (OQ-2, option d).** `cli-kpi seed-targets` writes the file once from the last 30 days: `time-to-land` p90 at twice the measured p90; `open-task-prs` and oldest age at twice their measured peaks (from the history file of AISDLC-1531); `landing-ratio` fixed at 1.0; `closed-unmerged` at 0. With fewer than 20 landed task PRs in the 30 days it writes fixed defaults (`time-to-land` p90 under 24 h, `landing-ratio` at least 1.0). It refuses to overwrite an existing file. Nothing re-derives a target afterwards; changing one is a committed edit. With no `kpi.yaml`, no episode opens and `cli-kpi status` says targets are not set.

**What is a breach (OQ-6).** `time-to-land` past its target, `open-task-prs` or the oldest age past target, or `landing-ratio` below 1.0, each for `breachAfter`. PRs landed per day never breaches. The ratio rule ("below 1.0") is implemented here; today it is prose in `docs/operations/kpi.md` only.

**Episode (OQ-4).** A breach opens one decision record with scope `kpi:<name>`, carrying the KPI series, the target and the PRs that drive it (for example the five oldest open task PRs and the state each is in). There is one open record per KPI. Before opening, the checkout fetches and looks for an open record with that scope on `origin/main` and on the `ai-sdlc/decisions-sync` branch, and reuses it. When a fetch shows two open episodes for one KPI, the newer is closed as a duplicate of the older. The episode closes automatically when the KPI is within target for one window, recording the recovery time. Follow the open/close shape of the webhook-health episode code.

**No KPI blocks work (Goal 5).** A breach never refuses a claim, a merge or a push.

Out of scope: waking the dispatch model, cause and mitigation fields, acknowledgement window, digest section and status line (AISDLC-1533); mitigations (AISDLC-1534).

## Context

No knowledge entries matched (`cli-context query "kpi time to land breach episode operator-dispatch model"`). Source: RFC-0063 (flow KPIs with accountable owners), all six Open Questions resolved by the operator on 2026-12-07 (PR #3345) and Signed Off in PR #3347; the resolutions this task implements are restated above.

## Acceptance Criteria
- [ ] #1 A `kpi.yaml` schema and loader exist; an invalid file is reported with the failing key and opens no episode (tests).
- [ ] #2 `cli-kpi seed-targets` writes twice the 30-day p90 and peaks, the fixed ratio and closed-unmerged targets, and the fixed defaults under 20 landed task PRs; it refuses to overwrite an existing file (tests).
- [ ] #3 No code path rewrites a target after the seed (test or grep check recorded in the PR).
- [ ] #4 A KPI past target for `breachAfter` opens exactly one decision record with scope `kpi:<name>` carrying series, target and driving PRs; a KPI past target for less than `breachAfter` opens none; landings per day never opens one (tests).
- [ ] #5 An open record with the same scope on `origin/main` or `ai-sdlc/decisions-sync` is reused; with two open records for one KPI the newer is closed as a duplicate of the older (tests).
- [ ] #6 The episode closes when the KPI is within target for one window and records the recovery time; a later breach opens a new episode linked as a reopen (tests).
- [ ] #7 With no `kpi.yaml` nothing opens and `cli-kpi status` says targets are not set; with an open episode no claim, merge or push is refused (tests).
- [ ] #8 `docs/operations/kpi.md` documents the file, the seed command, the breach rules and the episode record.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
