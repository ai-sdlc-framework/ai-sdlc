# Usage ledger

**Audience:** operators and adopters who want to see what their model calls consume.
**RFC:** [`RFC-0050`](../../spec/rfcs/RFC-0050-usage-ledger-and-model-routing.md) (Usage Ledger and Evidence-Based Model Routing)
**Companion:** [`model-routing.md`](model-routing.md) covers choosing models from this evidence.

The usage ledger answers three questions: what did each model call consume, how much of the plan allotment is left, and what did a task cost. It reads the records your harness already writes. It does not sit in the path of any call.

**Nothing but counts, ids and attribution is stored.** No prompt, no response, no file content and no tool output is ever read into the ledger, written to it or logged by the ingester. A record holds token counts, a model id, a timestamp, an agent role and the attribution fields described below.

Commands in this document are written as `cli-usage`. From a repository checkout, run `node pipeline-cli/bin/cli-usage.mjs` in its place. The examples use synthetic data from a scratch usage directory; your numbers will differ.

---

## Quick start

```bash
cli-usage ingest            # read new transcripts into the ledger
cli-usage report            # totals for everything on record
cli-usage window            # units used in the current windows
cli-usage snapshot --window weekly --used-pct 42   # calibrate against the provider's percentage
```

---

## What is recorded

One record per model call, appended to a monthly file. Each record has:

- the provider message id (used to skip repeats), the request id and the agent id where the harness reports them, the timestamp, the harness, the provider and the exact model id;
- five token counts (plus a reasoning-token subset of output where reported): input, 5-minute cache write, 1-hour cache write, cache read and output;
- the billing pool (`subscription-interactive`, `agent-sdk-credit`, `api-key`, `codex-plan`, `pay-per-token` or `unknown`; `unknown` is used when the transcript does not make the entry point clear, never a guess);
- the session id, the agent role (`main-session` for the main session, or the subagent type such as `ai-sdlc:developer`) and the attribution scope;
- a `breakdownMissing` flag, set when the harness reported only a session total, so the whole total sits in the input count and the split between token classes is unknown.

For calls in a framework repository the record also holds the repository name, the task id when one can be resolved, and the source file and byte offset.

**Never recorded:** prompt text, response text, file content, tool output, the working directory, or anything from a project that is not a framework repository beyond the counts above. A usage-limit notice found in a transcript yields only a timestamp, a session id and a fixed category (`usage-limit` or `rate-limit`); the notice text is not kept.

**One path caveat.** Framework-scope records keep the transcript source path. The harness names transcript directories after the working directory, so that path encodes the project location and your home directory name. The ledger stays on your machine and is never committed, but treat it as revealing where your projects live before you share a copy. Other-scope records omit the path.

## Where the ledger lives

The ledger is machine-level, because a subscription belongs to an account and spans repositories. It is never committed.

| Path | Content |
| --- | --- |
| `~/.ai-sdlc/usage/ledger-YYYY-MM.jsonl` | One file per month of call records |
| `~/.ai-sdlc/usage/cursors.json` | Byte offset reached in each transcript |
| `~/.ai-sdlc/usage/snapshots.jsonl` | Calibration snapshots you recorded |
| `~/.ai-sdlc/usage/limit-events.jsonl` | Limit notices and harness limit observations |
| `~/.ai-sdlc/usage/prices.jsonl` | Price history |
| `~/.ai-sdlc/usage/usage-config.yaml` | Optional machine-level settings |

Set `AI_SDLC_USAGE_DIR` to use another directory. Every `cli-usage` command, the ingestion hook and the orchestrator honour it. The files are JSON lines, so `jq` reads them directly.

## Judgment-layer calls

The judgment layer (RFC-0049) reports its own provider calls: one record per provider response, in shadow and enforce mode, with billing pool `pay-per-token`, agent role `judgment:<judgmentId>` and the task id when the caller has one. A cache hit, an off-mode evaluation and a call that throws or times out (no token counts) write no record. No state, question or answer text is recorded. A failed write never changes the evaluation result.

## Two scopes

Each call has one of two scopes, decided from the working directory the harness recorded.

| Scope | When | What is kept |
| --- | --- | --- |
| `framework` | The working directory is inside a repository whose root has both an `.ai-sdlc/` directory and a `.git` entry | Repository, task id, source file and offset, plus the common fields |
| `other` | Everything else, including a directory with `.ai-sdlc/` but no `.git` | Tokens, model, timestamp, harness, session id and agent role only. Repository, task, working directory and source file are omitted |

Reports show both by default. Narrow them with `--scope framework`, `--scope other` or `--scope all`.

To restrict ingestion to framework repositories, set `AI_SDLC_USAGE_SCOPE=framework-only` in the environment where ingestion runs. Transcripts from other projects are then skipped and counted in the `otherScopeSkipped` field of `cli-usage ingest --json`. That count is per transcript file, not per call: a transcript with five other-scope calls adds one. The Codex ingester honours the same variable, but compares it exactly against the lowercase value `framework-only`, so write it in lowercase (the Claude Code ingester also accepts other letter cases).

## Ingestion

### Claude Code

`cli-usage ingest` reads session and subagent transcripts under the harness's projects directory (`$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`). It keeps a byte offset per file, so each run reads only new lines, and it skips any call whose message id is already in the ledger, so running it twice is harmless.

```console
$ cli-usage ingest --projects-dir ./transcripts
Files scanned:   2
Calls written:   17
Repeats skipped: 0
Errors:          0
Limit events:    0

$ cli-usage ingest --projects-dir ./transcripts
Files scanned:   2
Calls written:   0
Repeats skipped: 0
Errors:          0
Limit events:    0
```

| Flag | Meaning |
| --- | --- |
| `--projects-dir <path>` | Read this directory instead of the harness default |
| `--backfill` | Ignore stored cursors and read every transcript from the start |
| `--max-seconds <n>` | Stop starting new work after `n` seconds (default 30), Codex included |
| `--json` | Print the result as JSON |

### Backfill

`cli-usage ingest --backfill` reads everything still on disk. Calls already in the ledger are skipped, so a backfill adds only what was missed. It is limited by what the harness has kept: transcripts the harness deleted cannot be recovered.

```console
$ cli-usage ingest --projects-dir ./transcripts --backfill --json
{"filesScanned":2,"callsWritten":0,"repeatsSkipped":17,"errors":0,"limitEvents":0,"otherScopeSkipped":0,"replayTranscriptsSkipped":0,"timedOut":false}
```

### Codex

`cli-usage ingest` also reads token counts from Codex session files (`$CODEX_HOME/sessions`, else `~/.codex/sessions`) into the same ledger, in the same run and under the same switches and triggers. Pass `--sessions-dir <path>` to read another directory. The standalone `cli-usage-codex` command is retired.

```console
$ cli-usage ingest --projects-dir ./transcripts --sessions-dir ./codex-sessions
...
Codex sessions scanned: 0
Calls written: 0
Repeats skipped: 0
Invalid records: 0
Limit observations: 0
Errors: 0
```

Re-running writes nothing new: limit observations are deduplicated under the usage lock, so concurrent ingests and backfills never duplicate them. A session that reports only a cumulative total is recorded once its file has been quiet for 15 minutes, so the ledger holds the final total rather than a mid-session figure. A session file over 256 MiB, and any line over 4 MiB, is skipped and counted. Codex reports one cache-write figure with no duration, so every cache write is filed under the five-minute cache-write class. The cursor moves past a corrupt complete line (it cannot become valid later); only a truncated last line is retried.

### Triggers

Ingestion starts itself from three places and can always be run by hand:

1. The plugin's `Stop` and `SessionStart` hooks. The hook starts `cli-usage ingest` as a detached process with a time limit and exits at once. It starts at most one ingest every 20 seconds.
2. The start of each orchestrator tick.
3. On demand, with the commands above.

Ingestion never blocks or slows a session. If the ingester is not installed or cannot write, the hook does nothing and the session is unaffected. The Claude Code ingester is a no-op in a remote sandbox.

To switch ingestion off, set `AI_SDLC_USAGE_INGEST` to `off` (also `0`, `false`, `no` or `disabled`). A switched-off run reports it:

```console
$ AI_SDLC_USAGE_INGEST=off cli-usage ingest --json
{"filesScanned":0,"callsWritten":0,"repeatsSkipped":0,"errors":0,"limitEvents":0,"otherScopeSkipped":0,"replayTranscriptsSkipped":0,"timedOut":false,"disabled":"switched-off"}
```

Transcripts written during a reviewer replay (see [`model-routing.md`](model-routing.md)) are skipped, because the replay records its own usage.

---

## Reports

### `cli-usage report`

Usage grouped by one or more of `model`, `role`, `task`, `repo`, `pool`, `day` and `window`. Repeat `--group-by` to nest groups. Filter with `--since`, `--until` (ISO dates) and `--scope`. Output formats are `text` (default), `json` and `csv`.

```console
$ cli-usage report --group-by model --group-by role
model              role          calls  input  cache_write_5m  cache_write_1h  cache_read  output    units  cost_usd
-----------------  ------------  -----  -----  --------------  --------------  ----------  ------  -------  --------
claude-haiku-4-5   main-session      4  1,460          20,000               0     238,000   3,720   22,953   $0.0689
claude-opus-4-6    main-session      4  1,420          20,000               0     226,000   3,640  112,033   $0.3361
claude-sonnet-4-6  main-session      9  2,380          30,000               0     314,000   6,060  101,580   $0.3047
TOTAL                               17  5,260          70,000               0     778,000  13,420  236,567   $0.7097
Units are weighted tokens. The weights are a proxy for how the provider counts consumption, not a published conversion. Weights derived from the price history (reference model claude-sonnet-4-20250514).
```

Other groupings use the same columns:

```console
$ cli-usage report --scope framework --group-by task --format csv
task,calls,input,cache_write_5m,cache_write_1h,cache_read,output,units,cost_usd,cost_status
DEMO-1,12,4260,60000,0,678000,10920,200566.6666666667,0.6017,priced
TOTAL,12,4260,60000,0,678000,10920,200566.6666666667,0.6017,priced

$ cli-usage report --scope other --group-by repo --group-by task
repo    task    calls  input  cache_write_5m  cache_write_1h  cache_read  output   units  cost_usd
------  ------  -----  -----  --------------  --------------  ----------  ------  ------  --------
(none)  (none)      5  1,000          10,000               0     100,000   2,500  36,000   $0.1080
TOTAL               5  1,000          10,000               0     100,000   2,500  36,000   $0.1080

$ cli-usage report --group-by pool
pool                      calls  input  cache_write_5m  cache_write_1h  cache_read  output    units  cost_usd
------------------------  -----  -----  --------------  --------------  ----------  ------  -------  --------
subscription-interactive     17  5,260          70,000               0     778,000  13,420  236,567   $0.7097
TOTAL                        17  5,260          70,000               0     778,000  13,420  236,567   $0.7097
```

(The `Units are weighted tokens...` line follows every text report; it is left out of the later examples.) The `other` rows show `(none)` for repository and task, because that scope does not keep them.

`--group-by day` buckets by UTC day. `--group-by window` buckets by the windows in your usage config, labelled with each window's start.

`cost_usd` is the API-equivalent cost: what the same tokens would cost at list prices outside the plan. A call is priced with the price row in effect at the call's timestamp, so an old report does not change when a price does. A model with no price is shown as `unpriced` and left out of the cost. It is never priced as a different model.

### `cli-usage window`

Units used in each configured window, the implied allotment (see below) and the projected time to the limit at the current rate.

```console
$ cli-usage window
session window (5h)
  no window is open; no calls in range
  implied allotment: unknown (record one with: cli-usage snapshot)
weekly window (168h)
  window:  2026-09-24T16:28:11.827Z to 2026-10-01T16:28:11.827Z
  used:    236,567 units over 17 calls
  implied allotment: 563,254 units (42.0% used)
  rate:    5,913 units/hour; projected time to the limit 55.2 hours
```

`--format json` gives the same data as JSON.

### `cli-usage task <id>`

Tokens and units for one task, split by role, so the cost of a task is one number. Task ids are resolved for framework scope from the worktree path (`.worktrees/<task-id>`), then the branch name, then the `.active-task` file. A call with no resolvable task is recorded without one.

```console
$ cli-usage task DEMO-1
Task DEMO-1
role               calls  input  cache_write_5m  cache_write_1h  cache_read  output    units  cost_usd
-----------------  -----  -----  --------------  --------------  ----------  ------  -------  --------
ai-sdlc:developer      4  1,600          16,000               0     200,000   4,800   65,600   $0.1968
main-session          12  4,260          60,000               0     678,000  10,920  200,567   $0.6017
TOTAL                 16  5,860          76,000               0     878,000  15,720  266,167   $0.7985
```

It takes `--format text|json|csv`.

### `cli-usage by-task`, `by-role`, `by-day`

Spend per task, per role (planner, operator-dispatch, executor, or the subagent type such as `ai-sdlc:developer`) or per UTC day, with **work** and **polling** spend in separate columns (`work_calls`, `work_usd`, `polling_calls`, `polling_usd`). A call is polling when every tool it invoked is a wait or poll tool (`ScheduleWakeup`, `Monitor`, `TaskOutput`, `TaskList`, `CronList`); any other call is work. Cost is API-equivalent USD over priced calls. Options: `--since` (an ISO date or a relative age such as `7d` or `12h`), `--until`, `--scope` and `--format text|json`. Example: `cli-usage by-task --since 7d`.

The per-session `context` view was removed (AISDLC-1122): its gross session totals were dominated by polling and hid which task or role the spend belonged to. The Stop hook still enforces the role budgets.

Attribution: each record carries `taskId` (worktree path, branch, then the `.active-task` sentinel), `agentRole` (roster tier for a roster session, otherwise `main-session` or the subagent type) and `sessionId`. Every tick starts an ingest over every project directory, parent, worktrees and subagents, reading the most recently written transcripts first so a backlog never starves live sessions under the time limit.

### `cli-usage jit`

The RFC-0053 cache-versus-JIT report. It instruments the trade between context loaded up front (and re-read from the cache every turn) and context injected just in time; it does not assume just-in-time loading is cheaper. It is the evidence for a profile default change under the asymmetric rule.

It reads the per-session load ledgers under `.ai-sdlc/context/sessions/` and the model-call ledger for the same sessions, and prints three sections:

- **Injected tokens by role and moment**: injections and injected tokens per role and injection moment, with the cited share. Pre-marked rows (`CLAUDE.md`, the memory index) are not injections.
- **Per session**: injected tokens, cited share and the session's `cache_read` tokens side by side. The role comes from the session's model calls (`(unknown)` when it has none).
- **Weekly net-token check**: only with `--profiles`. Net tokens are injected plus cache-read tokens per session. For each profile change, the mean per session over the week before is compared with the week after (up to now). A profile whose change raised the mean prints `RAISED NET TOKENS`; it stays `ok` when net tokens fell or held, or when either week has no sessions.

An injection counts as cited when a later reference in the same session names its entry id (the reference time is at or after the load time). Pass references with `--refs <file>`, a JSONL file of `{"sessionId","id","at"}` lines taken from tool calls or decisions; without it the cited share is 0. `--profiles <file>` is JSON: `{"changes":[{"profile","at"}],"sessions":{"<sessionId>":"<profile>"}}`. Other options: `--since`, `--until`, `--scope` and `--format text|json`.

```console
$ cli-usage jit --profiles profiles.json
Injected tokens by role and moment
role      moment         injections  injected_tokens  cited  cited_share
executor  prompt                  1  300              0      0.0%
executor  session-start           1  100              1      100.0%

Per session, injected tokens beside cache-read tokens
session  role      injected_tokens  cited_share  cache_read
s1       executor  400              50.0%        1,500

Weekly net-token check (injected plus cache-read per session, week before versus week after)
profile  changed_at            before     after       flag
jit      2026-09-10T00:00:00Z  1,100 (1)  1,900 (1)   RAISED NET TOKENS
```

---

## Tokens per run and per agent type

A run is one claim of one task ([RFC-0072](../../spec/rfcs/RFC-0072-agent-run-history.md)). `cli-runs` joins ledger rows to the run record each time it is asked; the ledger and its records are not changed, and it does not ingest, so run `cli-usage ingest` first for current figures.

```bash
node pipeline-cli/bin/cli-runs.mjs show <run>              # total of the run and per agent type
node pipeline-cli/bin/cli-runs.mjs list --task AISDLC-123  # total per attempt and for the task
```

Both take `--json`. The figures are token counts per class (input, 5-minute cache write, 1-hour cache write, cache read, output, and their sum). No amount of money is printed.

How a row finds its run:

- A subagent row goes to the run that recorded its agent id.
- Any other row, and a subagent row whose agent id no run recorded, goes to the run of its session id.
- A session or agent that served more than one run is split by the claim times: a row goes to the latest claim at or before its time, and rows from before the first claim go to that first run. No row counts twice.

The agent type is the one in the run record, else the agent role of the ledger row, so the agent types always add up to the total of the run. The task total of `list` covers the attempts listed (`--since` narrows them). Only the ledger months the runs cover are read.

A run with no ledger row shows `not recorded`, never zero. This happens when nothing was ingested yet, when the run has no recorded session or subagent, or when the harness writes no rows under that session id.

## Weighted units

The provider reports plan consumption as a percentage of a window and publishes no conversion from tokens. Reports therefore weigh each call in units. One input token of the reference model is one unit; every other token class and model is weighed against it using the price history in force. Cache reads weigh far less than output, and a larger model weighs more than a smaller one.

**Units are a proxy.** They approximate how the provider counts consumption and are not a published conversion. Every report that shows units says so, and the footer names the weights in use.

Override the weights in the usage config (see [Configuration](#configuration)) if you have better numbers. An override is named in the report footer, for example `overridden: modelFamilies.opus`.

## Allotment tracking

### Snapshots

A snapshot is a calibration point: the percentage the provider shows for a window at a moment you read it.

```console
$ cli-usage snapshot --window weekly --used-pct 42
Recorded weekly snapshot: 236,567 units at 42% implies an allotment of 563,254 units.
```

When the new snapshot's implied allotment differs from the previous one by more than the tolerance, the command prints a second line. In a scratch ledger with a 20% snapshot followed by a 50% snapshot over the same units:

```console
$ cli-usage snapshot --window weekly --used-pct 20 --at 2026-09-29T12:00:00Z
Recorded weekly snapshot: 68,000 units at 20% implies an allotment of 340,000 units.
$ cli-usage snapshot --window weekly --used-pct 50
Recorded weekly snapshot: 68,000 units at 50% implies an allotment of 136,000 units.
Probable allotment change: -60.0% against the previous snapshot.
```

`--window` is the name of a window in your config (`session` and `weekly` by default). `--used-pct` is above 0 and at most 100. `--at <time>` records an earlier observation. The command divides the units consumed in that window by the percentage to get an implied allotment. A snapshot taken when the window held no calls cannot be calibrated and is not recorded.

### Reading the allotment series

```console
$ cli-usage allotment
window  time                      used_pct  units    implied_allotment  change  note
weekly  2026-09-30T20:28:25.000Z  30.0      117,113  390,378            -
weekly  2026-10-01T16:28:10.993Z  42.0      236,567  563,254            44.3%   probable allotment change
Change tolerance 25%, compared only when the model mix is similar.
Units are weighted tokens. The weights are a proxy for how the provider counts consumption, not a published conversion.
```

Each row is one snapshot with its implied allotment. When two snapshots of one window differ by more than the tolerance (25% by default) and their model mixes overlap enough (80% by default), the later row is flagged as a probable allotment change. Snapshots with very different model mixes are not compared. Use `--window <name>` for one window and `--format json` for JSON. The series is the record of how your allotment has moved over time.

The more snapshots you record, at varied points in the window, the more useful the series. Where a harness writes limit information into its session data, the ingester records it as a snapshot automatically.

### Limit events

Limit notices found in transcripts are written to `limit-events.jsonl` (created when the first event is recorded) with a timestamp, a session id and a category (`usage-limit` or `rate-limit`). The ingest summary counts them in `Limit events`, and the operator TUI usage pane shows the most recent one. There is no separate `cli-usage` view for them; read the file with `jq`:

```bash
f="${AI_SDLC_USAGE_DIR:-$HOME/.ai-sdlc/usage}/limit-events.jsonl"
[ -f "$f" ] && jq . "$f"
```

The file does not exist until the first event, so the guard keeps the command quiet on a machine that has seen none.

---

## Price feed

Prices come from public sources rather than a hand-kept table. `cli-usage prices refresh` contacts two third-party aggregators:

- the OpenRouter public models endpoint, `https://openrouter.ai/api/v1/models`;
- the LiteLLM price file, `https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`, read from the `main` branch of a GitHub repository (an unpinned branch, so its content can change at any time).

Neither is a provider's own price list. Fetched prices are treated as untrusted input: they are validated, and they are held rather than used when sources disagree or a price jumps (see the rules below). They are still important, because the prices feed the weights behind units, scorecards and the allotment math.

| Command | What it does |
| --- | --- |
| `cli-usage prices refresh` | Fetch public price sources and append changed prices to the history |
| `cli-usage prices list` | Show the price in force per model, its source and age, and any held row |
| `cli-usage prices confirm <model>` | Promote a held price row to active |
| `cli-usage prices set <model> ...` | Write a manual price row, which wins over fetched rows |

```console
$ cli-usage prices refresh
source openrouter: 16 models
source litellm: 14 models
appended=0 held=0 unchanged=16 incomplete=0 rejected=0

$ cli-usage prices list
claude-opus-4-6  in=5 out=25 read=0.5 w5m=6.25 w1h=10  source=anthropic-published-price-list  age=1d
claude-sonnet-4-6  in=3 out=15 read=0.3 w5m=3.75 w1h=6  source=anthropic-published-price-list  age=1d
...
```

Prices are per million tokens. `refresh` is a plain GET of those two public URLs and sends nothing about your repository. The orchestrator also runs it at most once a day, at the start of a tick; there is no setting that turns that daily refresh off, so to avoid this network egress do not run the orchestrator loop, and do not run `prices refresh`. Without a refresh, the last known prices (or manual rows from `prices set`) stay in force, and `prices list` marks them `STALE` after 14 days. `refresh` takes `--source <name>`, `--json`, `--tolerance` (default 0.05) and `--change-factor` (default 3).

A fetched row is rejected if a price is zero, negative or not a number. A row is held, and not used, when two sources disagree by more than the tolerance or a price moves by more than the change factor against the previous row, the last manual or seed row, or the trailing 30-day median of active rows (the hold names which one). A held row shows in `prices list` with the command to confirm it. If every source is unreachable, the last known prices stay in force, and `prices list` marks them `STALE` after 14 days (change with `--stale-days`).

A manual row needs all five prices:

```console
$ cli-usage prices set claude-example-model --input 1 --output 5 --cache-read 0.1 --cache-write-5m 1.25 --cache-write-1h 2
Manual price written for claude-example-model effective 2026-10-01.
```

`--effective-from <date>` sets when the row starts to apply.

---

## Configuration

Settings are optional. `cli-usage` reads the first of these that exists and validates:

1. `usage-config.yaml` in the usage directory (this machine only).
2. `.ai-sdlc/usage-config.yaml` as committed on the base branch (`origin/main`), read with `git show` and never from the working tree, so a branch cannot change its own report settings.
3. The built-in defaults: a 5-hour `session` window (opens at first use) and a 168-hour `weekly` window (trailing).

```yaml
apiVersion: ai-sdlc.io/v1alpha1
kind: UsageConfig
spec:
  plan:
    name: Max 20x
    monthlyPriceUsd: 200
  windows:
    - name: session
      lengthHours: 5
      mode: first-use
    - name: weekly
      lengthHours: 168
      mode: fixed
      anchor: '2026-09-28T09:00:00Z' # your plan's reset time
  weights:
    modelFamilies:
      opus: 5 # multiplier per model family (substring of the model id)
  allotmentTolerance: 0.25
  modelMixSimilarity: 0.8
  scorecardMinTasks: 30
  output:
    noticeTokens: 8000 # tool results above this many estimated tokens draw a notice
  roles: # optional; defaults shown in Role budgets below
    executor:
      turnBudget: 150
  dispatch:
    turnsPerTickBudget: 5 # model turns one dispatch wake-up should need
```

### Role budgets

`spec.roles.<role>.contextBudgetTokens` and `spec.roles.<role>.turnBudget` set when a session of a hierarchy role is over budget. A main session re-reads its whole context on every turn, so the unit of work for the planner is one RFC or one brief, for the dispatch session one brief, and for an executor one task; hand the unit off, then `/clear`. Absent values use these defaults:

| Role | `contextBudgetTokens` | `turnBudget` |
|---|---|---|
| `planner` | 150000 | 300 |
| `operator-dispatch` | 100000 | 200 |
| `executor` | 120000 | 150 |

```yaml
spec:
  roles:
    planner:
      contextBudgetTokens: 150000
      turnBudget: 300
```

The plugin's `Stop` hook (`hooks/context-budget.sh`) applies these budgets at the end of every turn. It reads the tail of the session's own transcript, takes the last call's context size and the turns since the last `/clear`, and when either is over the budget of the session's role it prints a one-line notice (context size, budget, turns since clear, "finish this unit and `/clear`"). Under budget, or for a session whose role cannot be resolved, it prints nothing. The role is resolved from the hierarchy roster, else from the session name (`AI_SDLC_SESSION_NAME`, the hook input's `session_name`, or the name recorded in the transcript). The hook reads the machine-level `usage-config.yaml`, else the base-ref `.ai-sdlc/usage-config.yaml`, else the defaults, never blocks a session and always exits 0. Only the last 8 MB of the transcript is read, so turns older than that are not counted when no `/clear` appears in that tail.

#### Colouring the status-line context segment

The status-line command receives JSON on stdin that carries `session_name` and the context window figures; the hierarchy roster (`cli-hierarchy status`) gives the role of a named session. Pick the role from the name with the same rule as above, then colour the segment by the share of that role's budget: dim below 70 percent, yellow from 70, red from 100.

```bash
#!/bin/bash
# status-line command: context segment coloured against the role budget
in=$(cat)
name=$(jq -r '.session_name // ""' <<<"$in")
tokens=$(jq -r '.context_window.total_input_tokens // 0' <<<"$in")
case "$name" in
  planner*)           budget=150000 ;;
  operator-dispatch*) budget=100000 ;;
  executor*)          budget=120000 ;;
  *)                  budget=0 ;;
esac
colour=0
if [ "$budget" -gt 0 ]; then
  pct=$(( tokens * 100 / budget ))
  if [ "$pct" -ge 100 ]; then colour=31; elif [ "$pct" -ge 70 ]; then colour=33; fi
fi
printf '\033[%sm%sk ctx\033[0m' "$colour" "$(( tokens / 1000 ))"
```

Keep the thresholds in step with `spec.roles` if you override the defaults. If your harness version names the context field differently, read the figure from the same place its default status line does.

Window modes: `first-use` opens at the first call after the previous window ended, `fixed` repeats from an `anchor`, and `trailing` is the last `lengthHours` before now. `weights.tokenClasses` can override the per-class weights (`input`, `cacheWrite5m`, `cacheWrite1h`, `cacheRead`, `output`). The schema is [`usage-config.v1.schema.json`](../../spec/schemas/usage-config.v1.schema.json).

`output.noticeTokens` (default 8000) is read by the PostToolUse hook `collect-tool-sequence.js`: in a planner or operator-dispatch session a tool result larger than that many estimated tokens (four characters per token) returns a one-line notice pointing at an Explore subagent, `tail`/`grep` and the artifacts directory. Developer and executor sessions are exempt, and the hook never blocks. The hook reads the machine-level file, then the base-branch file, with a plain text scan of this one key. Ledger records also carry `toolNames`, the tools a call asked to run, where the transcript provides them, so growth per turn can be attributed to a tool.
`dispatch.turnsPerTickBudget` is the budget for the dispatch session (RFC-0051). `cli-usage scorecard` reports the median and p90 of model turns per dispatch tick against it, and the dispatch loop files one Decision, naming the step that used the most turns, when the median over the last 20 ticks exceeds it.

A config that fails validation is skipped with a warning and the next source is tried. A bad config never stops a report.

---

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `report` shows no rows | Nothing ingested yet, or a different `AI_SDLC_USAGE_DIR` | Run `cli-usage ingest`, and check `echo $AI_SDLC_USAGE_DIR` is the same in every shell and hook |
| `ingest` output has `"disabled":"switched-off"` | `AI_SDLC_USAGE_INGEST` is `off` | Unset it, or set it to something else |
| `ingest` writes nothing in a remote sandbox | The ingester is a no-op there by design | Ingest from the machine that runs the harness |
| Older sessions are missing | A run stopped at its time limit before reaching them | Run `cli-usage ingest --backfill` (or `ingest` again, which continues from the cursors) |
| `Calls written: 0` on every run | Everything is already in the ledger | Nothing to do |
| Calls from one project are missing | `AI_SDLC_USAGE_SCOPE=framework-only` is set and the project root has no `.ai-sdlc/` directory or no `.git` entry | Unset it, or add what is missing if the project should count as framework |
| A call has no task id | The path, branch and `.active-task` file did not name one, or the call is `other` scope (a repository with `.ai-sdlc/` but no `.git` is `other`) | Expected for main-session work outside a task worktree; check the repository root has both |
| `implied allotment: unknown` | No snapshot for that window | `cli-usage snapshot --window <name> --used-pct <n>` |
| `No usage in the weekly window at that time, so it cannot be calibrated.` | The `--at` time is before any recorded call | Use a later time, or ingest older transcripts first |
| `probable allotment change` | Implied allotment moved more than the tolerance with a similar model mix | Check whether your plan or the provider's accounting changed; raise `allotmentTolerance` if it is noise |
| `Ignored the machine-level usage config: ...` | The config failed schema validation | Fix the named field; the base-branch file or defaults apply meanwhile |
| Cost shows `unpriced` for a model | No price row for that model id | `cli-usage prices set <model> ...` or `cli-usage prices refresh` |
| `No held price row for <model>.` | `prices confirm` ran when nothing is held | Run `cli-usage prices list` to see held rows |
| Prices marked `STALE` | No successful refresh within the stale limit | Run `cli-usage prices refresh` and check network access |
| Unit totals look wrong | Units are a proxy and the default weights follow list prices | Set explicit weights in the usage config |

## Related

- [`model-routing.md`](model-routing.md): choosing models from this evidence.
- [`billing-and-cost-optimization.md`](billing-and-cost-optimization.md): billing pools and how to spread work across them.
- [`RFC-0050`](../../spec/rfcs/RFC-0050-usage-ledger-and-model-routing.md): the design and its rationale.

## Ingest spacing and single instance (AISDLC-1191)

The dispatch tick and the Stop hook share one launch stamp (`<usage dir>/.ingest-launch`); a launch within the
interval of the last one is skipped. The interval defaults to 20000 ms and is read from
`AI_SDLC_USAGE_INGEST_INTERVAL_MS`. The ingester also takes an exclusive lock (`<usage dir>/.ingest.lock`, holding
its pid); a second ingester exits 0 without reading files (`disabled: already-running`). A lock whose pid is dead,
or that is older than 5 minutes, is taken over. A run stops at the first file or 256 lines past `--max-seconds`
and saves its cursors.

The limit is one deadline for the Claude Code and Codex phases. The Codex phase does not start when the first
phase timed out or the deadline has passed; otherwise it gets the time left and stops between session files. Both
cases are reported as `codex.timedOut`, not as a failed ingest.
