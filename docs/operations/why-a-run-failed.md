# Why did a run fail?

`cli-logs` shows one task run as a single timeline. It reads files and changes none.

## Steps

1. Start with the errors and warnings of the task:

   ```bash
   node pipeline-cli/bin/cli-logs.mjs --task AISDLC-123 --level warn
   ```

2. Read what led up to the first error. Drop `--level`, or narrow the time with `--since 2h`.
3. A task claimed more than once has one trace id per claim. To see one claim only, take the id from the
   pull request body (`Trace id: ...`) or from a record in `--json` output:

   ```bash
   node pipeline-cli/bin/cli-logs.mjs --trace <32 hex characters>
   ```

4. If the run stalled and logged no error, look at the parts around it:

   | `--component`     | What it shows                                    |
   | ----------------- | ------------------------------------------------ |
   | `hierarchy`       | board events, tick log, `gh` calls               |
   | `pipeline-cli`    | command records and command and gate timings     |
   | `orchestrator`    | orchestrator log and events                      |
   | `control-service` | control service log                              |
   | `desktop`         | the desktop app's log (`desktop-web`, `desktop-rust` for one half) |

The watchdog and `cli-hierarchy orient --role planner` already quote the last errors of a failed task from
the same reader.

To read what the agent itself said and did in that run, see [run history](run-history.md).

## Options

| Option           | Meaning                                                                    |
| ---------------- | -------------------------------------------------------------------------- |
| `--since`        | `30m`, `2h`, `7d` or an ISO time                                           |
| `--level`        | lowest level shown: `debug`, `info`, `warn`, `error`, `fatal`              |
| `--json`         | one JSON object with `records`, `noProject`, `skipped` and `notes`         |
| `--all-projects` | also records of other repositories and records that name none              |
| `--board-dir`    | another dispatch board (default: the main checkout's `.ai-sdlc/dispatch`)  |

## Reading the output

- Each line is time (UTC), level, source, task id and message.
- The shared log folder (`~/.ai-sdlc/logs/`) and `~/.ai-sdlc/timings.jsonl` hold every repository on the
  machine. Only records of the current one are shown. The closing lines count the matching records that
  name no project; timings written before this command existed are among them.
- Board files and orchestrator events belong to the checkout, so they are not filtered by project.
- A missing file, a malformed line and a half-written last line are skipped and counted.
- Desktop log lines carry no task or trace id. Line them up by time.
- `gh` calls have no task id; they appear under `--task` when they carry the trace id of the run.
- Text that looks like a credential is shown as `[redacted]`. A long id in a message, such as a branch
  name or commit hash, can be redacted too.

## If the run is not there

The shared log keeps at most 14 days and 500 MB. `timings.jsonl` rotates at 5 MiB and keeps one older
file. `gh-calls.jsonl` keeps 8 days.
