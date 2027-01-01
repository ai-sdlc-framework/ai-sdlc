# Control service and desktop app runbook

For the person who runs a machine with ai-sdlc projects on it. The design is RFC-0066 (local control service and desktop app); the idea in one page is [`../concepts/control-service-and-desktop-app.md`](../concepts/control-service-and-desktop-app.md); the command reference is [`cli-hierarchy.md`](cli-hierarchy.md) (section `service`). This page says what ships today. Where it and the code differ, the code wins and this page is wrong.

## 1. What the service is, and is not

The control service (`@ai-sdlc/control-service`, the program `ai-sdlc-control-service`) is one Node process per machine. It serves the read calls of `pipeline-cli`, change events and a closed set of write calls to clients over one WebSocket connection each. The desktop app (`desktop-app/`) is the client.

It is not a scheduler. It runs no tick, sweep or reconcile (its one timed work is the [resource sampler](#12-the-resource-sampler)), it has no model and no project state of its own: every read is a read of the project's files, every write runs the function the CLI runs. Stopping it loses nothing; the sessions, the board and the watchdog do not depend on it (RFC-0064). It is opt-in: nothing installs it except `service install`.

## 2. Install, remove, status

Each `desktop-app-v<version>` release carries the service prebuilt for `macos-arm64`, `macos-x64`, `linux-x64` and `windows-x64`, with its own Node runtime. On macOS and Linux, run this inside the project you want to see:

```bash
VERSION=<version>            # the number of the release
PLATFORM=macos-arm64         # or macos-x64, linux-x64
curl -LO "https://github.com/ai-sdlc-framework/ai-sdlc/releases/download/desktop-app-v$VERSION/ai-sdlc-service_${VERSION}_$PLATFORM.tar.gz"
tar -xzf "ai-sdlc-service_${VERSION}_$PLATFORM.tar.gz"
"./ai-sdlc-service_${VERSION}_$PLATFORM/ai-sdlc-service" install
```

On Windows, in PowerShell:

```powershell
$v = "<version>"              # the number of this release
curl.exe -LO "https://github.com/ai-sdlc-framework/ai-sdlc/releases/download/desktop-app-v$v/ai-sdlc-service_${v}_windows-x64.zip"
tar -xf "ai-sdlc-service_${v}_windows-x64.zip"
& ".\ai-sdlc-service_${v}_windows-x64\ai-sdlc-service.cmd" install
```

The launcher takes `install`, `remove` and `status`, which are those of `cli-hierarchy service`:

```bash
ai-sdlc-service install   # write the job and start it
ai-sdlc-service remove    # stop and remove the job; the registry stays
ai-sdlc-service status    # installed or not, answering or not, versions, projects
```

- From an archive, `install` first copies the content to `$XDG_DATA_HOME/ai-sdlc/service/<version>` (else `~/.local/share/ai-sdlc/service/<version>`) and the job runs from there, so the download can be deleted; the launcher is in that folder for later `status` and `remove`. Installing a newer version replaces the job; older version folders stay until you delete them.
- The archives are unsigned like the app; `SHA256SUMS.txt` of the release covers them. A service from an archive does not follow `main` (section 14); update it by installing a newer release.
- Windows (AISDLC-1849): `install` registers the task `com.ai-sdlc.control-service.<account>` in Task Scheduler for the current user, with no administrator rights, and keeps a copy of it as `com.ai-sdlc.control-service.task.xml` in the configuration directory, which is what "installed" means there. A logon trigger starts it; a second trigger repeats every minute and starts it again after it ended (a running task ignores it). The action is `wscript.exe` running a small JScript file, so no window shows. The configuration directory is `%USERPROFILE%\.config\ai-sdlc`; `HOME` is ignored, so Git Bash, the service and the app agree. The service restricts the access list of its token file to your account, the system and the administrators. Not available on Windows: the in-app terminal (no tmux), open in editor or Terminal, load average and the launch count, and running planner, dispatch and executor sessions.
- `install` writes the launchd agent `com.ai-sdlc.control-service` (`~/Library/LaunchAgents/com.ai-sdlc.control-service.plist`, mode 0600, `RunAtLoad` and `KeepAlive`) and loads it. When the service cannot be found it exits non-zero and writes nothing.
- Linux (AISDLC-1850): where a systemd user manager answers, `install` writes the user unit `~/.config/systemd/user/com.ai-sdlc.control-service.service` (under `$XDG_CONFIG_HOME` when set), enables it and starts it, without root. It starts at each login and starts again after a crash. Lingering is not turned on, so it does not run while you are logged out. `remove` stops the service and deletes the unit. Where no user manager answers (a container, another init system, a shell without `XDG_RUNTIME_DIR`), `install` says that nothing was installed, prints the command to run under your own supervisor and writes no unit. The unit holds the `PATH` of the shell that ran `install`; run it again after that changes.
- `status` prints `job: installed|not installed`, `service: answering|not answering`, the versions when it answers, the running commit and the commit of main (section 14), and the registered projects; a root that no longer exists is marked `(unavailable)`.
- The service writes its log to `control-service.log` in the configuration directory (`$XDG_CONFIG_HOME/ai-sdlc`, else `~/.config/ai-sdlc`).

## 3. The registry: how a project gets registered

`projects.json` in the configuration directory (mode 0600) lists the project roots the service serves. Registering is explicit and the service never scans the disk:

- `cli-hierarchy service install`, run inside a project (a git work tree with a `.ai-sdlc/` directory), registers that project.
- `cli-hierarchy up` registers its project when the job is installed; with no job it writes nothing. `down` leaves the registration alone.
- The desktop app's "Add project" picks a folder and registers it when it holds a `.ai-sdlc/` folder.

The service reads the file at each request, so a project registered while it runs is served from its next call. `remove` leaves the registry.

## 4. The token file

At each start the service generates a new token and writes it to `control-service.token` in the configuration directory: the directory mode 0700, the file mode 0600 (on Windows an access list for your account, the system and the administrators), written under a temporary name and renamed so no reader sees a wider mode. Only your account can read it. It changes at every service start, so a client that holds an old one is refused (401) and must read the file again; the desktop app does this when it reconnects. The service also writes `control-service.json` (pid, port, versions) beside it and removes it on a clean stop.

`ai-sdlc doctor` has a `control-service` check: when the job is installed it warns if the service is not answering (no state file, or a dead pid), if the token file is missing or its mode is not 0600 (fix: `chmod 600` on it and restart), and if the current project is not in the registry. With no job installed it reports nothing as a failure.

## 5. Loopback and Host rules

- The service listens on `127.0.0.1` only, default port 47821 (`--port` changes it).
- A request is refused with 403 unless its Host header is `127.0.0.1:<port>`, then with 401 unless it presents the token (`Authorization: Bearer <token>`, or the subprotocol entry `token.<token>` beside `ai-sdlc-control.v1`). Both checks run before the connection is upgraded.
- There is no cookie, no one-time link and no route that needs no token; a plain HTTP request that passes the gate is answered 426.
- A request frame is at most 64 KiB; a response frame at most 8 MiB, else `response-too-large`.

## 6. The closed write set and the executor hook rule

The contract marks nineteen calls `write: true`, and a test compares the set with a fixed list: `decisions.answer`; `hierarchy.up`, `hierarchy.down`, `hierarchy.restart`, `hierarchy.hold`, `hierarchy.resume`, `hierarchy.setLoadout`; `transcripts.set` (section 15); the four decision proposal and research calls (`decisions.requestResearch`, `decisions.requestProposal`, `decisions.acceptProposal`, `decisions.discardProposal`); `projects.add`; `worktrees.openInEditor` and `hierarchy.openTerminal` (they start a fixed program and change no state); and the four terminal calls (`terminal.open`, `terminal.input`, `terminal.resize`, `terminal.close`). Each runs the function the CLI runs and adds no path the CLI lacks. The service records who made a write: `$AI_SDLC_OPERATOR`, else `operator:<account name>`.

The token is the only credential, so an executor session is kept from it by the hook rule `control-service-access` (`ai-sdlc-plugin/hooks/lib/role-tool-policy.js`, enforced by `enforce-role-tools.js`). For an executor it refuses a `Bash`, `Read`, `Grep` or `Glob` call that names `control-service.token` or `control-service.json`, the default port 47821 after a loopback host, a `ws://` or `wss://` loopback address, or the `ai-sdlc-control` subprotocol.

**Extension writes are refused to every agent session** (RFC-0073, DEC-0743): planner, dispatch, executor, and a session with no role or no roster. The same hook refuses a command that both reaches the service (as above) and names an `extensions.` call other than `extensions.list` and `extensions.show`. The check runs before the roster lookup and no setting in `agent-role.yaml` removes it. A command that only searches or commits, and so sends nothing, is allowed. **Limit:** the hook reads the text of the command only. A call hidden in a script file (`node /tmp/call.mjs`) or assembled at run time is not seen, so this is a refusal of the plain call and not a proof that a person made a write.

What the `control-service-access` rule does not cover: it is a static matcher over the text of a call. A command assembled at run time (`eval`, base64, string concatenation in a script), a program that finds the port without naming it, or a session whose role cannot be resolved is not caught; the planner and dispatch roles are not subject to it; and an executor can start its own service on another port with its own token (it serves only the project it is given and is not yours). It guards against a session's mistakes and casual workarounds; it is not a sandbox.

## 7. The in-app terminal

`terminal.open` attaches a pseudo-terminal to a roster session's tmux session: `tmux attach-session -t =<session>`, never a shell. While attached, the session's window takes the size of the app's terminal and gets its own size back after the last one ends (see [the size rule](cli-hierarchy.md)). It needs `node-pty`, an optional dependency of `control-service/` only. When it cannot be loaded the call answers `unavailable` with the reason; the app shows "The terminal is unavailable." and says that everything else works, with an Open in Terminal button that opens the session in the Terminal app (`hierarchy.openTerminal`). Output reaches only the connection that opened the terminal and is never logged. Closing the connection ends its terminals; the tmux sessions keep running.

## 8. The watchdog's liveness item

When the job is installed, the gap watchdog's `component-liveness` row adds a `control-service` item with the detail "the control service job is installed and the service is not answering" whenever there is no `control-service.json` or its pid is dead. A running service also refreshes `lastSeenAt` there every 30 seconds; when the pid is alive and `lastSeenAt` is more than 120 seconds old, the item says the control service is not responding (restart the job). A watchdog run just after the machine wakes can show it once; the next timer run clears it. Without `lastSeenAt` the service is judged on the pid alone. With no job there is no such item. The watchdog never connects to the service.

A second item, `control-service-version`, is raised for any live service, with or without the job, when main has had source changes of the service that the running build lacks for more than 30 minutes (section 14). It is sent to the planner.

## 9. The unsigned desktop app

Each `desktop-app-v<version>` GitHub release carries unsigned bundles; the first-run steps for macOS, Windows and Linux are in [`desktop-app/RELEASE_NOTES.md`](../../desktop-app/RELEASE_NOTES.md). The service must be installed first (section 2). To build the app or the service from source, see [For contributors](#for-contributors-run-from-a-checkout).

## 10. Troubleshooting

- **The app says "The local service is not installed or is not answering."** Run `cli-hierarchy service status`. `job: not installed`: install it (section 2). Installed but `not answering`: read `control-service.log` in the configuration directory, then `ai-sdlc doctor`; `KeepAlive` restarts a crashed service.
- **The app says the service is older than the app, or the app is older than the service.** The contract major versions differ (the contract is `@ai-sdlc/control-contract`; `status` prints both versions). Install the service of the newer release again (section 2), or update the app, as the message says.
- **A project shows `unavailable`.** Its folder no longer exists; restore it, or ignore the entry. `remove` does not clean the registry.
- **A call is refused 401.** The token changed because the service restarted; reconnect so the client reads the file again.

## 11. What is not built

- **Remote access.** The service is loopback only. The relay and the mobile app are not part of the open-source service.
- **A signed build.** The desktop app is unsigned (ad-hoc signed on macOS, not notarized) until AISDLC-1573 lands. There is no update feed and no tray icon.
- **Settings edits.** The app shows configuration files; it cannot change them.
- **PR re-entry.** The app cannot send a pull request back for another round, create or edit a task, or close or merge anything. The contract has no call for them.

## 12. The resource sampler

Every 10 seconds the service takes one sample of the machine, whether or not a client is connected (AISDLC-1735). It keeps the last hour in memory and writes each sample as one record with the message `resource sample` to the shared log: `~/.ai-sdlc/logs/control-service-YYYY-MM-DD.jsonl` (`AI_SDLC_LOG_DIR` names another folder; `off` writes nothing). The log folder's limits apply (14 days, 500 MB); a record is about 1.5 KB, about 13 MB a day. A failed or slow sample is a `warn` record, so `AI_SDLC_LOG_LEVEL=error` drops them all.

```bash
grep '"resource sample"' ~/.ai-sdlc/logs/control-service-$(date -u +%F).jsonl | tail -1 | jq .attrs.sample
```

| Field | Meaning |
| --- | --- |
| `host.load`, `host.cores` | 1, 5 and 15 minute load averages; core count |
| `host.cpu` | busy share of all cores since the previous sample, percent |
| `host.memMb`, `host.availMb`, `host.swapMb` | memory total, available and swap used, MB |
| `host.procs`, `host.upSec` | processes in the listing; seconds since the host started |
| `launch.perSec` | processes started per second since the previous sample, including the sampler's own |
| `launch.sinceBootEst` | an estimate of the processes started since the last restart. On macOS it is a lower bound: what was started before the service is counted as at most one turn of the process id counter |
| `total` | `[CPU %, resident MB, processes]`, the sum of all groups |
| `projects` | per registered project: `[name, free GB on its volume, groups]` |
| `shared` | the groups of no project: `service` (this service), `desktop` (the app), `other` |
| `top` | the five busiest processes: `[group, program, pid, CPU %, resident MB]` |
| `ps` | how long the listing took, `ms`; `slow` from 2 seconds |
| `error` | why the sample is incomplete: `ps timed out`, `ps failed: <code>`, `the previous sample still runs` |

A group row is `[label, CPU %, resident MB, processes]`. CPU is the share of the whole host (all cores is 100). The labels of a project are `planner`, `dispatch`, `executor:<task id or name>`, `scheduler`, `watchdog` and `webhook`. A process belongs to its nearest ancestor that is a roster session or one of those daemons. A process whose parent has gone is placed by the `.worktrees/<id>` path in its command, as `executor:<ID>`; everything else is `other`.

No record holds a command line or an environment value: only group, program name and pid. A name that looks like a credential is written as `[redacted]`.

Limits to know when reading it: CPU of a process that starts and ends between two samples is in `host.cpu` but in no group; Linux reports process CPU time in whole seconds, so small group shares are coarse there; resident memory counts shared pages once per process; the desktop app's web view processes that the system starts itself count as `other`.

## 13. Reading samples and limits

`resources.read` (contract 1.12.0) returns the newest sample and a series for `span` `1h` (default, from memory), `24h` or `14d` (from the sample records of the log). A series has at most 500 points. Each value of a point is the highest of the samples it covers, `diskFreeGb` the lowest, so a one-sample peak stays visible. With `AI_SDLC_LOG_DIR=off` the longer spans hold only the hour kept in memory.

`resources.limits` returns one row per limit of a project: value, current use, default, where the value was set (`env`, `file` or `code`) and what happens when it is reached. `measured: false` means the use is not measured; it is not 0. The row `executor cap` names in `limitedBy` the row that set it. No call changes a limit.

## Plugins and tool servers (contract 1.14.0)

Settings in the desktop app shows the per-role loadout of [`cli-hierarchy loadout`](cli-hierarchy.md) for the selected project. It keeps no store of its own.

- `hierarchy.loadout` returns names and origin for each plugin, tool server and the account connectors, what each role loads, and the sessions still on an older set. It never returns a server definition (command, URL, environment, headers).
- `hierarchy.setLoadout` switches one item for one role, with the checks and the `loadout-changes.jsonl` record of `loadout set`. The `ai-sdlc` plugin and its server cannot be switched off.
- `hierarchy.restart` with `loadout: true` (`Restart now`) restarts the idle sessions on an old set and restarts a busy one when it becomes idle, waiting up to 12 hours. Nothing is forced. A planner with no recorded rotation request is refused by the usual restart rule and the screen says so. The waiting list is held by the service: after a service restart the sessions stay listed, so click again.

`resources.warnings` (contract 1.13.0) returns the open warnings about the host; the conditions and thresholds are in [`cli-hierarchy.md`](cli-hierarchy.md#host-warnings-aisdlc-1739).

Environment values are those of the service process. A session started with another environment (for example another `AI_SDLC_EXECUTORS_MAX`) runs under another value than the row shows.

Disk use is what the last disk report measured (`disk-report.json` on the board, refreshed by the dispatch tick).

## Extensions (contract 1.22.0)

The Extensions entry of the desktop app, between Worktrees and Settings, lists what a session of the selected project loads: plugins, agents, skills, commands, hooks, rules and MCP servers ([RFC-0073](../../spec/rfcs/RFC-0073-extensions-manager.md), phase 1). It only reads.

- **List.** One row per item with its name, kind, source (`project`, `user` or `plugin`) and mark. Filters: one button per kind, and a text field that matches the name, the source or the plugin.
- **Marks.** `in use`, `replaced`, `switched off` or `not known`: which copy of a name a session uses, by the rules tested with a real `claude` command. `not known` is a case without a test result.
- **Detail.** The text, the kind, mark, source, file, route and `Loaded by`. The text is shown as text only. For plugins, servers and what a plugin brings, `Loaded by` names the roles of the loadout, and a button opens the loadout in Settings.
- **Ignored files.** A project file that git ignores (for example `.mcp.json` here) shows its path and the reason, and `Open project in editor` opens the project. The app cannot change it (DEC-0744).
- **Calls.** `extensions.list` (paged, at most 200 items a page, filters applied to the whole list) and `extensions.show` (one item by the id of the list, never a path, at most 65536 characters). Neither changes a file. Credentials are removed; an MCP server shows its name, transport, program and the names of its settings, never a value.
- **Older service.** The screen says that the service cannot list extensions. Install the service of the newer release again (section 2).
- **Keys.** Extensions is the eighth entry (key `8`), Settings is key `9` and Resources key `0`. `j` and `k` move through the rows and `Enter` opens one.

The list is read when the screen opens and when a filter changes. Open the screen again after a file change.

## 14. How a running service and app follow main

This applies to a checkout of this repository only (never to a service installed from a release archive), where the control service was built at least once (`control-service/dist` exists). Any other project never builds. Updates of released, installed apps are not covered: they need a signed update feed.

1. **Trigger.** When `check-orchestrator-state.sh` moves the main checkout, it runs `cli-self-update request` with the old and new commit and does not wait. A build starts only when the sync changed a source of the control service, the desktop app or a package they are built from (Markdown and test files do not count). A sync during a build leads to one more build afterwards.
2. **Build.** One background process at the lowest priority builds in a clone under `update/` in the configuration directory, in dependency order, only the packages whose source changed and those that depend on them. The desktop app's binary is rebuilt (`tauri build --no-bundle`) when the checkout already has `desktop-app/src-tauri/target/release/ai-sdlc-desktop`; this needs the Rust toolchain.
3. **Swap.** Only when every build succeeded are the outputs in the checkout replaced; when `pnpm-lock.yaml` moved, `pnpm install --frozen-lockfile` runs in the checkout first. A failed build leaves the running files as they are.
4. **Service.** Under its job (launchd, the Windows task or the systemd unit) it refuses new write calls, answers those in progress and exits; the job starts the new build. Without the job it keeps running and `service status` says a newer build is waiting: restart it yourself, or run `cli-hierarchy service install`.
5. **App.** It reconnects by itself. When a newer app build is in place it shows "Update ready" with a Restart button. It restarts on its own only after five minutes with no key, click or scroll and with no text in any field.

**What to look at.** `cli-hierarchy service status` and the app show the running commit, main, and a failed build with its error. The full output of the last build is `update/build.log` in the configuration directory.

**Off switch.** `node pipeline-cli/bin/cli-self-update.mjs off` (and `on` again). It writes `update/settings.json`.

## 15. Transcript retention and disk use (contract 1.20.0)

The transcripts of agent sessions under `~/.claude/projects` are the full record of what an agent did. Settings in the desktop app has a Transcripts section for the whole machine: days kept, size, oldest transcript, growth per day over the last 7 days, the size expected when the full period is reached (growth per day times days kept) and the size limit.

**Days kept** is `cleanupPeriodDays` in `~/.claude/settings.json`, the one value; Claude Code does the deleting, for every project on this machine. An absent key reads as 30 (the default). `transcripts.set` changes this key only and keeps every other one, replaces the file in one step, and refuses a file that is not valid JSON without touching it. It accepts whole numbers from 7 to 365. The file is rewritten with two-space indentation. A lower number is first answered with the files and GB that are that old or older, and is saved only when the person confirms. The figures are those of the last measurement, so they can be up to an hour old.

**The size limit** (default 60 GB, 1 GB = 1024^3 bytes) is kept in `~/.ai-sdlc/transcripts/limit.json`. It never deletes anything. Each change of either value is appended to `changes.jsonl` beside it with the operator's name. An executor session cannot make the change: the hook rule of section 6 keeps it from the service.

**Warning.** The host warning `transcripts` is open while the size is 80% of the limit or more, or the expected size is over the limit, and closes when neither holds. It shows with the other warnings in the app and reaches the watchdog's `host-warning` row.

**Measurement.** The service measures the folder at most once an hour, started by the resource sampler and never by a request, and stores the result in `~/.ai-sdlc/transcripts/size.json`. A project's `memory` folder counts in the size and not in the files a lower number deletes. The same figures are the row `disk.transcriptBytes` of `resources.limits` and the `agent transcripts` line of the disk report (`ai-sdlc doctor --only disk-machine`), which measures for itself when the stored figures are older than an hour.

## 16. Runs and their transcripts (contract 1.22.0)

Three read calls serve the run record of [RFC-0072](../../spec/rfcs/RFC-0072-agent-run-history.md), through the functions behind `cli-runs` and `cli-logs`. Each answers only for the project of the call, and no request field is a path. The token and Host rules of section 5 apply to them as to every call.

| Call | Request | Answer |
|---|---|---|
| `runs.list` | `task`, `since` (`7d` or an ISO time), `canary`, `cursor`, `limit` (100, at most 200) | What `cli-runs list` shows, oldest first, with `recordedSince`. |
| `runs.show` | `runId`, `logCursor`, `logLimit` (at most 200) | What `cli-runs show` shows, and one page of the records `cli-logs --trace` prints, in its order. |
| `runs.transcript` | `runId`, `agentId` (`main` or an id of `agentList`), `page` (the `next` of the page before), `entry` | One page of the transcript, or with `entry` that tool call with its full input and output. |

A refusal carries `ok: false` and a reason: `not-a-run-id`, `not-in-record` (also for a run of another project), `bad-since` or `no-such-call`. Transcript text and log records pass the secret redactor, which hides known shapes and not every secret. Long values are cut and end in `... (cut)`: an entry at 64 KiB of characters, a log message at 4,000, and the input or output of an opened call at 256 KiB. The service reads the record from `AI_SDLC_RUNS_DIR`, else `~/.ai-sdlc/runs`, and transcripts under `CLAUDE_CONFIG_DIR`, else `~/.claude`. The answers are never cached.

## For contributors: run from a checkout

1. `pnpm install && pnpm build` (this builds the control service).
2. In the project you want to see: `node <checkout>/pipeline-cli/bin/cli-hierarchy.mjs service install`, then `... service status` (`job: installed`, `service: answering`).
3. The web client alone: `pnpm --filter @ai-sdlc/desktop-app build`. The Tauri shell needs the Rust toolchain and, on macOS, the Xcode command line tools: `pnpm --filter @ai-sdlc/desktop-app tauri:dev` runs a development build; `pnpm --filter @ai-sdlc/desktop-app tauri:build` builds the app without a bundle.

**First time following main.** A service or app that runs from before this update does not know how to follow main. Run `pnpm install && pnpm build` once, then `cli-hierarchy service install`, run `pnpm --filter @ai-sdlc/desktop-app tauri:build`, and restart the app.

The archives are built by `scripts/build-service-archive.mjs` in `.github/workflows/service-archive.yml`, which also runs on a push of a branch that changes the packaging and publishes nothing. Such a push builds and verifies `linux-x64` and `windows-x64` only; all four platforms run on the release PR (through `ai-sdlc-gate.yml`) and for a release (DEC-0655, AISDLC-1961). `AI_SDLC_SERVICE_LABEL` and `AI_SDLC_SERVICE_PORT` give `service install` a second job beside an installed one (`scripts/service-archive-job-check.mjs` uses them).
