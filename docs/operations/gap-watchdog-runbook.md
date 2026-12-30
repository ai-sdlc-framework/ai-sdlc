# Gap watchdog runbook

For the person who runs a repository. The gap watchdog is specified in RFC-0064 (workflow gap watchdog). This page says what it does today, what reaches you, and what to do. The command reference is [`cli-hierarchy.md`](cli-hierarchy.md) (section `watchdog`); where this page and the code differ, the code wins and this page is wrong.

## 1. What it is and how to see that it runs

The watchdog is a job of the operating system, not a session. It has no model and uses no subscription quota. There is one per repository. Every 30 seconds it runs `cli-hierarchy watchdog run --board-dir <absolute board dir>`, compares the hand-offs of the dispatch workflow with a declared table (`pipeline-cli/src/hierarchy/handoff-table.ts`), makes the repairs of a closed list, and writes what is still pending. `cli-hierarchy up` installs and loads it; a bare `down` unloads and removes it.

| What | Where |
| --- | --- |
| launchd label | `com.ai-sdlc.watchdog.<board dir name>-<hash of its absolute path>` |
| Plist | `~/Library/LaunchAgents/<label>.plist` |
| Job log | `<board>/watchdog-job.log` |
| Latest report | `<board>/watchdog-report.json` |
| One line per run | `<board>/watchdog.jsonl` |

To check it:

- `cli-hierarchy status` prints `watchdog: report <age>s old, <n> open gap(s)` and one line per open gap. `status --check` exits non-zero while a gap is open.
- `watchdog stale` in `status` means the plist is installed but the report is missing or older than 90 seconds (three runs). Look at `watchdog-job.log` and run `launchctl list | grep com.ai-sdlc.watchdog`.
- `ai-sdlc doctor` (check `watchdog-job`) warns when a repository with a hierarchy has no installed job or no loaded job. A job that was never installed is otherwise silent.
- `watchdog slow` in `status` means more than half of the last 20 runs took over 5 seconds (`status --json`: `watchdogSlowRuns`).
- `watchdog.jsonl` is trimmed once it passes 4 MB: the last 2 MB stay, and so do the older repair and restart records a later run still looks up. A run reads only the last 4 MB.
- The last error quoted on a `failed-verdict` item is read from the logs when the item first appears and then carried over from the previous report.
- A run takes `<board>/watchdog.lock`. A run that finds it held logs `overlap` to `watchdog.jsonl`.

## 2. The hand-off table

Eighteen rows. The outcome says what the watchdog does with a gap in the row.

| Row | Outcome | Limit | Where the limit comes from |
| --- | --- | --- | --- |
| `brief-to-queue` | repair (`fallback-tick`) | 90 s | three missed host ticks; no limit existed, override allowed |
| `queue-to-claim` | repair (none attached) | 30 min | `stallAfterMinutes`, board `config.json`, else code default |
| `claim-to-verdict` | repair (`requeue-claim`) | 90 s | three missed ticks; override allowed |
| `verdict-to-dispatch` | repair (none attached) | 90 s | three missed ticks; override allowed |
| `failed-verdict` | escalation | 60 min | waits on a person; override allowed |
| `pr-to-merge` | report | 6 h | `AGING_WINDOW_MS` |
| `pr-held-for-planner` | escalation | 60 min | `stuckAfterMinutes`, board `config.json`, else code default |
| `merge-to-landed` | repair (none attached) | 6 h | `AGING_WINDOW_MS` |
| `control-line` | repair (`retry-control-line`) | 90 s | three missed ticks; override allowed |
| `escalation-to-answer` | escalation | 60 min | waits on a person; override allowed |
| `decision-at-operator` | escalation | 60 min | waits on a person (the same default as `escalation-to-answer`); no override |
| `decision-to-research` | report | 30 min | open planner-tier decision with no research run and no ledger ([what it counts](cli-hierarchy.md#decisions-waiting-for-research-aisdlc-1754)); override allowed |
| `worktree-to-removal` | repair (none attached) | 6 h | `hierarchy.worktrees.noPrGraceMs` in `.ai-sdlc/pr-lifecycle.yaml`, else code default |
| `component-liveness` | repair (`rebuild-forwarder`) | 90 s | three host ticks |
| `disk-growth` | report | 0 s | a crossed size in `disk-report.json` is the gap |
| `host-warning` | report, once | 0 s | an open warning of the control service ([warnings and thresholds](cli-hierarchy.md#host-warnings-aisdlc-1739)) |
| `staged-trial` | report | 0 s | 10 staged runs in a row without a finalized verdict ([staged review trial](cli-hierarchy.md)) |
| `unfiled-task` | report, at most once a day | 3 days | `PROPOSAL_LIMIT_SECONDS`; a task the planner proposed and neither filed nor dropped |

A row with a limit keeps it where it is read today. The rows with no limit before the watchdog (`brief-to-queue`, `claim-to-verdict`, `verdict-to-dispatch`, `failed-verdict`, `control-line`, `escalation-to-answer`) and `decision-to-research` can be overridden in seconds in `.ai-sdlc/pr-lifecycle.yaml`:

```yaml
spec:
  watchdog:
    limitSeconds:
      escalation-to-answer: 7200
```

The block is optional and the committed file does not carry it. It is read from the working-tree copy, not from `origin/main`, because the watchdog runs outside any pull request. Any other row id in the block is not an override: change the source named in the table instead.

## 3. The three outcomes

- **Repair.** The watchdog acts alone, from the closed catalogue below, and records the attempt.
- **Report.** The watchdog queues one message for the running planner, which carries `[watchdog-report <id>]`. The planner's hooks module writes a receipt when it forwards the message to the model; a message with no receipt after the row's limit shows in `status` as `watchdog delivery unconfirmed`. The same open gap is sent again every 60 minutes.
- **Escalation.** The item waits on a person. The planner is told, and when the planner has not acted past the limit, or is not running, the gap goes to you on the channel in section 4.

**The closed repair catalogue** (`REPAIR_IDS` in `watchdog-repairs.ts`, pinned by a test):

| Repair | What it does |
| --- | --- |
| `fallback-tick` | Fires the scheduler tick on any pending hand-off, so a brief with an empty queue is picked up. |
| `requeue-claim` | Moves a claim whose executor is gone (dead pid, or no heartbeat and no roster session) back to the queue, records it as a success when its branch already has an open or merged PR, or drops it when `done/` already records the task. A silent but live executor is reported, not requeued. |
| `rebuild-forwarder` | Runs the existing webhook repair on the forwarder agent. |
| `retry-control-line` | Sends a `reenter` control line again, once the reconcile lock is free. |

**Board hold.** `requeue-claim` does not run while the board is held, whoever set the hold (`cli-hierarchy hold`, the canary, the budget pacer). The other three run under a hold; detection and reports go on. A requeue skipped for a hold is recorded as `skipped` with `holdReason`.

A `requeue-claim` whose PR lookup fails is recorded as `skipped` and asked again on a later run. A repair that fails is retried on the next run at most three times in a row; then the open-gap line says it needs a person. Every attempt is a `repairAttempt` line in `watchdog.jsonl`.

**Restarts on evidence.** Separately from the catalogue, the watchdog restarts one component whose liveness row is bad: the dispatch host, the reconcile scheduler, or the webhook receiver (rules in `watchdog-restarts.ts`). It never restarts the planner or an executor, never reports `judgment` DOWN as a restart, never restarts a busy session, and restarts a component at most once per 30 minutes. A component still bad after two restarts is an escalation.

**Adding a repair needs a decision record.** Without one the change is refused: add the id to `REPAIR_IDS`, the actuator to `watchdog-actuators.ts`, the row's `repairId` in `handoff-table.ts`, and update the pinned list in `watchdog-repairs.test.ts` in one change. Authority for this is in [`decision-authority.md`](decision-authority.md). A gap you find by hand that no row covers becomes a row, not an ad-hoc fix.

## 4. What reaches you

When the planner itself has not dealt with a gap, the watchdog raises it on a channel above the planner: a desktop notification always, plus a post to a chat webhook when one is configured. Both carry the same one-line message. There are no severity levels and nothing is posted to GitHub.

It carries: an escalation-outcome row held by the planner, whose planner is not running, or that is past its limit; and a delivery to the planner that stayed `unconfirmed`. A gap whose outcome is `report` or `repair` is never sent here. An open item is sent again every 60 minutes until it closes. The send record is `<board>/watchdog-channel.json`.

**A decision at the operator tier (`decision-at-operator`, AISDLC-1567).** One item per open decision whose current tier is the operator, whether the timebox promoted it or someone routed it by hand or at filing. The item id is the decision id and the notice carries its summary. Past its 60 minute limit it goes out on this channel, and again every 60 minutes until the decision is answered or routed elsewhere. It needs no planner session, no app and no control service. To see a pending item: `cli-hierarchy status` (the `decision-at-operator` row), or `cli-decisions list` for open decisions at the operator tier.

**Setting the webhook.** The URL is a secret. Put it in the environment of the shell that runs `cli-hierarchy up`:

```bash
AI_SDLC_WATCHDOG_WEBHOOK_URL='https://...' cli-hierarchy up
```

`up` writes it into the `EnvironmentVariables` of the user-local plist (mode 0600, outside the repository). It is never written to a committed file, the report, `watchdog.jsonl`, a log or an error text. Only HTTPS is accepted; anything else is dropped with a line that does not echo it. A later `up` without the variable rewrites the plist without the webhook, so set it every time you run `up`.

**A failed send.** The desktop notification fires whether or not the post succeeded. Each result is appended to `watchdog.jsonl` as `channel: [{key, desktop, webhook, error?}]`, and `status` prints `watchdog channel: last failed send <time> (<item>): <error>`. A send that reached neither channel is retried on the next run.

## 5. Holding a PR that is expected to wait

```bash
cli-hierarchy pr-hold <pr> --reason <text> --until 2026-12-20
cli-hierarchy pr-hold <pr> --until <date>     # new date on a held PR
cli-hierarchy pr-hold <pr> --clear
```

`--until` takes an ISO date (end of that day, UTC) or date-time. A value that does not parse or is in the past exits 2 and changes nothing. The date is stored as `holdUntil` in `.ai-sdlc/dispatch/landing/<pr>.json`. Until the date passes the watchdog does not report the PR. After it, or with no date, the PR is reported like any other gap (60 minutes by default).

**The date does not lift the hold.** A held PR that becomes ready stays unmerged until someone runs `pr-hold <pr> --clear`. When a PR with a future date is green and clean, the run's line in `watchdog.jsonl` carries `heldReady: [{pr, holdUntil}]`.

## 6. The daily restart stopgap

`cli-hierarchy scheduled-restart install` installs a launchd job that runs `restart --all --include-planner` on a schedule read from `spec.hierarchy.scheduledRestart` in `.ai-sdlc/pr-lifecycle.yaml`. With no key, nothing is installed. The RFC chose 05:00 local; the committed file in this repository does not carry the key today, so check `scheduled-restart show` before assuming it runs. Its log is `<board>/scheduled-restart.log`.

It was a stopgap, until restarts on evidence (section 3) exist. They have shipped, but the job stays until a planner or operator decision removes it. When that decision lands: `cli-hierarchy scheduled-restart remove`, then delete the `scheduledRestart` key from the yaml so it is not reinstalled. Do not remove it on your own judgment.

## 7. What to watch for

Each resolution of RFC-0064 carries a Check. This is what to observe and what it would falsify.

| Resolution | Watch | Falsified when |
| --- | --- | --- |
| Watchdog job every 30 s | `watchdog.jsonl` run durations and `overlap` lines | a run takes over 5 seconds, or one is still going when the next starts |
| Daily `restart --all` | `scheduled-restart.log` | a scheduled restart stops a running task or loses unrecorded state |
| Repair list and RFC-0063 mitigation list stay separate | actions added to either list | a mitigation is added that is already a repair or undoes one |
| Desktop notification alone | whether you see notifications within the hour when away | you report not seeing them in time (then configure the webhook) |
| Restart in a quiet window | `scheduled-restart.log` busy and timed-out entries | busy executors are waited for, or a wait times out, on three or more days in a week |
| Limit per row by rule | gaps in `watchdog.jsonl` that close with no repair before the next run | more than five in a week |
| `pr-hold --until` | `heldReady` in `watchdog.jsonl` | twice in 30 days a PR held with a date was ready and waited on the label |
| Planner loop driven by the report | gaps found by hand that no row covers | twice in 30 days |
| One watchdog per repository | a report from one board only explained by another project's board | twice in 30 days |

## 8. A platform without launchd

`up` installs nothing and prints the line to schedule, for example `<node> <cli-hierarchy.mjs> watchdog run --board-dir /absolute/path/to/.ai-sdlc/dispatch`. Run it every 30 seconds from a systemd timer, cron (which has one-minute granularity, so wrap it in a loop of two runs 30 seconds apart) or a shell loop. The board directory must be absolute: a missing or relative value exits 2. Because no plist exists there, `watchdog stale` and the `doctor` check do not apply; check `watchdog-report.json` age yourself. The webhook variable must be in the environment of whatever runs the line. Until it is scheduled there is no watchdog, only the dispatch tick.
