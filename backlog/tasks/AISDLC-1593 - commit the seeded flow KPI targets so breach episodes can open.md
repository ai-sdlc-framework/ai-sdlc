---
id: AISDLC-1593
title: 'Commit the seeded flow KPI targets so breach episodes can open'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - chore
  - kpi
  - config
dependencies: []
references:
  - pipeline-cli/src/kpi/targets.ts
  - docs/operations/kpi.md
creates:
  - .ai-sdlc/kpi.yaml
priority: high
---

## Description

**Fault (found 2026-12-13, operator review of AISDLC-1564 / PR #3532).** The flow KPIs of RFC-0063 are computed on every dispatch tick (`.ai-sdlc/dispatch/kpi-flow.json`), but `.ai-sdlc/kpi.yaml` was never seeded or committed. `docs/operations/kpi.md:68`: "With no `kpi.yaml` no episode opens and `cli-kpi status` says targets are not set." So no flow KPI has ever been able to breach, and no owner has ever been told of a slow drain.

**Operator instruction (2026-12-13, planner session):** seed the KPI targets. The planner may not edit `.ai-sdlc/` configuration, so this task commits the file.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** Breach episodes need targets; the targets file is the documented, committed source (`docs/operations/kpi.md:31`). Stands.
2. **Deleted.** Nothing.
3. **Simplified.** Run the existing command once; no code change.
4. **Accelerated.** Episodes start opening on the next tick after the merge.
5. **Automated.** Already automated by `cli-kpi seed-targets`; this is the one manual run the docs ask for.

**Required behaviour.**

- Run `node pipeline-cli/bin/cli-kpi.mjs seed-targets --board-dir <main checkout>/.ai-sdlc/dispatch` from the worktree, so the open-task-PR history file of the live board is read. Commit the written `.ai-sdlc/kpi.yaml` unchanged.
- The planner's preview run on 2026-12-13 (311 landed task PRs in 30 days, 64 history samples over 6 days) wrote: time-to-land 4.07 h (7d, breachAfter 24h); open-task-prs count 8 and oldestAgeHours 139.71 (24h, breachAfter 24h); landing-ratio 1 (3d, 48h); closed-unmerged 0 (7d, 24h). If the worktree run differs, commit the worktree output and put both sets in the PR body.
- Do not tighten or loosen a target by hand in this PR; a target change is a separate committed edit (docs/operations/kpi.md).

## Context

Knowledge store: `cli-context query "flow KPI breach episode per PR"` returned no entries. Related: RFC-0063 (flow KPIs, phases 1 to 3), AISDLC-1531 (flow computation), AISDLC-1532 (targets loader), AISDLC-1533 (breach episodes). Per-PR alarms that these aggregate targets cannot give are filed separately (AISDLC-1594).

## Acceptance Criteria

- [ ] #1 `.ai-sdlc/kpi.yaml` is committed, written by `cli-kpi seed-targets`, and validates against `spec/schemas/kpi-config.v1.schema.json`.
- [ ] #2 `node pipeline-cli/bin/cli-kpi.mjs status` run in the worktree prints the targets instead of "targets: not set"; its output is in the PR body.
- [ ] #3 The PR body lists the seeded values and the number of landed PRs and history samples they came from.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
