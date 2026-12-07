# KPIs

Shared KPI page. Sections are refreshed by CLI commands; do not hand-edit the marked blocks.

## PRs closed unmerged (waste)

Every PR that ends closed instead of merged carried a filing, CI runs and operator attention that produced nothing. **The target is zero.** Metric `prs-closed-unmerged` (AISDLC-831) is emitted by `cli-quality-corpus aggregate` (7-day window; one `gh pr list --state all` call per run) with the total, per-cause counts, the per-ISO-week counts, and the PR numbers and task ids listed. Cause: `re-filed` (a later open or merged PR names the same task id), `superseded` or `withdrawn` (label or title says so), else `unknown`. The dispatch tick carries `closedUnmerged: <n>` in its result and progress line for the current drain window, from the same classifier (`pipeline-cli/src/kpi/closed-unmerged.ts`). A re-file is visible the same day: name the avoidable cause and file the fix at once.

## Flow KPIs (RFC-0063, AISDLC-1531)

Registry: `pipeline-cli/src/kpi/registry.ts` lists the v1 KPIs with definition, direction and default owner: `time-to-land` (task PR opened to merged, p50/p90, rolling 7 days), `open-task-prs` (open unmerged task PRs and the oldest age), `landing-ratio` (landed / opened per day, rolling 3 days), `rework-rounds` (head changes per landed PR, p90), `time-blocked` (time in DIRTY, BEHIND, waiting on CI, waiting on review) and `closed-unmerged` (7 days; owner planner). All others are owned by operator-dispatch. PRs landed per day is reported and cannot breach.

### Tick computation

Each checkout computes every number from GitHub; nothing is committed or shared. On each dispatch tick that reads GitHub, `refreshFlowKpis` (`pipeline-cli/src/kpi/flow.ts`) reads the cached open-PR snapshot (`<board>/pr-snapshot.json`) and the all-state PR list the tick already reads, and writes `<board>/kpi-flow.json`. It makes no extra gh call and adds no throttle, sleep, spacing or cap; its reads appear in the `gh calls last hour` status line. A quota hit is escalated under DEC-0433.

GitHub has no event for mergeability changes, so `rework-rounds` (head-sha changes seen between snapshots) and `time-blocked` are computed from what this checkout observed (`<board>/kpi-observations.json`) and are marked "per checkout" in every output.

### History file

Per snapshot refresh the tick appends one sample (`at`, `count`, `oldestAgeMs`) of `open-task-prs` to `<board>/open-task-pr-history.jsonl`. Samples older than 30 days are pruned, so a 30-day peak can be read from it.

### `cli-kpi status`

`node pipeline-cli/bin/cli-kpi.mjs status [--format text|json] [--board-dir <dir>]` prints every KPI with its current value and window. `pr-throughput` is unchanged.

## PR throughput

Command: `node pipeline-cli/bin/cli-kpi.mjs pr-throughput [--since <date>] [--days N] [--json] [--no-write]` (AISDLC-877). One `gh pr list --state all` call, cached per UTC day in `.ai-sdlc/kpi/` (reruns inside a day make no API call). No model calls. The `pr-throughput` page refresh is a manual run (the flow KPIs below are computed on the dispatch tick); it is not wired into `main-health-monitor.yml` because a daily page-refresh commit does not fit the record-PR fast lane. The command prints one summary line suitable for the operator digest.

### Metric definitions

- **Class** (by head branch): task (`ai-sdlc/aisdlc-N*`), record (`ai-sdlc/file-*`, `ai-sdlc/decisions-sync*`, `chore/sync-tasks*`, `release-please--*`, `rfc-*`, `audit-*`), dependency (`dependabot/*`), other.
- **Opened**: PRs created that UTC day. **Landed**: PRs merged that UTC day. **Closed unmerged**: PRs closed without merge that UTC day.
- **Ratio**: landed / opened, for all PRs and for task PRs only. Record PRs are about 58% of volume, so the task ratio is the signal.
- **Task latency**: open-to-land time (hours) for task PRs landed that day; median, p90 (nearest rank) and max.

### Backlog growing signal

A landed/opened ratio below 1.0 for two consecutive days means PR production is outpacing merges: the backlog is growing.

<!-- pr-throughput:begin -->
Run the command to populate this table.
<!-- pr-throughput:end -->
