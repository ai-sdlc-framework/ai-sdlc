# KPIs

Shared KPI page. Sections are refreshed by CLI commands; do not hand-edit the marked blocks.

## PRs closed unmerged (waste)

Every PR that ends closed instead of merged carried a filing, CI runs and operator attention that produced nothing. **The target is zero.** Metric `prs-closed-unmerged` (AISDLC-831) is emitted by `cli-quality-corpus aggregate` (7-day window; one `gh pr list --state all` call per run) with the total, per-cause counts, the per-ISO-week counts, and the PR numbers and task ids listed. Cause: `re-filed` (a later open or merged PR names the same task id), `superseded` or `withdrawn` (label or title says so), else `unknown`. The dispatch tick carries `closedUnmerged: <n>` in its result and progress line for the current drain window, from the same classifier (`pipeline-cli/src/kpi/closed-unmerged.ts`). A re-file is visible the same day: name the avoidable cause and file the fix at once.

## Flow KPIs (RFC-0063, AISDLC-1531)

Registry: `pipeline-cli/src/kpi/registry.ts` lists the v1 KPIs with definition, direction and default owner: `time-to-land` (task PR opened to merged, p50/p90, rolling 7 days), `open-task-prs` (open unmerged task PRs and the oldest age), `landing-ratio` (landed / opened per day, rolling 3 days), `rework-rounds` (head changes per landed PR, p90), `time-blocked` (time in DIRTY, BEHIND, waiting on CI, waiting on review) and `closed-unmerged` (7 days; owner planner). All others are owned by operator-dispatch. PRs landed per day is reported and cannot breach.

### Tick computation

Each checkout computes every number from GitHub; nothing is committed or shared. On each dispatch tick that reads GitHub, `refreshFlowKpis` (`pipeline-cli/src/kpi/flow.ts`) reads the cached open-PR snapshot (`<board>/pr-snapshot.json`) and the all-state PR list the tick already reads, and writes `<board>/kpi-flow.json`. It makes no extra gh call and adds no throttle, sleep, spacing or cap; its reads appear in the `gh calls last hour` status line. A quota hit is escalated under DEC-0433.

GitHub has no event for mergeability changes, so `rework-rounds` (head-sha changes seen between snapshots) and `time-blocked` are computed from what this checkout observed (`<board>/kpi-observations.json`) and are marked "per checkout" in every output.

### Time to land per stage (AISDLC-1847)

`cli-kpi status` splits the time of the task PRs merged in the KPI window (opened to merged) into stages, with the median, 90th percentile, total and share of each (text, and `timeToLand.stages` in JSON). The stages of one PR add up to its time, so the stage totals add up to the total time. The percentiles of the stages do not add up to the percentile of the total.

| Stage (JSON key) | Time |
| --- | --- |
| work in progress (`work`) | draft time with a session on the task, or with a timed command or gate of the task running |
| waiting for a verify slot (`verify-wait`) | draft time inside a `wait verify-slot` span of the task in the timing log |
| nobody working (`idle`) | draft time between two snapshots where the first showed no session on the task |
| waiting for a repair (`repair-wait`) | ready time between two snapshots where the first showed a failed gate and no session on the task |
| repair work (`repair`) | ready time between two snapshots where the first showed a session on the task, after a failed gate and before the gate passed again |
| ready until merged (`ready`) | the rest of the time from the first snapshot that showed the PR ready to the merge; a PR put back to draft starts it again |
| unknown (`unknown`) | time that no record covers; it is never counted in another stage |

Where two records overlap, a verify wait outranks work, and work outranks nobody working. "CI time" (`ci`) is the time observed with a check pending inside ready until merged; it is part of that stage and not added again.

**Which PRs the stages cover.** Only landed PRs with a stage record; the output counts the others (`noRecord`), and they change no share. The time-to-land percentiles count every landed PR.

**Failed gate.** The newest `ai-sdlc/pr-ready` row of the head failed and is not still going (without row times, any failed row and none going); a repository without that check uses all its checks. Two ready snapshots more than 30 minutes apart count as ready until merged.

**Window.** The tick reads the newest 300 PRs and `status` the newest 2000. A list that fills its limit is labelled `7d, of PRs opened since <time>` (`timeToLand.since`).

**Session on the task.** A running executor of the task in the roster (`<board>/hierarchy.json`), or a claim (`<board>/inflight/<task>.state.json`) with a heartbeat at most 30 minutes old.

**What is unknown.** The time before the first snapshot of a PR; the time between the last draft snapshot and the first ready one; a gap of more than 30 minutes between two draft snapshots that no timing span covers; and the whole life of a PR this checkout never saw. Like `time-blocked`, the stages are per checkout. The tick records them in `<board>/kpi-observations.json` from the snapshot, board and timing log it can already read, with no gh call.

A new `kpi:time-to-land` record names the measured stage with the largest share and its value, and says when unknown time is larger.

### History file

Per snapshot refresh the tick appends one sample (`at`, `count`, `oldestAgeMs`) of `open-task-prs` to `<board>/open-task-pr-history.jsonl`. Samples older than 30 days are pruned, so a 30-day peak can be read from it.

### `cli-kpi status`

`node pipeline-cli/bin/cli-kpi.mjs status [--format text|json] [--board-dir <dir>]` prints every KPI with its current value and window. `pr-throughput` is unchanged.

## Targets and breach episodes (RFC-0063 phase 2, AISDLC-1532)

### The targets file

`.ai-sdlc/kpi.yaml` is committed. Schema: [`kpi-config.v1.schema.json`](../../spec/schemas/kpi-config.v1.schema.json). Loader: `pipeline-cli/src/kpi/targets.ts`.

```yaml
apiVersion: ai-sdlc.io/v1alpha1
kind: KpiConfig
metadata:
  name: kpi
spec:
  time-to-land: { target: 5.6, window: 7d, owner: operator-dispatch, breachAfter: 24h } # p90 hours
  open-task-prs:
    target: { count: 12, oldestAgeHours: 96 }
    window: 24h
    owner: operator-dispatch
    breachAfter: 24h
  landing-ratio: { target: 1, window: 3d, owner: operator-dispatch, breachAfter: 48h }
  closed-unmerged: { target: 0, window: 7d, owner: planner, breachAfter: 24h }
```

| Field | Meaning |
|---|---|
| `target` | The limit of the KPI: p90 hours, `{count, oldestAgeHours}`, or the ratio floor. |
| `window` | How long the KPI must stay within target before its episode closes. It does not change how the KPI is measured. |
| `owner` | `operator-dispatch` or `planner`. |
| `breachAfter` | How long the KPI must stay past target before an episode opens. |
| `acknowledgeWithin` | Optional, default `4h`. How long after an episode opens its owner has to record a cause and mitigations. |

Durations are `<n>m`, `<n>h` or `<n>d`. A KPI that is not listed has no target. An invalid file is reported with the failing key (tick progress line once per distinct error, and `cli-kpi status`) and no episode is evaluated.

### Seeding

`node pipeline-cli/bin/cli-kpi.mjs seed-targets [--dir <dir>] [--board-dir <dir>]` writes the file once, from one `gh pr list --state all` call. Review and commit the result. It refuses to overwrite an existing file, and nothing re-derives a target afterwards: changing one is a committed edit.

- `time-to-land`: twice the p90 of task PRs merged in the last 30 days.
- `open-task-prs`: twice the 30-day peaks of count and oldest age, from `open-task-pr-history.jsonl`. With no peak in the history no target is written. The command prints how many days the samples cover.
- `landing-ratio` 1.0 and `closed-unmerged` 0, fixed.
- Fewer than 20 landed task PRs in the 30 days: `time-to-land` 24 h, `landing-ratio` 1.0, `closed-unmerged` 0, and no `open-task-prs` target.

With no `kpi.yaml` no episode opens and `cli-kpi status` says targets are not set.

### What is a breach

| KPI | Past target when |
|---|---|
| `time-to-land` | the 7-day p90 is above `target` |
| `open-task-prs` | the open count is above `target.count`, or the oldest age above `target.oldestAgeHours` |
| `landing-ratio` | landed / opened task PRs over the rolling 3 days is below `target` (1.0 when seeded) |

PRs landed per day never breaches. `closed-unmerged` carries a target but opens no episode. A reading with no data (no landed PRs for the p90, no opened PRs for the ratio) moves neither timer. The tick evaluates only when it read the PR list. Timers are per checkout (`<board>/kpi-breach.json`), counted from the first reading on one side of the target with no reading on the other side since.

### The episode record

A breach that lasts `breachAfter` opens one decision record (`pipeline-cli/src/kpi/episode.ts`): scope `kpi:<name>`, operational route, not parked. The body holds the target, a series of readings (one per hour, at most 48) and the driving PRs: the five oldest open task PRs with their state (DIRTY, BEHIND, CI, REVIEW or DRAFT) and, for `time-to-land`, the five slowest landed ones and the largest stage.

- One open record per KPI. Before opening, the tick fetches and reads `origin/main` and `ai-sdlc/decisions-sync` and reuses an open record. If the fetch fails it opens nothing and retries.
- When two records are open for one KPI, the newer is closed (`superseded`) as a duplicate of the older.
- Within target for `window`, the record is answered with option `recovered`; the rationale holds the recovery time and the hours since the episode opened.
- A later breach opens a new record whose `contextRef` and body name the closed one as a reopen.
- Closing a record by hand (any answer, including `mitigate`, a supersede or a withdrawal) does not end the breach. No new record opens until the checkout has read the KPI within target after that closure and the KPI then stays past target for `breachAfter` again.
- No KPI blocks work: an episode never refuses a claim, a merge or a push, and sets no hold.

### Accountability (RFC-0063 phase 3, AISDLC-1533)

The owner of a breached KPI answers for it. For the flow KPIs the owner is `operator-dispatch`, a session with a model; the tick, sweep and reconcile stay code.

**Wake rule.** The dispatch model is prompted for exactly two reasons: an episode opens or reopens, and an episode is still unacknowledged when its acknowledgement window ends. No fixed-cadence review, and no prompt for a PR routed to the planner. The tick returns these as `kpiWakes`; the hooks module (`kpiWakePrompts`) submits one prompt per wake with `$.prompt.submit`. The prompt carries the reading, the target, the driving PRs and the record command. A scheduler tick holds its wakes in `kpi-breach.json` for the next host tick.

**Acknowledgement.** Within `acknowledgeWithin` the owner records a cause and the mitigations taken or queued:

```
node pipeline-cli/bin/cli-decisions.mjs kpi-ack <DEC-id> --cause <cause> [--cause-text "<text>"] --mitigation "<text>" [--mitigation "..."]
```

The cause is one of:

| Cause | Meaning |
|---|---|
| `ci` | CI red or slow |
| `review-backlog` | Review backlog |
| `rebase-churn` | Rebase churn |
| `executor-capacity` | Executor capacity |
| `external-dependency` | External dependency |
| `task-too-large` | Task too large |
| `other` | Anything else; `--cause-text` is required |

An unknown cause, `other` without text, no mitigation, an unknown id and a decision that is not a KPI episode are refused. The command appends a `kpi-acknowledged` event to the episode and persists it; the event time is the acknowledgement time, so time to acknowledge is measured from the episode opening. It changes no lifecycle. Carrying out a mitigation is separate work.

**Escalation to the operator.** Code sends these through the notification channel of the gap watchdog (a desktop notification, plus the webhook when `AI_SDLC_WATCHDOG_WEBHOOK_URL` is set), once each, without the model: an episode with no acknowledgement when its window ends (the model is also woken once more then), and an episode that is the third reopen of one KPI in 7 days. No GitHub issue is posted per episode.

**Operator surfaces.** `cli-hierarchy status` prints one `KPI` line per breached KPI (one with an open episode) and none when nothing is breached. The operator digest has a "KPI episodes" section, omitted when there are none, listing episodes open now or opened or closed since the last digest with cause, mitigations, time to acknowledge and time to recover (open to close, only for an episode that recovered), then per-owner totals: episodes opened, median time to acknowledge, median time to recover, reopen count.

### Per-PR flow alarms (AISDLC-1594)

The aggregate KPIs cannot see one PR wasting a run. On a tick that read GitHub, `runPrAlarmTick` (`pipeline-cli/src/kpi/pr-alarms.ts`) checks each open task PR in the cached `pr-snapshot.json` and opens one decision record per condition, scope `kpi-alarm:<cause>`, so it can be answered like an episode. Each fires once (keys in `<board-dir>/kpi-alarms.json`, per checkout). The cause is from a fixed list:

| Cause | Raised when |
| --- | --- |
| `late-pr` | an open task PR is older than the `time-to-land` target; the record gives age, time in DIRTY, BEHIND, CI and REVIEW, and the board events that overlap the PR's life (below) |
| `push-before-verdict` | the "Review verdict (code PRs)" check is running while `refs/ai-sdlc/verdicts/<head>` is missing on origin and no carry-forward applies; it names the push when a source is known |
| `duplicate-gate-run` | the rollup shows two runs of one check on one head; a finished run whose only non-skipped job is `Detect Changes` (draft) is not counted, and exactly two `pull_request` runs both created within 60 s of a `ready_for_review` event raise nothing; the record names each run id, its event and what can be told about its action. A failed `gh run list` waits for a later tick (below) |

#### Duplicate runs: an unreadable run list (AISDLC-1892)

Without the run list neither the all-skipped check nor the push and ready pair can be made, so one failed `gh run list` raises nothing. The next tick reads the runs again, and a good read is judged as usual and ends the wait. Only when the reads have failed for 60 minutes is the alarm raised, with the text "Event and action not read". The time of the first failure is kept per PR, head and workflow in `<board-dir>/kpi-alarms.json`. A PR that leaves the open list during the wait raises nothing.

#### Late PRs: three cases (AISDLC-1750)

A `late-pr` record lists what the board knows happened while the PR was open, each with its times, when it is raised and again when it is closed or routed:

| Event | Source |
| --- | --- |
| `main-red` | the red intervals the reconcile pass records in `<board>/main-health.json` |
| `board-hold` | `<board>/hold-events.jsonl` and a hold still set |
| `executor-limit-0` | `<board>/executor-limit.json`, written when the spawn cap reaches 0 (with the input that limited it) and when it lifts |
| `restart` | the machine booted after the PR opened (only the latest boot is known) |
| `task-verdict` | the task's failed verdict in `done/` or `failed/`, or an escalation file |

The first two interval logs start with this change, so an earlier red main or limit is not listed. A draft PR says so, because a draft is credited no blocked state.

1. **Merged.** The tick answers the record `dismiss`, with the merge time and the PR's age at merge. No session is involved; the merge record is the evidence. The decision gate's ledger rule for a model's answer is unchanged.
2. **Open and explained.** A listed event is still going on, or ended less than one target period ago. The record stays a log entry: it has no tier, so no session is asked, and `cli-decisions list --route` and the planner's orientation leave it out.
3. **Open and unexplained.** No event is listed, or one target period has passed since the last one ended. The record is routed once to its owner (`operational` for operator-dispatch, `design` for the planner), who answers `mitigate` or `dismiss` as before.

The operator digest counts opened alarms by cause and, under "Self-closed late-pr alarms by cause", the records the tick dismissed, by the kind of event listed (`none listed` when there was none).

The tick adds no gh call per PR: one `git ls-remote` per candidate head and, only for a head whose rollup shows two runs of one check, one `gh run list --commit <sha>`. No throttle is added. The per-cause counts appear in the tick progress line (`kpi alarms by cause`) and in the operator digest ("KPI alarms by cause").

**Time blocked.** An interval between two snapshots is credited to the state at its end when that is DIRTY or BEHIND, else to the state at its start. `UNKNOWN` mergeability (GitHub computes it lazily after the base moves) is credited to no state, never to CI or REVIEW. The last interval is credited when a PR leaves the open list.

With the Decision Catalog turned off (`AI_SDLC_DECISION_CATALOG=off`) no episode is evaluated.

## PR throughput

Command: `node pipeline-cli/bin/cli-kpi.mjs pr-throughput [--since <date>] [--days N] [--json] [--no-write]` (AISDLC-877). One `gh pr list --state all` call, cached per UTC day in `.ai-sdlc/kpi/` (reruns inside a day make no API call). No model calls. The `pr-throughput` page refresh is a manual run (the flow KPIs below are computed on the dispatch tick); it is not wired into `main-health-monitor.yml` because a daily page-refresh commit does not fit the record-PR fast lane. The command prints one summary line suitable for the operator digest.

### Metric definitions

- **Class** (by head branch): task (`ai-sdlc/aisdlc-N*`), record (`ai-sdlc/file-*`, `ai-sdlc/decisions-sync*`, `chore/sync-tasks*`, `release-please--*`, `rfc-*`, `audit-*`), dependency (`dependabot/*`), other.
- **Opened**: PRs created that UTC day. **Landed**: PRs merged that UTC day. **Closed unmerged**: PRs closed without merge that UTC day.
- **Ratio**: landed / opened, for all PRs and for task PRs only. Record PRs are about 58% of volume, so the task ratio is the signal.
- **Task latency**: open-to-land time (hours) for task PRs landed that day; median, p90 (nearest rank) and max.

### Backlog growing signal

A landed/opened ratio below 1.0 for two consecutive days means PR production is outpacing merges: the backlog is growing. The breach rule that acts on the ratio is under "What is a breach" above.

<!-- pr-throughput:begin -->
Run the command to populate this table.
<!-- pr-throughput:end -->
