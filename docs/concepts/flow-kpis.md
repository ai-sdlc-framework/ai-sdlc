---
title: "Flow KPIs"
description: "Targets with an accountable owner for how fast work lands, instead of hard limits that stop it."
---

A hard limit on open pull requests hides a flow problem behind a stall: work stops, and nobody is asked why the queue grew. RFC-0063 replaces such limits with a small set of measured numbers, a target for each, and an owner who must explain a breach. A breached KPI never refuses a claim, a merge or a push.

> **RFC:** [RFC-0063 — Flow KPIs with accountable owners](https://github.com/ai-sdlc-framework/ai-sdlc/blob/main/spec/rfcs/RFC-0063-flow-kpis-and-agent-accountability.md) · **Status:** Implemented · **Runbook:** [KPIs](https://github.com/ai-sdlc-framework/ai-sdlc/blob/main/docs/operations/kpi.md)

## What is measured

| KPI | What it says | Default owner |
|-----|--------------|---------------|
| `time-to-land` | Hours from opening a task PR to its merge, median and 90th percentile over 7 days | `operator-dispatch` |
| `open-task-prs` | Open task PRs now, and the age of the oldest | `operator-dispatch` |
| `landing-ratio` | PRs landed for each PR opened, over 3 days | `operator-dispatch` |
| `rework-rounds` | Head changes for each landed PR, 90th percentile | `operator-dispatch` |
| `time-blocked` | Time in conflict, behind main, waiting on CI or waiting on review | `operator-dispatch` |
| `closed-unmerged` | PRs closed without a merge in 7 days | `planner` |

The numbers come from GitHub, so two checkouts of one repository agree. `rework-rounds` and `time-blocked` are the exception: GitHub has no event for them, so each checkout reports what it observed and marks the value "per checkout".

## Targets

Targets live in a committed file, `.ai-sdlc/kpi.yaml`. Each KPI has a `target`, a `window`, an `owner` and a `breachAfter`, the time it must stay past its target before anyone is asked. One slow pull request therefore does not open a breach.

## What happens in a breach

1. When a KPI stays past its target for `breachAfter`, the dispatch tick opens one episode in the decision catalog. It names the target, the readings and the pull requests that drive it.
2. The owner records a cause from a fixed list and the mitigations it took or queued. The default time to do so is 4 hours.
3. With no answer in time, or on a third reopen within 7 days, the episode goes to the operator.
4. The episode closes by itself once the KPI has been within target for its window. The recovery time is recorded.

## Where to see it

- `node pipeline-cli/bin/cli-kpi.mjs status` prints every KPI with its value and window, and splits time to land into stages.
- `cli-hierarchy status` prints one line for each KPI with an open episode.
- The operator digest lists the episodes since the last digest, with their cause, mitigations and totals for each owner.
