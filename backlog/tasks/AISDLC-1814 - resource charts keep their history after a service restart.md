---
id: AISDLC-1814
title: 'fix(control-service): resource charts keep their history after a service restart'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - control-service
  - desktop-app
priority: medium
dependencies: []
references:
  - control-service/src/resource-history.ts
  - control-service/src/sampler.ts
  - desktop-app/src/views/resources/model.ts
  - desktop-app/src/views/resources/ResourceChart.tsx
---

## Description

**Problem.** The 1 hour charts in Resources are mostly an empty shaded area. In the operator screenshot of 2026-12-27 about 65 percent of each chart had no data.

**Cause.** `readResources` in `control-service/src/resource-history.ts` never reads the log for the 1 hour range and uses only the samples in memory. A restart of the service empties that memory, and the service restarts itself on each new build. The samples are in the log for 14 days.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the data exists, so the chart must show it. 2. Deleted: nothing. 3. Simplified: fill the memory once from the log at start, in place of a log read on each refresh. 4. Accelerated: nothing. 5. Automated: nothing.

- At start, the service fills the sample memory from the last hour of its log. A missing or broken log leaves the memory empty and the service still starts.
- When data covers only part of the range because sampling began later, start the time axis at the first sample and label that start. A gap between two samples stays shaded, because it shows that the service was down.
- Give each chart its lowest and highest y value as labels. Fit the y range to the data where a zero base flattens the line, for example Disk free, and keep a configured limit visible.

## Acceptance Criteria

- [ ] #1 After a restart, the 1 hour chart shows the samples from before the restart (test).
- [ ] #2 A missing, empty or damaged log does not stop the service (test).
- [ ] #3 The log is read once at start, not on each 1 hour refresh (test).
- [ ] #4 With 20 minutes of data in total, the line fills the chart width and the axis start is labelled (test).
- [ ] #5 A gap between two samples is still shaded (test).
- [ ] #6 Each chart shows its y range, and a configured limit stays visible (test).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator feedback in the planner session, 2026-12-27, with screenshots.
- **Knowledge store.** `cli-context query` returned no entries for this topic on 2026-12-27.
- **Control.** Display and a read of the existing log. It weakens no check.
