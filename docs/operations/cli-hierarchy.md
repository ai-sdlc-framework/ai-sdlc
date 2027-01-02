# `cli-hierarchy` Reference

`cli-hierarchy` starts, inspects and stops the session hierarchy: a planner, a dispatch
session and up to five executors, each a Claude Code session in its own tmux session.
It replaces the retired `/ai-sdlc execute-parallel` (AISDLC-763); the executor loop, the dispatch loop, liveness and
the cancel back-channel are documented at the end of this page. RFC: [RFC-0051](../../spec/rfcs/RFC-0051-session-hierarchy-parallel-dispatch.md).

The documented entry point is the plugin command, which runs `cli-hierarchy` from the
resolved pipeline-cli bin (works from an installed plugin, not only the dogfood repo):

```text
/ai-sdlc hierarchy <command> [options]
```

It passes `up`, `status`, `attach`, `terminals`, `brief` and `down` through unchanged,
with these differences: `attach` and `up --attach` print the shell command to run (a
Claude Code session cannot switch your terminal); `down` runs at once, with no
confirmation (AISDLC-1104); `clear`, `tick`, `restart`, `register`, `playbook`, `route-decision`, `check-repo` and
`executor-start` are refused (they belong to the dispatch and executor loop bodies); with no arguments it
prints `--help` plus a common-recipes block.

The fallback is the bare binary, from the repository root:

```bash
node pipeline-cli/bin/cli-hierarchy.mjs <command> [options]
```

The planner session can show a live context meter with compact, clear and hand-off actions:
see [`context-meter.md`](context-meter.md).

The examples below use the bare `cli-hierarchy` name for brevity; the plugin form takes
the same commands and options.

Source of truth: `pipeline-cli/src/cli/hierarchy.ts` (the command table and `--help`) and
`pipeline-cli/src/hierarchy/*`. A test (`pipeline-cli/src/hierarchy/docs-parity.test.ts`)
reads the real `--help` output and fails when this page omits a command or option.

## Contents

- [Roles and naming](#roles-and-naming)
- [On-disk state](#on-disk-state)
- [Commands](#commands)
- [Operating cycle](#operating-cycle)
- [Dispatch tick: PR and board state machine](#dispatch-tick-pr-and-board-state-machine)
- [VS Code users](#vs-code-users)
- [Restarting after a plugin upgrade](#restarting-after-a-plugin-upgrade)
- [Troubleshooting](#troubleshooting)
- [A check that is red on main](#a-check-that-is-red-on-main-aisdlc-1751)
- [Quota and cost events](#quota-and-cost-events)
- [HC_design three-state diagnostic (AISDLC-171)](#hc_design-three-state-diagnostic-aisdlc-171)
- [Fork-PR workflow safety pattern (AISDLC-381)](#fork-pr-workflow-safety-pattern-aisdlc-381)
- [Liveness detection](#liveness-detection)
- [Cancel back-channel](#cancel-back-channel)
- [The executor loop](#the-executor-loop)
- [The operator-dispatch loop](#the-operator-dispatch-loop)

## Roles and naming

| Role      | Roster name                            | Purpose                                                                                   |
| --------- | -------------------------------------- | ----------------------------------------------------------------------------------------- |
| planner   | `planner`                              | Operator-facing tier. Plans, files tasks and decisions. Keeps its approval prompts.       |
| dispatch  | `operator-dispatch`                    | Ingests briefs, queues tasks, watches verdicts, clears executors, reports to the planner. |
| executors | `executor-alpha` .. `executor-epsilon` | Each claims one task at a time from the board and runs `/ai-sdlc execute`.                |

Each agent runs in its own detached tmux session. The session name equals the window name
equals the agent name, so two terminals can show two agents at once.

Names are project-qualified: `<project>-<role>`, for example `ai-sdlc-executor-alpha`. The
project defaults to the repository directory's basename (sanitised). `--project <name>`
is required, with a value distinct from the other hierarchy's, when sessions with the same
role names already run for another project on this machine; otherwise `up` refuses
(see [troubleshooting](#troubleshooting)). Anywhere a command takes an agent name, the
unqualified role name (`executor-beta`) also works and selects the agent in this
repository's roster only.

## On-disk state

All state lives under the dispatch board directory, `.ai-sdlc/dispatch/` by default
(`--board-dir <path>` on any command overrides it).

| Path                               | Contents                                                                                           |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| `.ai-sdlc/dispatch/hierarchy.json` | The roster (written atomically, validated against `spec/schemas/hierarchy-roster.v1.schema.json`). |
| `.ai-sdlc/dispatch/config.json`    | Local settings, including the [`loadout`](#loadout) `sessions` section.                            |
| `.ai-sdlc/dispatch/queue/`         | Manifests waiting to be claimed.                                                                   |
| `.ai-sdlc/dispatch/inflight/`      | Manifests claimed by a worker (`workerId` equals the roster name), plus heartbeats.                |
| `.ai-sdlc/dispatch/done/`          | Verdicts for tasks that finished with `success` or `iterate-needed`.                               |
| `.ai-sdlc/dispatch/failed/`        | Diagnostics and verdicts for every other outcome.                                                  |
| `.ai-sdlc/dispatch/blocked/`       | Manifests parked while they wait on a decision.                                                    |
| `.ai-sdlc/dispatch/retired/`       | Queued manifests retired by `dequeue`, with `retiredReason` and `retiredAt`.                       |
| `.ai-sdlc/dispatch/briefs/`        | Confirmed dispatch briefs, read by the loop (drafts: `briefs-draft/`).                             |

### Roster shape

`hierarchy.json` is `{ "schemaVersion": "v1", "sessions": [ ... ] }`. Each session entry has:

| Field            | Meaning                                                            |
| ---------------- | ------------------------------------------------------------------ |
| `role`           | `planner`, `operator-dispatch` or `executor`.                      |
| `project`        | The project the name is qualified with.                            |
| `name`           | The name the harness registered (normally equal to `tmuxSession`). |
| `tmuxSession`    | tmux session name; equal to `tmuxWindow`.                          |
| `tmuxWindow`     | tmux window name.                                                  |
| `paneId`         | tmux pane id (`%N`); keystrokes are sent only to this pane.        |
| `pid`            | Process id used to identify the session from its process tree.     |
| `model`          | Model the session was started with.                                |
| `permissionMode` | Permission mode it was started with.                               |
| `loadout`        | The per-role [`loadout`](#loadout) names it started with, if any.  |
| `startedAt`      | ISO timestamp.                                                     |
| `status`         | `starting` or `running`.                                           |

## Commands

All commands accept `--board-dir <path>` (default `.ai-sdlc/dispatch`). Exit codes: `0`
success, `1` a refusal or runtime error (message on stderr), `2` a usage error (missing or
malformed argument). `--help`, `-h` or `help` prints the usage and exits 0.

### `up`

Start the planner and the dispatch session, each in its own detached tmux session, and write
the roster. No executor is started: dispatch spawns one executor per task with [`spawn`](#spawn)
(RFC-0059, AISDLC-1075). Idempotent: sessions already running are left alone and
only the missing ones are started. It also starts the reconcile scheduler (`cli-dispatch reconcile --watch`, which polls `<board>/.reconcile-wake`) as a detached process and records its pid in `<board>/reconcile-scheduler.json`; a second `up` with a live scheduler starts no other. `up` then ends with one line per missing piece (AISDLC-1357): `webhook: off` when there is no secret, a scheduler warning with the log tail when the process is gone 1.5 s after the spawn, and `warning: context size not read` when that read throws. `scheduler: STALLED` needs work queued and a last tick older than 120 s (the step-in time of three missed intervals plus one check interval); `AI_SDLC_TICK_STALL_MINUTES` still overrides. A failing reconcile or sweep writes a `failing: <first error line>` heartbeat that shows in the MODULE column until the next clean tick.

```bash
cli-hierarchy up [--executors <n>] [--planner-model <m>] [--dispatch-model <m>]
                 [--executor-model <m>] [--no-planner] [--project <name>]
                 [--attach] [--planner-permission-mode <m>] [--allow-planner-bypass]
                 [--no-vscode-tasks] [--node <version>] [--rebuild]
```

| Option                          | Meaning                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `--executors <n>`               | Deprecated: standing executors, 0 to 5 (default 0); a value above 0 prints a deprecation line and is removed in the next release. |
| `--planner-model <m>`           | Planner model (default: the `planner-session` cell of `.ai-sdlc/model-routing.yaml`; see "Model fallback" below).                 |
| `--dispatch-model <m>`          | Dispatch model (default `sonnet`, per DEC-0068).                                                                                  |
| `--executor-model <m>`          | Executor model (default `sonnet`).                                                                                                |
| `--no-planner`                  | Do not start a planner.                                                                                                           |
| `--project <name>`              | Project the names are qualified with (default the repository basename).                                                           |
| `--attach`                      | Show the planner (or the dispatch session when there is none) when done.                                                          |
| `--planner-permission-mode <m>` | Planner permission mode (default `bypassPermissions`); `default` gives a prompting planner.                                       |
| `--allow-planner-bypass`        | Deprecated, no effect (prints a deprecation line); every session starts in `bypassPermissions`.                                   |
| `--no-vscode-tasks`             | Do not regenerate `.vscode/tasks.json` (see below).                                                                               |
| `--node <version>`              | Node version every session runs under (default: the version in `.nvmrc`).                                                         |
| `--rebuild`                     | Rebuild a stale or missing `pipeline-cli` build, then launch (see below).                                                         |

**Plugin auto-update (AISDLC-1995).** Before it starts a session, a job or the webhook receiver,
`up` updates the `ai-sdlc` plugin when its marketplace offers a newer version. **It is on by
default.** An update installs new code (hooks, agents, commands, the MCP server and
`pipeline-cli`) that runs with the permissions of the sessions, including `bypassPermissions`,
so keep it on only when you trust the marketplace. To opt out, commit this to `origin/main`
(the working tree is read only in a repository that has no `origin/main`):

```yaml
# .ai-sdlc/pr-lifecycle.yaml
spec:
  hierarchy:
    autoUpdate: false
```

- **Which install.** The local or project install whose path is the repository root, else the user
  install. An install of another project is never touched.
- **Which version.** `claude plugin marketplace update <name>` runs at most once an hour per
  machine, then the version is read from the marketplace's local copy (folder or GitHub).
- **Update and proof.** `claude plugin update <plugin> --scope <scope>` runs in the repository root.
  The new version must install its runtime dependencies and `cli-hierarchy --help` must exit 0.
  `up` never answers a confirmation (no `-y`), so a marketplace command that asks for one fails
  the update.
- **On a failure** `up` prints one warning, puts the previous record back in
  `installed_plugins.json` and starts with the previous version once it passes the same proof.
  When no version passes, `up` exits non-zero and names the command to run. No network or an
  unreadable marketplace does not stop `up`.
- **After an update** one line names the old and new versions. The sessions, the watchdog job, the
  scheduler and the webhook receiver that `up` starts run the new version (a running receiver is
  restarted). A repository with its own `pipeline-cli/src` keeps its own CLI.
- **Opted out,** `up` runs no update and prints one line when a newer version exists. A file that
  cannot be read or parsed, or a value that is not `true` or `false`, also runs no update and
  prints one warning.

Sessions that are already running are not updated.

**The launch pins the model (AISDLC-1741).** The role commands `/ai-sdlc planner`,
`/ai-sdlc operator-dispatch` and `/ai-sdlc executor` carry no `model:`, so a session keeps
the model it was started with from the first turn. When you run one by hand in a session
that `cli-hierarchy` did not start, it runs on that session's model.

**Launch directory (AISDLC-664.6).** Run `up` from the repository root or one of its
worktrees; from anywhere else it refuses and names the directory. Every window starts with its
working directory at the root and `CLAUDE_PROJECT_DIR` set to it, because the governance hook
resolves policy from that variable and a session launched elsewhere fails closed to
`allowForcePush: never`. `up` prints the resolved `allowForcePush` and `operational` values
first, and warns when `allowForcePush` is `never`.

**Stale build refusal (AISDLC-988).** In the ai-sdlc monorepo `up` first runs
`resolve-pipeline-cli.sh --strict` (also `AI_SDLC_RESOLVE_STRICT=1`). When the repo's own
`pipeline-cli/dist` is missing or older than its sources, `up` exits non-zero and prints
`pnpm --filter @ai-sdlc/pipeline-cli build`; it never falls through to the plugin cache,
which holds the last release and lacks newer subcommands. With `--rebuild`, `up` runs that
command itself and then launches. Other callers of the resolve script, without `--strict`,
keep the warning and the cache fallback. `ai-sdlc doctor` reports the same condition as
`stale-repo-build`.

**The monorepo never runs on the plugin-cache CLI (AISDLC-1001).** Superseding the
non-strict fallback above: in a repo that has `pipeline-cli/src`, `resolve-pipeline-cli.sh`
runs `ensure-pipeline-cli-built.sh` (one `pnpm --filter @ai-sdlc/pipeline-cli build`, only
when `dist` is missing or older than `src`) and prints the repo bin. If the build fails it
exits 1 with the build error line on stderr, which the dispatch tick's resolve step shows;
it never prints a plugin-cache path. `--strict` is accepted and now implied. The cache
fallback remains only for consumer repos without `pipeline-cli/src`. The same helper runs
in worktree setup (once, after install) and in `scripts/check-followups.mjs` when its rule
module is missing, so a fresh executor worktree no longer fails the push on a missing dist.

**Pinned Node (AISDLC-812).** Every session command starts by loading nvm and running
`nvm use <version>`, so the Node a session runs under never depends on the launching
shell's default. The version is `--node <version>` when given, otherwise the first line of
`.nvmrc` in the repository root (22.23.2, per DEC-0060); `.nvmrc` is the single source of
truth. Without either, sessions inherit the launching shell's Node. `up` checks
`$NVM_DIR/versions/node` before starting anything and refuses when the version is not
installed, naming the next step (`nvm install <version>`). Only plain versions (`22`,
`22.23.2`, `v22.23.2`) are accepted. Five-step review: the requirement (sessions run the
engines Node, AISDLC-801 / DEC-0113) stays; the dependence on the operator's shell default is
deleted; the launch prefix replaces a manual `nvm use`; `status` surfaces a mismatch instead
of a mid-task Step 3 failure.

**VS Code tasks file (AISDLC-754).** After writing the roster, when at least one session was
started or the roster changed, `up` regenerates `<cwd>/.vscode/tasks.json` (the same document
`terminals --vscode` writes) if the file is absent or was written by us. "Written by us" means
a top-level marker `"ai-sdlc": { "generated": true, "roster": "<board-dir>/hierarchy.json" }`.
A file without the marker is never overwritten; `up` prints one line saying to merge by hand
with `cli-hierarchy terminals --vscode --print`. A second `up` that starts nothing leaves the
file byte-identical, and `down` leaves it alone. `--no-vscode-tasks` skips all of this for
operators who manage the file themselves. When `up` runs in a VS Code terminal
(`TERM_PROGRAM=vscode` or `VSCODE_GIT_IPC_HANDLE` set) it ends with one line:
`VS Code: run task "hierarchy: open all agents" (Terminal > Run Task) to open one terminal per agent`.

**VS Code extension (AISDLC-755).** `vscode-hierarchy/` opens one integrated terminal per roster agent. Install, verify and troubleshooting: [VS Code users](#vs-code-users). The extension sets `AI_SDLC_VSCODE_HIERARCHY=1` in integrated terminals, and `up` then omits the run-task hint above.

Every session, the planner included, starts in `bypassPermissions` (the mode
`claude --dangerously-skip-permissions` selects): the hierarchy is unattended for most of the
day and hooks, not prompts, are the control surface. `--planner-permission-mode <m>`
overrides the planner only. The operator's own `defaultMode` setting does not influence it.
An operator who relied on a prompting planner must now pass `--planner-permission-mode default`.

Every session is started with `AI_SDLC_HIERARCHY_SESSION=<qualified name>` and
`AI_SDLC_HIERARCHY_ROLE=<planner|operator-dispatch|executor>` in its environment, so the
plugin hooks see them at launch and the agent's own Bash commands cannot change them.

**Launch-env contract (AISDLC-791, DEC-0079, DEC-0080).** The prefix is not optional: the
lease-push hook binds an executor by it, and an executor launched bare (`claude --name ...`)
has every lease push refused with `not-task-worktree`. `up` asserts the command carries both
assignments before it starts a session and refuses otherwise. A bare launch comes only from
an `up` run out of an older `pipeline-cli` build, so `resolve-pipeline-cli.sh` prefers the
main checkout's build, prints its dist mtime, and exits 1 with the build command when
`dist/hierarchy/up.js` is missing or older than `src/hierarchy/up.ts`. `status` and
`ai-sdlc doctor` (check `hierarchy-launch-env`) read each running entry's tmux
`#{pane_start_command}` and flag a missing prefix. `clear` never relaunches a process, so the
only repair is `down --role <role>` then `up` from the main checkout's build.

**Executor lease push (AISDLC-756).** Executors are rooted at the main checkout and claim a
task only after launch, so the lease-push guard (`spec.governance.allowForcePush:
leaseOnOwnBranch`) cannot bind them with `AI_SDLC_ACTIVE_TASK_ID`. For a main-rooted session it
accepts the cwd task worktree when either that variable equals the worktree's `.active-task`,
or `AI_SDLC_HIERARCHY_ROLE` is `executor` and the board's `inflight/` holds exactly one
manifest claimed (heartbeat `workerId`) by this session, for the task in the worktree's
`.active-task`. The dispatch and planner roles hold no claim and get no path. All the
other worktree checks stay, and only the explicit `HEAD:refs/heads/<own-branch>` spelling is
accepted. Hooks run from the installed plugin, so a restart (`down` then `up`) is needed
after the plugin upgrade that ships this.

Preflight, all before anything starts:

- **Settings.** Because every session starts in bypass mode, the effective `crossSessionInbound`
  setting must be `accept` (user settings, `.claude/settings.json`, `.claude/settings.local.json`),
  or lower-tier messages are not delivered. `up` refuses with the exact fix otherwise. The
  managed (enterprise) settings file is read last because it has the highest precedence
  (AISDLC-664.5). A per-session `--settings` override is declined: it would outrank the
  operator's own files and change approval behaviour for the planner, so the planner keeps its
  held-message gate by the value in the files alone.
- **Resource gate (opt-in).** Off by default. With `hierarchy.resourceGate: true` under `spec` in
  `.ai-sdlc/pr-lifecycle.yaml` (read from the base branch), `up` refuses unless at least 4 GiB of
  memory is available and the 1-minute load average is below the core count. The
  `AI_SDLC_EXECUTE_PARALLEL_SKIP_RESOURCE_GATE` variable no longer exists.
- **Foreign sessions.** Live sessions on the machine with the same role names for another
  project make `up` refuse unless `--project` is given.
- **Roster.** An old single-session-layout roster is refused (run `down` first); a second
  planner is never started.

`--no-planner` consequence: no planner session starts, so the planner is not a roster member,
and the dispatch session reports only to planners in the roster. With no planner in the
roster its reports have nowhere to go; use it only when a planner already runs elsewhere
and you will read the board yourself, or when you want a headless drain.

Effects: creates tmux sessions, marks each with the `@ai-sdlc-hierarchy` ownership option
(`down`, `clear` and `brief --notify` act only on marked sessions), writes `hierarchy.json`
and emits a `HierarchySessionStarted` event per session. Exit code: `0` (or the attach exit
code with `--attach`), `1` on any refusal or a failed tmux start.

```bash
cli-hierarchy up --executors 3 --project billing-api
```

When the board directory holds no manifest or verdict but `backlog/completed/` does, `up` prints the rebuild command and carries on; it never runs the rebuild unasked. See [board-recovery.md](board-recovery.md) (AISDLC-1130).

### `status`

**Read and repair (AISDLC-1554, RFC-0066).** The status read (`readHierarchyStatus`, and the `@ai-sdlc/pipeline-cli/hierarchy` calls built on it) is side-effect free: it writes no file, creates no board directory and starts no `gh` process; held PRs come from the landing records, with their age, never from `gh`. The repair is a separate step (`repairHierarchy`): it persists entries stuck in `starting`, re-records a dynamic executor's live pane id and prunes the `gh-calls` ledger. The `cli-hierarchy status` command runs the repair and then the same read, so its text and `--json` output are unchanged. The library calls (`readRoster`, `readSessionStatus`, `readBoardCounts`, `readHeldPrs`, `readWatchdogSummary`, `readPaneTail`) take a project root or board directory, never read the working directory, return lists as a page (`items`, `cursor`, `total`, at most 200 items) and cap a pane tail at 200 lines.

Judgment liveness (AISDLC-1442): one line `judgment: live (last provider call <age>)` or `judgment: DOWN since <timestamp> (<reason>)`, read from the judgment log of the last 14 days (`pipeline-cli/src/hierarchy/judgment-liveness.ts`). A provider call is a record with `latencyMs > 0`, `cacheHit` false and an outcome reason other than `disabled` or `provider-error`; a config-decided record (`decidedBy: config:*`) never counts. After the last provider call a cache hit is skipped like a config-decided record, so the state stays live (AISDLC-1553); the state is down when a later record is neither, with `since` the first such record and the reason that of the newest. `cache hits only` is still reported when the window holds no provider call and its newest non-config record is a cache hit. See [judgment-promotion.md](judgment-promotion.md#provider-key-and-liveness).

Held-task triage (AISDLC-1244): queued tasks held on a dependency are counted on one line, `held: N tasks waiting on dependencies (--ids lists them)` (AISDLC-1537); `--ids` prints `held: <task> (waits on <dep>) [<class>]` per task and dependency instead. The class is `waiting` (the dependency is on the board and will run), `operator-gated`, `absent` (the dependency is not on the board), `circular` (the dependency's own dependencies lead back to the held task) or `failed-dependency` (`pipeline-cli/src/hierarchy/held-triage.ts`). A hold that cannot clear on its own (any class but `waiting`) is recorded once in `held/<id>--<dependency>.json` and routed to the planner once.

Verify slots (AISDLC-1087, AISDLC-1769): every machine-run test suite takes one of two slots before it starts, so at most two suites run at once on a computer and a second concurrent run gets `AI_SDLC_VITEST_MAX_WORKERS=2`, a lone run 4. Slots count per host, not per board: they live under `~/.ai-sdlc/verify-slots/`, shared by every project and worktree of the user (`AI_SDLC_VERIFY_SLOTS_ROOT` names another parent directory; the test setup uses it so a test run never waits for its own parent). The takers are the machine verify run (`/ai-sdlc execute`, `next-step` and the autonomous executors), its run of a failing command on `origin/main`, and the pre-push coverage run, from any checkout or linked worktree, with or without a dispatch board. A dead holder's slot and a pid-less directory past its 30 second grace period are reclaimed. Slots are given in arrival order (AISDLC-1894): each waiting run leaves a ticket in `verify-slots/queue/`, only the oldest live one takes a free slot, and the wait log line names the run's queue position. A refused run removes its ticket, so a retry joins at the end; a ticket whose process has ended is removed by the runs behind it. The exclusive marker does not queue. A wait is bounded (60 minutes, `AI_SDLC_VERIFY_SLOT_MAX_WAIT_MS`; pre-push waits up to 30 minutes) and a refused wait never starts the suite: it names the holder and is retryable. The machine verify run then stops with cause `verify-slot-refused`, which the playbook re-queues, without a developer repair round; pre-push refuses the push, as it also does when the `pipeline-cli` build is missing or out of date. Only a slot directory that cannot be written lets a machine verify run proceed unlimited, with a log line. A full-scope machine verify (AISDLC-1378) takes an exclusive marker `verify-slots/exclusive/`: it waits until no other verify holds a slot and blocks new ones while it runs, so at most one full suite runs per computer; affected-scope runs still share the two slots. `status` prints one `verify <slot>` line for the exclusive marker and each slot directory (pid, process start time, command, task id, held-for), flagging `STALE`, `PID REUSED` and `DEAD` holders, and nothing when there are none.

Bounded slot waits (AISDLC-1413): each slot records its holder in `holder.json` (pid, process start time, command, task id, taken-at, heartbeat). A pid whose process start time no longer matches (pid reuse) counts as dead and is reclaimed by the next caller. A live holder with no heartbeat for 25 minutes (a verify run heartbeats before each command) is stale: it is reported, never killed or reclaimed, and a wait that only a stale holder blocks is refused at once. No wait is unbounded: the default limit is 60 minutes (`AI_SDLC_VERIFY_SLOT_MAX_WAIT_MS` overrides it; the pre-push hook uses 30), the holder is logged when the wait starts and every 30 seconds with the elapsed time, and the refusal names the slot, pid, command, task id and held-for. A refused machine verify runs unslotted with that line logged; a refused pre-push coverage run refuses the push. A pipeline push refused only for a slot wait is tried again in the same session (AISDLC-1846), for up to 3 hours from the first attempt; then the run stops with cause `verify-slot-refused` and says how long it waited. A push refused for any other reason stops as before.

Show the roster with each session's live state (`busy`, `idle`, `starting`, `gone`,
`unknown`), whether a tmux client is attached, and the board's inflight task, plus the queue
counts. The table also lists each session's `HIERARCHY_SESSION` and `HIERARCHY_ROLE` values.
The `ENV` column is `ok` when the session's tmux start command carries
`AI_SDLC_HIERARCHY_SESSION=<name>` and `AI_SDLC_HIERARCHY_ROLE=<role>`, `missing` when it does
not (a bare launch; the repair line follows the table), and `-` for a gone window.
The `NODE` column is the Node version the pane's processes run, read from the process table
(`ps`), with `MISMATCH` appended when it does not satisfy `.nvmrc`; a repair line follows the
table. It is `-` when no nvm-managed node process runs under the pane or `ps` cannot be read.
The last line is the webhook receiver: `webhook: <class> (port N, last event <age>, feed <kind|none>)` with
class `healthy`, `degraded` or `down` (see `webhook`; a live pid alone is no longer shown as `up`),
`webhook: off (no secret)` when there is no secret file and `AI_SDLC_WEBHOOK_SECRET` is unset. `--json` carries the full signal object as `webhookHealth`.
The line after it is the reconcile scheduler (the poller of `<board>/.reconcile-wake`): `scheduler: up (pid N)`, `scheduler: STALLED (last tick <age>s ago, pid N)` when the scheduler pid is alive but the last tick is older than the stall limit (below), or `scheduler: off`. A live scheduler that started from another build than the CLI printing the status adds `, OLD CODE (another build than this CLI)` and the command `cli-hierarchy restart --all`; one whose state file has no build record (started by an older CLI) adds `, code version unknown` (AISDLC-1780). The webhook line carries the same two notes for the receiver. Below it, `open PRs:` lists every open PR with lane, action, reason, owner and age. The scheduler writes stdout and stderr to `<board>/log/reconcile.log`, which also receives one row per open PR per run (watch mode prints no full report). The file is capped at 10 MB: past that, its newest 10 MB move to `reconcile.log.1` and it is truncated, so the two stay near 20 MB; the same lane, action, reason, owner and `lastActionAt` fields are copied onto each row of `pr-snapshot.json`. The tick forwards to the planner only the routings new in that run. A failed action is retried once on an unchanged head; the second failure routes the PR to the planner once and the row reads `reenter (failed x2)` (AISDLC-1125).
A `docs site pin: skipped` or `docs site pin: failed` line (AISDLC-1316) appears when the latest completed `docs-source-bump.yml` run did not update the website: `skipped` means the run was green but the site repository was not visible to `AI_SDLC_PAT`, so no bump PR was opened (the run's step summary says so); `failed` means the run failed. Each reconcile pass records the state in `<board>/docs-site-pin.json` and sends the planner one line only when the state changes to `skipped` or `failed`. No line is printed for `ok` or when no state was recorded.

A `worktrees: <count> (<e> still eligible for removal, <f> last removal failed, <k> kept with unsaved work)` line (AISDLC-1108, AISDLC-1519)
gives the registered worktrees the last sweep saw (unregistered directories are ignored by the sweep and not counted), how many it
still classed removable, how many removals failed, and how many were kept as `keep-unsaved`; a following
`worktrees kept (unsaved work, triage handles them):` line gives the kept count, the age of the oldest and the task ids (AISDLC-1645). The numbers come from the last sweep's
record in `.git/ai-sdlc-sweep-status.json`; above the ceiling
(`hierarchy.worktrees.ceiling`, default 40) an `ALARM:` line follows. `--json` carries the same under `worktrees`.
A `gh calls last hour` line (AISDLC-963) gives the total `gh` calls in the last hour, the three largest callers by
`HIERARCHY_SESSION` and `N more` (AISDLC-1537; `--ids` lists every session, without the total), and the live remaining
quota for the core and graphql buckets (`gh api rate_limit`, not metered). The source is `<board-dir>/gh-calls.jsonl`, one
JSON line per call (`at`, `session`, `argv`, `exit`, `remaining` when `gh api -i` printed it; `error`, `rateLimited` and the hourly `quota` snapshot, see `gh-usage`), written by the runner in
`runtime/exec.ts` and by a `gh` shim that `up` puts first on each session PATH (`<board-dir>/bin/gh`, which execs the real
binary) for callers that spawn `gh` directly. Lines older than 8 days are dropped on each `status`. The dispatch tick skips its
GitHub reads (human-attention list, mark-ready, landing) and reports the skip when the lowest remaining bucket is below the floor
(default 300, override with `AI_SDLC_GH_QUOTA_FLOOR`). The gate workflow prints the Actions quota at the start (`detect`) and end
(`pr-ready`) of each run in the job summary.
The `INFLIGHT` column appends the pipeline phase in parentheses (AISDLC-1226, DEC-0392). `next-step` is the single
writer of progress: at every step boundary (`01-validated`, `05-dev-running`, `06-dev-done`, `07-reviewers-running`,
`10-signing`, `done`, or an abort) it refreshes the claim's `inflight/<task>.state.json` with `currentStep`, a fresh
`lastHeartbeat` and `phase` (`awaiting-developer`, `awaiting-reviewers`, `done` or `aborted`). The hooks module publishes
no executor state; `down`/`restart` answer the host's "Background work is running" exit dialog with "Exit and stop
tasks" instead of leaving the pane parked on it.
The `MODULE` column (AISDLC-1061) is the hierarchy hooks module's heartbeat for the session, read from
`<board-dir>/handoff/module-<name>.json` (`{state, reason, version, at}`): `loaded`, `refused: <reason>`,
`failing: <reason>` (dispatch host: the last tick returned no result; `loaded` is written only after a tick
returned one, AISDLC-1358; `up` and `restart` both record the directory they run the bins from in
`<board-dir>/handoff/cli-bin.json` (AISDLC-1709) and the module runs them from there, keeping the repository-relative path when there is no record),
`absent` (no file: the session has no hierarchy role, or the module never ran in it) or, for the dispatch
host only, `stale: ...` when its per-tick refresh stopped for two minutes. The module's `session.start`
gate writes the file through `$.process.run`; the dispatch role refreshes it on every tick. `up` ends by
waiting up to 60 seconds (two tick intervals) for the dispatch host to report `loaded`, else exits 1 naming
the reason and the fix (`--no-module-check` skips it); `ai-sdlc doctor` has the same check
(`hierarchy-module`). See Troubleshooting, "Module absent".

Hooks build line (AISDLC-1541): for each dispatch host (`operator-dispatch`) `status` prints
`hooks build: <name> loaded <n>, host <claude version>, checkout <m>`. `<n>` is `HOOKS_MODULE_BUILD`
(`ai-sdlc-plugin/hooks/hierarchy/executor.ts`) of the module the host loaded, written into its heartbeat;
`<m>` is the same constant in the checkout `status` runs from. A host that loaded an older build, or one
that predates build reporting (`loaded unknown (predates build reporting)`), ends in `STALE, reload with
\`cli-hierarchy restart <name>\``: the host still runs the code it loaded, so a fix on `main`(such as the
AISDLC-1507 reenter reply wording) does nothing until it is reloaded. Reload it with`cli-hierarchy restart operator-dispatch`(a fresh session loads the installed plugin; run`/plugin update`first when the installed plugin is older than the checkout). Bump`HOOKS_MODULE_BUILD`with any change under`ai-sdlc-plugin/hooks/hierarchy/`. No line is printed when the host wrote no heartbeat
(`absent`).
The `CONTEXT`column (AISDLC-1066) is the session's live context size in k tokens: the last assistant record's`usage`(input plus cache read plus cache creation) in its transcript`~/.claude/projects/<encoded cwd>/<sessionId>.jsonl`, found through the session id in the harness session
registry and read by seeking from the end of the file (at most 1 MiB, never the whole file). `OVER`follows the
value when it exceeds the role's clear threshold,`?`means the transcript could not be found, and`-`a
session whose window is gone.`status --json`carries`contextTokens`and`overThreshold`per session;`status`and`up`print one`warning:`line per session that is over. This catches the dead-module case: when the hooks
module is not loaded nothing rotates the session, so an executor sits at 450k to 966k context showing`busy`and`ENV ok`; the column makes that visible within an hour. The CLI only reports; rotation stays with the
module and the dispatch session.
The line `N unbriefed, M waiting (--ids lists them)`(AISDLC-1537) counts dispatchable open tasks under`backlog/tasks/`that are on no brief and not on the board (nothing would ever queue them); write a brief
for them.`waiting`ones have a dependency not done.`--ids`lists the ids and their dependencies instead.`held for planner:`and`blocked:`lines print one per item with or without`--ids`, and `--json` is the same
with or without it.

```bash
cli-hierarchy status [--json] [--check] [--ids]
```

`--json` prints one JSON object: `{ "rows": [ { "entry": <roster entry>, "state": "...",
"attached": true|false, "inflightTask": "AISDLC-N", "launchEnv": "ok|missing",
"nodeVersion": "22.23.2", "nodeMismatch": true, "module": { "state": "loaded|refused|failing|absent|stale", "reason": "..." }, "nextStep": "..." } ], "board": { "queued": n,
"inflight": n, "done": n, "failed": n }, "webhook": { "state": "up", "port": n, "pid": n }, "scheduler": { "state": "up", "pid": n } }`. Read-only. Exit code `0`; with `--check` it exits `1` when a stuck entry is older than `stuckAfterMinutes` (see below).

**Bounded watchdog section (AISDLC-1550).** The `watchdog` field is the latest gap-watchdog report with every row's `gaps` count and a new `pendingCount`, but only the 10 oldest `pending` items per row and the first 10 `deliveries` (`deliveriesCount` gives the full number). The full report stays in `<board>/watchdog-report.json`; without the bound a row with thousands of open items made `status --json` 2 MB. The bin also exits only after stdout and stderr drained (`exit-flush`), because `process.exit` cut a piped reader at 64 KB.

**Filing PRs are docs-lane (AISDLC-1235).** A `cli-file` filing PR, new (`ai-sdlc/file-<id>`) or `--update` (`ai-sdlc/update-<id>`), is a docs-lane PR even though its title names a task id. Its merge never marks the task landed and never writes or rewrites a `done/` verdict. `cli-file` and the reconciler share the prefixes from `pipeline-cli/src/hierarchy/filing-branches.ts`. To reverse a false landing, run `cli-dispatch remove-verdict --task-id <id> --from done --with-manifest --unland --reason <text>`; it removes the `done/` marker, verdict and manifest, appends the reason to `<board>/board-events.jsonl`, and refuses while the task has a merged code PR.

**Filing PRs land as docs (AISDLC-1374).** A PR from a filing branch (`ai-sdlc/file-*`, `ai-sdlc/update-*`, `docs/*`), including a decision filing PR (`ai-sdlc/file-dec-0422-opened-1200`, title `record DEC-0422 (planner)`), lands with `--source-kind docs`, in the landing pass (`createLander`) and in the reconciler's `arm`. Every other PR keeps `--source-kind backlog`. The docs lane refuses a PR whose diff touches a path outside the docs-only list, so a `file-*` branch that changes a source file is not landed. The decision id in the title is never read as a task id, and the PR is not routed to the planner. In a repository without GitHub auto-merge the reconciler runs no arm command and sends no "arm failed" notice; the landing pass squashes the PR once it is green and CLEAN.

**A failed verdict is retired only by the task's own code (AISDLC-1297).** Both the reconcile pass and the tick step `retireFailedLanded` share one predicate (`isOwnCodePr` in `pipeline-cli/src/dispatch/retire-landed.ts`). A verdict that names a `prNumber` leaves `failed/` only when that pull request lands, or when the task file is under `backlog/completed/` on `origin/main`. A verdict without a `prNumber` is retired by a landing of kind `task` (or unstated) whose head branch is not a filing or docs branch. A merged filing or docs pull request never retires a verdict, whatever kind its landing record carries. A task is retired as landed (from `failed/` or `blocked/`, by the reconcile pass, the tick step or `cli-dispatch retire-landed`) only when its file is in `backlog/completed/` on `origin/main`, whenever main can be read (AISDLC-1428).

**Landing retires a failed verdict (AISDLC-1158).** The verdict an executor wrote is a step record; only landing makes a task done. When the reconcile pass marks a PR landed, it moves that task's `failed/<id>.verdict.json` and `failed/<id>.manifest.json` to `done/`, adding `landedSha`, `landedAt` and `supersededCause` and keeping the original failed verdict under `supersededVerdict`. So `status`, `brief-status` and the handoff count a repaired, landed task as done, not failed. `cli-dispatch retire-landed` applies the same move to existing stale entries; it is idempotent and prints `{ "moved": [ { "taskId", "pr" } ] }`.

### Executor permission prompts (AISDLC-1549)

No human watches an executor pane, so a permission prompt there stalls the drain (AISDLC-1539.7 waited 16 hours on a dangerous-rm prompt). Executors run in `bypassPermissions`, but Claude Code still prompts for `rm`/`rmdir` on critical paths, commands flagged "Dangerous rm operation not ruled out", explicit ask rules, `AskUserQuestion` and MCP tools that need interaction. The `PermissionRequest` hook (`ai-sdlc-plugin/hooks/permission-check.js`) answers each at once when `AI_SDLC_HIERARCHY_ROLE=executor`. Planner, dispatch and interactive sessions are unchanged and their prompts still reach the operator. The first match wins:

1. A `blockedActions` match (for example `gh pr merge`) keeps its deny.
2. A Bash command with `rm`/`rmdir` (also inside `&&`/`;` chains and after `cd`) is **allowed** when every target resolves inside the task worktree, the session scratchpad, or a subdirectory of the OS temp dir. A glob must expand under such a directory, never at the temp root; the temp scope is a strict subdirectory of the OS temp dir (`/tmp`, `/private/tmp`, `os.tmpdir()`), so `rm -rf /tmp/*` is denied while `/tmp/q/*` is allowed. A backslash-newline continuation is joined before the check, a `cd`/`pushd` argument holding a newline leaves the directory unknown, and an assignment-only `HOME=` segment marks the whole chain unconfined. Every `cd` before the `rm` must be joined with `&&`. Anything else is **denied**, including a target that cannot be resolved (`"$X"`, `~`, `xargs rm`, `bash -c`). The deny reads: "Executor prompt auto-denied: rm targets must be explicit paths inside <worktree> or a temp subdirectory, and a cd before rm must be joined with &&. Rewrite the command."
3. Any other request, `AskUserQuestion` included, is **denied** with "Executor prompt auto-denied (no human watches executor panes): <tool> <summary>. Use a command that runs without a prompt, or report the step in the verdict notes."

Every auto-decision is appended to `<board>/audit/executor-permission.jsonl` (decision, kind, tool, short input, worktree, session), so a new prompt class is visible there.

**Backstop.** `cli-hierarchy status` reads each executor pane; a Claude Code permission dialog (`❯ 1. Yes`, a `No` option or `Esc to cancel`) shows as `blocked on permission prompt` and no longer counts as idle. Status records the executor in `<board>/permission-blocked.json`, and the gap watchdog lists it under component liveness in its next report. The marker is refreshed on every status run: an executor keeps its first-seen time while its pane still shows the dialog, and the entry (or the whole file) is removed on the first run that no longer sees it, so a stale marker never outlives one status tick.

### Drain stall (AISDLC-1101)

Each dispatch tick checks for a drain that stopped moving: eligible queued work, an idle executor holding no
inflight task, and an unchanged board (queue, inflight, done and failed counts) for longer than
`stallAfterMinutes` (default 30, set in `<board-dir>/config.json`). It writes one record to
`<board-dir>/drain-stall.json` (opens and closes are appended to `drain-stalls.jsonl`), names the stage that
did not run (`clear-and-wake-after-verdict`, `wake-after-ingest`, `claim` or `wake`) and sends one `drain-stall`
report to the planner. `cli-hierarchy status` prints the open stall as a `drain-stall:` line (and `drainStall` in
`--json`). The record closes by itself when the board moves or the condition lapses. Nothing is recorded while
the board is held.

### A reaped claim is never restarted from zero (AISDLC-1219, DEC-0392)

No claim is reaped by heartbeat age (AISDLC-1218, AISDLC-1416, DEC-0392): a step longer than 30 minutes used to be failed while the
executor was working (AISDLC-1209), and a developer subagent writing for 20 minutes was reaped mid-write (AISDLC-1407).
Liveness comes only from the three signals DEC-0392 names:

1. Pane death requeues the claim at once through the `pane-exited` hook (AISDLC-1217).
2. A terminal phase (`done` or `aborted`) with no verdict in `done/` or `failed/`, and no live `next-step` under the holder,
   is reaped by the tick; a `done` claim only after `terminalGraceMs` (AISDLC-1226, AISDLC-1230).
3. A wedged developer round ends on its step-owned budget in `next-step` (AISDLC-1219), which reports `iterate-needed` and
   keeps the worktree.

The terminal reap writes the `failed/<id>.diagnostic.json` record (cause `idle-with-claim`), clears the holder and sends the
task back through `requeueFailed` (still limited by `DEFAULT_REQUEUE_RETRY_LIMIT`; a refusal leaves the failure record and the
progress line says `not re-queued`). A claim in `awaiting-developer` or `awaiting-reviewers` is never reaped, whatever its
heartbeat age; the enqueue wake skips any executor holding a non-terminal claim.

### Every failed verdict reaches a terminal state (AISDLC-1156, DEC-0291)

A pipeline that depends on a human noticing a failure is a workflow failure. The tick checks one invariant
(RFC-0051 section 8 amendment): every failed verdict ends in exactly one of (i) repaired and re-queued or
delivered, (ii) a Decision Catalog entry with a timebox and an autonomous fallback, (iii) an operator
notification with a deadline. A failed verdict that carries `signedAt` or a review record and a PR number, and
is in none of those states past `stuckAfterMinutes` (default 60, set in `<board-dir>/config.json`), opens a
`stuck-pr` stall (PR number, head sha, cause) in `<board-dir>/stuck-prs.json`. Opening it files one
`operational` Decision with a timebox (`stuckDecisionTimeboxHours`, default 4) whose autonomous fallback is the
repair command, raises one desktop notification and sends one `drain-stall` report to the planner. A second
open on the same PR and head is a no-op; the stall closes when the PR is delivered, landed or re-queued.

A repair that pushes a signed task PR finishes itself: after a successful `rebase-push` (or `drop-chores`) the
playbook verifies the attestation at the pushed head, flips the PR ready through the shared mark-ready path,
and writes a `delivered` verdict with `signedAt` and `prNumber`. The failed verdict moves to `failed/history/`.
Any refusal (verify fails, mark-ready refused) escalates.

`route-to-planner` is not a terminal state: a routing with no state change for `stuckAfterMinutes` re-escalates
once per window as a stall in the reconcile report (`stalls`) and fires a desktop notification.
`cli-hierarchy status` prints the stuck entries under a `stuck:` heading (PR, cause, age, which terminal
states are missing: `repair-or-delivery`, `decision`, `notification`), and `cli-hierarchy status --check`
exits `1` when any entry is older than `stuckAfterMinutes`.

### `pane-exited`

`cli-hierarchy pane-exited <session>` records the exit of a spawned executor's pane (AISDLC-1217). The tmux
`pane-exited` hook installed by `spawn` runs it; run it by hand only to repair a missed exit. It does nothing while
the session is still live, and a second call for the same session does nothing. See Stall thresholds below.

### Stall thresholds (AISDLC-1103)

The stall reaper has no threshold (AISDLC-1218, DEC-0392): `staleMs`, `AI_SDLC_DISPATCH_STALE_MS` and the `stall` block of
`pr-lifecycle.yaml` are removed. It reads the claim's pipeline `phase` and `lastHeartbeat` (AISDLC-1226), for every worker, roster or ephemeral.
There is no grace for a dead holder: `spawn` installs a tmux `pane-exited` hook that runs
`cli-hierarchy pane-exited <session>` (AISDLC-1217, DEC-0392). It writes a `failed/` diagnostic with
`cause: executor-exited`, returns the claim to `queue/`, clears the heartbeat and drops the roster entry; a
second call finds nothing inflight and does nothing. `down` removes the hook before it asks a session to
exit, so a requested stop is not an exit. The `gone` state in `status` is display only.

### `stall-notice`

An alert-only check for a drain that stopped moving (AISDLC-871). With eligible queued work and
no new verdict and no moved heartbeat for N minutes it raises one desktop notification
(`osascript` on macOS, `notify-send` elsewhere) and appends one line to
`<board-dir>/stall-digest.log`. The same stall is reported once: the progress timestamp it was
reported for is kept in `<board-dir>/stall-notice.json`, so a second run says nothing until
something moves and stalls again. An empty queue or recent progress sends nothing. It never
relaunches a session, never sends keys or messages to one and never starts a model, so it spends
no tokens.

```bash
cli-hierarchy stall-notice [--minutes <n>]
```

`--minutes` overrides the default of 45. It prints one JSON object (`action`, `reason`,
`idleMinutes`). Exit code `0`. Run it on a timer, for example every 10 minutes from cron:

```cron
*/10 * * * * cd /path/to/repo && node pipeline-cli/bin/cli-hierarchy.mjs stall-notice >> /tmp/stall-notice.log 2>&1
```

or from a launchd agent (`~/Library/LaunchAgents/io.ai-sdlc.stall-notice.plist`) with
`ProgramArguments` of `node`, `pipeline-cli/bin/cli-hierarchy.mjs`, `stall-notice`,
`WorkingDirectory` set to the repository and `StartInterval` `600`.

### `webhook`

The local GitHub webhook receiver (RFC-0054, AISDLC-880). A delivery is a trigger, never a fact:
after the `X-Hub-Signature-256` HMAC check the receiver writes one event record into
`.ai-sdlc/dispatch/events/` (create-if-absent, named by `<repo>#<pr>@<headSha>:<kind>:<deliveryId>`,
URL-encoded) holding `repo`, `pr`, `headSha`, `kind`, `deliveryId` and `receivedAt`, and nothing else.
A replay of a delivery id returns 200 and writes nothing; a missing or wrong signature returns 401 and
writes nothing. After a record is written, deliveries for the same `(pr, headSha)` are debounced for 5 s
and then the file `.ai-sdlc/dispatch/.reconcile-wake` (the file `reconcile --watch` polls) is touched, once. A replayed delivery id or a failed signature touches nothing. The receiver never classifies or acts.

```bash
cli-hierarchy webhook up [--port <n>] [--feed gh-forward|tunnel|none [--feed-pid <pid>] [--feed-agent <label>]]
cli-hierarchy webhook rotate-secret
cli-hierarchy webhook status [--json]
cli-hierarchy webhook down
```

Per-board isolation (AISDLC-1376): every repository on a machine has its own receiver, `gh`
forwarder agent and `webhook.json`, and one board's run never touches another's. (1) The forwarder
agent's `gh` is the real `gh`: every board's `.ai-sdlc/dispatch/bin` wrapper directory is dropped from
the agent PATH, not only this board's. (2) `webhook up` writes a `webhook-starting` marker in the board
directory before it spawns a receiver; a second `up` within 30 s logs "already starting" and spawns
nothing, and the receiver removes the marker once it has bound and recorded itself. (3) A receiver
deletes `webhook.json` on stop only when the record names its own pid (or no record exists); an orphan
leaves the live receiver's record in place.

**The secret (AISDLC-1705).** Each repository has its own secret file,
`~/.ai-sdlc/webhook-secrets/<board-dir-name>-<hash>` (mode 0600, outside the working tree, never committed).
`webhook up` with the supervised `gh-forward` feed (the recorded one, or `--feed gh-forward` without
`--feed-pid`) creates a random 32-byte secret there when none exists; if a receiver was already running,
it and the forwarder are started again with it. Order of sources:

| Feed                                  | Source                                                 |
| ------------------------------------- | ------------------------------------------------------ |
| `gh-forward`, `none` or none recorded | the secret file, else `AI_SDLC_WEBHOOK_SECRET`         |
| `tunnel`                              | `AI_SDLC_WEBHOOK_SECRET` only (GitHub's hook holds it) |

So a process started with an old variable neither writes the old value back into the agent file nor
reports it as out of date, and `up`, `restart`, `status`, `doctor` and repair need no variable once the
file exists. A host with only the variable and no supervised feed behaves as before. A secret file that
is a symbolic link, is readable by group or others, is empty or is not a regular file is refused with a
message naming it, and the variable is not used in its place. A hand-started forwarder (`--feed-pid`)
must be given the file's value when a file exists. No command, log line or status output prints the
secret.

`gh webhook forward` takes the secret only as `--secret`, so the value is still a process argument (and
is in the agent plist, mode 0600): other processes of the same user can read it with `ps`. The receiver
binds to `127.0.0.1`, so a leaked secret lets a process on the same host forge a delivery, not the
network.

**Rotating.** `cli-hierarchy webhook rotate-secret` writes a new secret, restarts this repository's
receiver and forwarder, pings the forwarder's `cli` hook and exits 0 only after the receiver accepts a
correctly signed delivery (about a minute at most). Otherwise it puts the previous secret back, restarts
both and exits non-zero. It needs the supervised `gh-forward` feed on macOS. For a tunnel, change the
variable and the hook on GitHub yourself.

Without a secret `webhook up` does nothing and dispatch stays poll-only (not an error). The
receiver binds to `127.0.0.1` only, on `--port` or `AI_SDLC_WEBHOOK_PORT` (unset: the receiver scans upward from the recorded port or the configured default, 8765), at path
`/webhooks/github`. `cli-hierarchy up` starts it when there is a secret (and always starts the reconcile scheduler that consumes its wake file, see `up`). Subscribed event kinds:
`pull_request`, `check_suite`, `check_run`, `workflow_run`, `status`, `pull_request_review`, `push`
(a default-branch push wakes dispatch when main moves, AISDLC-1379). `webhook up` on a running receiver
reinstalls a forwarder agent whose `--events` differ from this list (AISDLC-1399).

Several projects on one host (AISDLC-1254): without `--port` or `AI_SDLC_WEBHOOK_PORT`, `webhook up` picks the
port itself. It starts from the port recorded in the board dir's `webhook-port` file (else `spec.webhook.port`,
default 8765) and takes the first port that binds, scanning 20 ports upward, so a second project's receiver lands on
8766 while the first holds 8765. The receiver binds first; only then are the port written to `webhook-port` and the
forwarder installed or re-pointed at the bound port, and a bind lost to another process retries on the next port.
Every start (`up`, a dispatch restart, `restart --all`) carries the recorded feed forward, and `restart --all` waits
for its own receiver to release the port, then rescans if another process holds it. A recorded machine-wide launch
agent (`io.ai-sdlc.webhook-forward`) is replaced by the per-board one. Repair with no recorded port installs nothing; `webhook status` prints the full target URL (`target http://127.0.0.1:<n>/webhooks/github`).
`--port` and `AI_SDLC_WEBHOOK_PORT` pin the port and win over selection (a held pinned port is an error). When no
candidate is free, or the receiver loses the bind, `webhook up` exits non-zero naming the port and its owner
(`lsof`) and `webhook status` reports `webhook: collision (...)` instead of "not running" until the next
successful start. The forwarder launchd label is per project
(`com.ai-sdlc.webhook.<board-dir-name>-<hash>`, derived from the board dir), so two projects never collide.

Prerequisites for the feed: the `gh webhook` extension (`gh extension install cli/gh-webhook`) and permission to manage hooks on the repository (admin). A board with no recorded feed gets no events: `up` and `restart` print one line saying so and naming `cli-hierarchy webhook up --feed gh-forward`, and `status` reads `feed none`. Forwarder liveness comes only from this board's own record, never a process-name match.

Reaching it from GitHub: `cli-hierarchy webhook up --feed gh-forward` (AISDLC-1207) installs and loads a
launchd agent (`com.ai-sdlc.webhook.<project-slug>`, KeepAlive, plist in `~/Library/LaunchAgents`, mode 0600) that runs
`gh webhook forward --repo <owner>/<repo> --events pull_request,check_suite,check_run,workflow_run,status,pull_request_review,push --url http://127.0.0.1:<port>/webhooks/github --secret <secret>`,
so the feed survives a closed terminal, sleep and a network drop. The hook secret must equal the receiver's, or
every delivery is a 401; both read it from the source above. Before loading, `webhook up`
deletes stale hooks named `cli` on the forwarder url (a forwarder that died uncleanly leaves one, and the next start
fails with `HTTP 422 Hook already exists`). Each such hook is pinged first and is deleted only when its own ping delivery
is not answered with 2xx; no other hook is touched. `webhook status` reads the
feed from the agent label (`launchctl print`), not a recorded pid, and `webhook down` unloads the agent, deletes
the plist and removes any leftover `cli` hook. Without launchd (Linux, Windows) `webhook up` prints the forwarder
command and loads nothing: run it under your own supervisor (a systemd unit with `Restart=always`, or a restart
loop) and delete the `cli` hook before each start.

**`launchctl bootstrap` error 5 (AISDLC-1256).** launchd answers `Bootstrap failed: 5: Input/output error` when a job
with the same label is already loaded (a stale entry from a crash or an earlier session) or the plist path moved under
the label. `webhook up` runs `launchctl bootout gui/<uid>/<label>` and retries bootstrap once. If the retry fails it
prints the launchctl stderr, the plist path and the two manual commands (`launchctl bootout gui/<uid>/<label>`,
`launchctl bootstrap gui/<uid> <plist>`), starts the receiver in the foreground session anyway and exits non-zero:
the feed works until logout but is not persisted. `webhook status` prints `persisted: launchd <label>` or
`persisted: no (<reason>)`, read from `launchctl print gui/<uid>/<label>`. A job that is loaded but not running reads
`persisted: no (<label> loaded, not running (last exit 126))`.

**Self-repair (AISDLC-1299).** When the feed is `down` or `degraded` because the forwarder is dead (including a
loaded job that is not running) or no event has arrived while a pull request changed, the dispatch tick repairs it
before any decision is opened. It applies only to a launchd-supervised `gh-forward` feed on macOS; with a `tunnel` or
`none` feed, or without launchd, it makes no `launchctl` call. The step runs `launchctl kickstart -k
gui/<uid>/<label>`, or, when the installed agent file differs from the current shape (or a different secret) and
there is a secret, rewrites and reloads it as `webhook up` does. At most 3 attempts in 60 minutes, at
least 5 minutes apart; each is recorded in `<board-dir>/webhook-health.json`. A decision is opened only when the
attempts are used up or the agent file is out of date with no secret; its body lists the attempts and the tail
of `webhook-forward.log` with the secret redacted (the secret is never written to the state file either). An arriving
event returns the class to `healthy`, resets the attempt count and answers the open decision. A forwarder that dies on
a websocket drop (`close 1006`) leaves its hook on GitHub and every launchd restart fails with
`HTTP 422 Hook already exists`. When the forwarder log shows that loop, the repair pings each `cli` hook on the
forwarder url and deletes it unless its own ping delivery (the first `ping` in `hooks/<id>/deliveries` that was not listed before the ping, polled for a bounded 3 x 2 s) was answered with 2xx, before the restart. No new delivery in that time, or an unreadable delivery list, keeps the hook (AISDLC-1713); `webhook up` and `webhook down` judge the same way, and a per-board lock keeps two repairs from running at once. Without the loop it
sends no ping and no delete, so a live forwarder on another machine is not removed for a quiet repository. Each attempt
records why a hook was kept or the cleanup failed, and the decision says a hook was removed only when one was. A record with feed `none` is repaired too when
this board's own agent plist exists and the log shows one of those failures; a `gh-forward` record with no `agent` (and no
`--feed-pid`) is also repaired when its forwarder reads as dead. A successful repair records `gh-forward`
with the agent label. When that job is already running, its plist is current and the log shows no 422 loop, a `gh-forward`
record only gets the label: the job is not restarted (AISDLC-1802). The repair never asks the operator to restart the service: the escalation point is the decision
opened after 3 attempts in 60 minutes did not restore deliveries, or when the repair is blocked (no recorded port, or
an out-of-date agent file with no secret).
A named tunnel (for example Cloudflare Tunnel) pointing at
`127.0.0.1:<port>` (the selected port) is the alternative for daily use (`--feed tunnel`).

**Forwarder agent hardening (AISDLC-1285).** Four rules keep a crash-looping agent from reading as healthy:

1. The plist runs the real `gh` by absolute path as its first program argument (no `/usr/bin/env`), and its `PATH` is the session `PATH` without the board's `bin/` directory, which holds the `gh` call-counting wrapper that launchd cannot read inside a repository under `~/Documents` (`Operation not permitted`, exit 126). When the only `gh` is that wrapper, or none is installed, `webhook up --feed gh-forward` exits non-zero naming the missing `gh`.
2. "Alive" means launchd has the job running (`state = running` in `launchctl print`), not merely loaded. A job in `state = spawn scheduled` is not alive: the forwarder signal is `dead`, the health class is `degraded`, and a health episode stays open (no `operator-answered` event is written).
3. After the bootstrap `webhook up` checks the job is running. If not, it exits non-zero, prints the tail of `webhook-forward.log` and the last exit code, and does not print `forwarder agent <label> loaded`. `webhook status` prints `persisted: no (<label> loaded but not running: state = ..., last exit code = ...)`, never `persisted: launchd`, for such a job. The label of a bootstrapped job is still recorded, so health reads `healthy` once launchd starts it and events arrive, with no second command (AISDLC-1802).
4. The receiver records deliveries refused for a bad signature in `<board-dir>/webhook-refused.json`. While one is newer than the newest accepted event the health class is `degraded` and the reason names the secret mismatch; an accepted event clears it.

**Health (AISDLC-1157).** A live receiver pid does not prove events arrive: the forwarder is a separate
process on the operator's account. `webhook up --feed <kind>` records the feed (and optional `--feed-pid`)
in `.ai-sdlc/dispatch/webhook.json`; without a record the forwarder is found by a process match
(`pgrep -f 'gh webhook forward'`). `webhook status` and `cli-hierarchy status` compute one class from five
signals: receiver pid, port answering on `127.0.0.1`, age of the newest file in `events/`, PR activity
without an event (a PR in `pr-snapshot.json` changed head or appeared (a merge or close is not counted: pruning removes its events), tracked in
`webhook-pr-activity.json`, within the window and no event names it) and forwarder alive.

| Class      | When                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `healthy`  | Events arrive, or no PR changed in the window (signal `quiet`: silence is expected).                                            |
| `degraded` | No event for `staleAfterMinutes` (30) while a PR changed in that window, or the forwarder pid is gone while the receiver is up. |
| `down`     | Receiver pid or port dead, or no event for `downAfterMinutes` (120) with PR activity in that window.                            |

**The `/health` probe (AISDLC-1762).** The receiver is asked who it is, and a probe without an identity is one of
three results:

| Result         | Meaning                                  | Class                                                                        |
| -------------- | ---------------------------------------- | ---------------------------------------------------------------------------- |
| `refused`      | Nothing listens on the port.             | `down`                                                                       |
| `wrong answer` | Something answered, but not as expected. | `down` (another board's receiver is also `down`)                             |
| `timeout`      | No answer in time, as on a loaded host.  | `unverified` while the recorded receiver process is alive, else `down` (pid) |

`unverified` neither opens nor closes an episode. When timeouts continue for 10 minutes and no event arrives in that
time, the class is `down`; a gap of more than 10 minutes between two probes starts the count again. The series is kept
in `<board-dir>/webhook-probe-timeout.json`. During a shorter series `webhook up` treats the receiver as running and
starts no second one.

The thresholds are `spec.webhook.staleAfterMinutes` and `spec.webhook.downAfterMinutes` in
`.ai-sdlc/pr-lifecycle.yaml`. The dispatch tick reads the class once per tick and reports to the planner
(a report of kind `webhook-health`) only when the class changes. Entering `degraded` or `down` files one
operational escalation per episode (`cli-decisions escalate --route operational` shape, scope
`webhook-health:<since>`) and fires the stall-notice channel once; returning to `healthy` closes the
episode with a note.

**When a record closes.** A record is withdrawn on a `healthy` pass when an event was received after its episode
started. The episode start is saved to `webhook-health.json` before the decision is opened, and the decision id after
it. A record left open while that file reads `healthy` is withdrawn too: the tick reads the decision catalog only when
the catalog changed since it last found no open record. Without a later event the record stays open.

The fix is operator-only (it touches the operator's account and network): reinstall the
forwarder agent with `cli-hierarchy webhook up --feed gh-forward`,
re-register the repository hook, or `cli-hierarchy webhook up` when the receiver itself is down. Meanwhile dispatch
polls `gh` (about 2,700 calls an hour), which is the cost a degraded feed hides.

### How planner notices arrive (AISDLC-1373)

Reconcile (routed PRs, red main, docs bumps, auto-enqueue), the escalation writer and the canary all
send through one notifier, `createPlannerNotifier`. When the planner recorded a socket address in
`<board-dir>/handoff/address-<planner-name>.json`, the notice goes over that socket and never touches
the pane. Otherwise the notice is typed into the planner pane, but only when the composer is empty.
If the composer holds text the operator is typing, nothing is typed and no `Enter` is sent; the send
fails, the item stays undelivered, and a later pass retries it.

#### Which notices wake the planner (AISDLC-1969)

Each notice the dispatch module sends to the planner has one of two classes. The sender sets the class in code. A notice with no class needs action, so a new or unknown sender is never silently held.

| Class | Notices |
|---|---|
| Needs action | escalations; PRs routed to the planner; tick failures and repeated refusals; unusable `status --json`; stalls, restarts, teardown failures, drain stalls and stuck PRs; canary failures and errors; webhook failures; human-attention rows; decision notices and operator vetoes; KPI requests, opened episodes and routed alarms; a watchdog report with a gap the planner has not received; messages an executor addressed to the planner; reenter replies and dropped reenter requests; finished briefs; any other notice |
| Information | `blockers changed`; progress lines; budget pacer held or lifted; loop canary started or passed; pipeline canary green; KPI delivery, closed and no-answer-needed lines; `drain-stall closed`; `stuck-pr closed`; re-entered to rebase; webhook back to healthy; a watchdog repeat whose gaps the planner has all received before |

**Trigger rule.** A message is sent only when the box (`handoff/notices.json`) holds at least one notice that needs action. It lists those first, then everything kept, under the label `information:`, with only the newest line of each state (budget held and lifted are one state). Information alone is never sent, not even after 60 minutes; the 60-minute resend applies only to a message that held a notice needing action. `cli-hierarchy orient --role planner` lists what waits under `waiting notices:`. Commands (`enqueue`, `rotate`, `reenter`) and other recipients are not affected.

An unchanged watchdog repeat therefore does not wake the planner. A gap that closed, with no new gap beside it, does not wake it either. The gap stays in `cli-hierarchy status`.

### `attach`

Show one agent in this terminal: `switch-client` when `TMUX` is set, `attach-session`
otherwise.

```bash
cli-hierarchy attach <name>
```

`<name>` is the tmux window name, the registered name or the unqualified role name. An
unknown name exits 1 and lists the valid names; no name exits 2. Exit code otherwise is the
tmux command's.

### `terminals`

Generate a VS Code `tasks.json` with one dedicated terminal per agent, each running
`node <abs path of cli-hierarchy.mjs> attach <name>` (command `node` plus an `args` array, so
it works where `cli-hierarchy` is not on `PATH` and survives spaces in the path), and a
compound task `hierarchy: open all agents`. Each agent task is `isBackground` with
`echo: false`, `clear: true`, and the file carries the `ai-sdlc.generated` marker that lets
`up` regenerate it.

```bash
cli-hierarchy terminals --vscode [--out <dir>] [--force] [--print]
```

| Option        | Meaning                                                   |
| ------------- | --------------------------------------------------------- |
| `--vscode`    | Required; the only supported target (without it, exit 2). |
| `--out <dir>` | Output directory (default `./.vscode`).                   |
| `--force`     | Replace an existing `tasks.json`.                         |
| `--print`     | Print the JSON to stdout instead of writing a file.       |

Writes `<out>/tasks.json` atomically; refuses an existing file without `--force`. Exit `0`,
or `1` on a refusal.

### `sweep-worktrees`

Remove the leftover directories under `.worktrees/` using the same disposition rules as the
dispatch tick (AISDLC-1108; see [Worktree sweep](#worktree-sweep-aisdlc-1108)). `/ai-sdlc:cleanup`
calls it, so the manual and the automatic path agree.

```bash
cli-hierarchy sweep-worktrees [--dry-run]
```

`--dry-run` lists what would go and removes nothing. Prints one line per worktree with its
disposition, the kept-unsaved count with the oldest age, and a total. Branches are never deleted. Exit `0`, or `1` when a removal failed.

### `triage-worktrees`

Run the triage of kept worktrees that the sweep dispatches (AISDLC-1645; see
[Triage of kept worktrees](#triage-of-kept-worktrees-aisdlc-1645)). It acts only on worktrees the
sweep has dispatched, and prints a JSON report.

```bash
cli-hierarchy triage-worktrees
```

### `orient`

One budgeted orientation for a role (AISDLC-1546): the planner's `status`, `brief-status`, dispatch peek, design decisions and digest steps in one call of at most 8,000 characters. See "Orientation" in the Planner session reference.

```bash
cli-hierarchy orient --role planner
```

Free-text answers waiting for a proposal (AISDLC-1663) are listed under `answer proposals:`; see [`decision-authority.md`](decision-authority.md). Open research requests (AISDLC-1662, `requested` or `running`) are listed under `research requests:`; see "Research requested from the desktop app" in [`decision-authority.md`](decision-authority.md).

### `brief-status`

Print each unfinished brief under `<board-dir>/briefs/` with how many of its tasks hold a verdict in
`done/`. The planner command uses it for the open-briefs step.

```bash
cli-hierarchy brief-status [--all]
```

Prints `<brief>.md: <done> of <total> task(s) done` per brief with work not done and
`<brief>.md: unreadable (...)` for a brief that does not parse, then
`N finished briefs hidden (--all lists them)` (AISDLC-1537). `--all` prints every brief and no hidden
count; `--json` has no JSON form here and prints the same as `--all`. `No briefs yet.` when there are
none. Exit `0`.

### `brief`

Write a dispatch brief (waves and sequence groups) from task metadata, and optionally tell
the dispatch session about it.

```bash
cli-hierarchy brief --tasks <id,...> | --rfc <RFC-NNNN> [--out <path>] [--force] [--notify]
```

| Option             | Meaning                                                                       |
| ------------------ | ----------------------------------------------------------------------------- |
| `--tasks <id,...>` | Task ids to include.                                                          |
| `--rfc <RFC-NNNN>` | Include every open task that references the RFC.                              |
| `--out <path>`     | Write to this file as it is, with no draft step.                              |
| `--force`          | Replace an existing brief.                                                    |
| `--notify`         | Confirm the brief: publish it, then message the dispatch session it is ready. |

**Draft, then confirm (AISDLC-1724).** Without `--notify` the brief is a draft at
`.ai-sdlc/dispatch/briefs-draft/<slug>.md`. The dispatch loop never reads that folder, so edit the
draft for as long as needed. Run the same selection with `--notify` to confirm it: the edited file is
validated, moved into `.ai-sdlc/dispatch/briefs/` with an atomic rename, and dispatch is messaged. An
invalid draft is refused with the parse error and stays in `briefs-draft/`. The move stands when the
message fails; running `--notify` again only sends the message, and the loop queues a brief once.
With no draft, `--notify` generates and publishes in one step. `--force --notify` regenerates,
discarding the draft's edits. Briefs written by `cli-file` go straight to `briefs/`.

Prints `wrote <file>` or `kept existing <file>`, then `notified '<dispatch name>'` with
`--notify`. Exit `0`, `1` on a refusal (unknown task, brief exists without `--force`, invalid draft,
no running dispatch session for `--notify`).

```bash
cli-hierarchy brief --rfc RFC-0051            # draft
cli-hierarchy brief --rfc RFC-0051 --notify   # confirm
```

**Auto-enqueue of a landed filing (AISDLC-1242).** When a `cli-file` filing PR (`ai-sdlc/file-<id>`) merges, the next reconcile tick enqueues the task from its one-task brief `tasks-<id>.md` (wave and priority from the brief) and types one line into the planner session: `auto-enqueued <id> from tasks-<id>.md (filing #<pr> landed)`. A `dispatchable: false` or blocked task, an `--update` filing and a task already on the board are left alone with no line; `brief --notify` remains for multi-task briefs.

**Batch filing (AISDLC-1800).** `cli-file task <path>... --pr` files several new tasks as one
commit on one branch `ai-sdlc/file-<first id>-batch-<count>` and one PR. Every file passes the
same checks as a single filing first; when any fails, nothing is filed and each failure is listed.
The PR body lists every id; the title does too, unless the list is too long for a commit header,
and then it gives the count and the first and last id. The batch gets one brief
`tasks-<first id>-batch-<count>.md` with one entry for each dispatchable task, and its landing
enqueues each of them. `cli-file rebase <id> --pr` with any id of the batch rebuilds the whole
batch, and so does `--update` on one task while the PR is open. `--update` (for a task on main)
and `--fixes-pr` take one file. A call with one file is unchanged.

**All-blocked tasks are never briefed or enqueued (AISDLC-1482).** When a task's `references`
plus `creates` is non-empty and every entry matches a `constraints.blockedPaths` glob in
`.ai-sdlc/agent-role.yaml` (matched like the `enforce-blocked-actions` hook: `**` crosses
directories, `*` stays within a segment, case-insensitive), no executor may make any of its
change. `cli-file task --pr` then writes no auto-brief and prints one line naming the task, the
matched paths and the next step (add `dispatchable: false`, or route the change to the operator);
the filing PR is still opened. Auto-enqueue leaves such a task off the board even when a
hand-written one-task brief exists, and logs the same line once to stderr (a marker under
`.ai-sdlc/dispatch/blocked-only-skips/` keeps it from repeating). A task with at least one path
outside `blockedPaths`, or with no references, is briefed and enqueued as before: the executor does
the allowed part and escalates the rest. There is no per-task blockedPaths exemption.

**Local filing branch (AISDLC-1221).** After a successful push and `gh pr create`, `cli-file --pr`
removes the `.worktrees/file-<id>` worktree and the local `ai-sdlc/file-<id>` branch it created, so
a later filing for the same id (`cli-decisions add` then `answer`) is not refused. The remote
branch and the PR remain. If the local sha differs from the pushed remote sha, the branch is kept
and one warning is printed.

**Auto-brief (AISDLC-930).** `cli-file task <path> --pr` also writes
`.ai-sdlc/dispatch/briefs/tasks-<id>.md` on the local board: one entry, no `after`, wave 1,
priority from the task frontmatter. The next tick ingests it, so a filed task reaches the
board without a planner pass. `--no-brief` skips it. A `dispatchable: false` task, one with
`blocked.reason`, and an existing brief of that name get none. A task already on the board is
skipped on ingest, so a later hand-written brief naming it is harmless. Still write a brief by
hand when the task has dependencies (`after`), belongs to a sequence group, or needs a hold:
use `--no-brief` and `cli-hierarchy brief`.

**`dependencies:` are read from the task file (AISDLC-1027, AISDLC-1982).** A queued manifest
stores in `after` only an explicit order (a brief, `enqueue --after`, or a blocker named by a
dependency preflight that the board did not see). The claim check, `board`, the blocker lines,
held triage and the handoff add the `dependencies:` the task file has now, so a change of the file
reaches a task that is already queued. A task file that cannot be read holds the task, and the
reason names the file. A dependency counts as met only once it has **landed**: a completion marker
or a success verdict stamped `landed` in `done/`, or its task file Done on `main`. A
delivered-but-unlanded dependency holds the claim (`waiting for <id> to land`), the same test the
executor's dependency preflight applies, so the board never offers a claim the preflight will
refuse.

A manifest queued before AISDLC-1982 holds copied ids in `after`, which look like an explicit
order and still hold the task. To drop a removed dependency from it, run
`cli-dispatch dequeue` and then `cli-dispatch enqueue` for the task.

### `down`

End sessions, return their inflight manifests to `queue/`, close their windows and update
the roster.

```bash
cli-hierarchy down [<name-or-role> | --role <name-or-role>]
```

Inside the hierarchy, recycle an idle or stuck executor with `restart <name>` (the session comes
back) and remove a dynamic executor with `down <name>`; never with a bare `down`. A bare `down`
from a roster session is refused (exit `2`), and `down <name>` / `restart <name>` refuse the calling
session itself (AISDLC-1106). A full teardown is an operator action from outside the roster; it
stops executors first, then dispatch, then the planner last.

The positional name and `--role` are equivalent. `--role` stops one session by name (`executor-beta`) or a role (`executor` selects all
executors); with no option every session stops, with no confirmation question, and the reconcile scheduler (the poller of `<board>/.reconcile-wake`) is stopped too. Each session is asked to exit and gets a
grace period; a window that stays open is closed by pane id. A session that does not carry
the ownership marker, or whose recorded pane no longer belongs to it, is refused and left
in the roster. Effects: manifests held by a stopped session move from `inflight/` to
`queue/`; stopped entries are removed from `hierarchy.json`. Exit `0`; `1` when any
session was refused or `--role` matches nothing.

### `loadout`

Chooses the MCP servers, plugins and claude.ai account connectors each role loads
(AISDLC-1740). A change needs no commit and no PR: it applies at the next start of a session
of that role, whether by `up`, `spawn`, `restart` or the watchdog.

```bash
cli-hierarchy loadout                                      # per role: on, available, running
cli-hierarchy loadout set executor --mcp backlog=off       # repeatable
cli-hierarchy loadout set executor --plugin slack=off
cli-hierarchy loadout set dispatch --connectors off
cli-hierarchy loadout set executor --plugin slack=on --apply [--wait <sec>]
```

The settings live in the `sessions` section of `<board>/config.json` (local to this machine and
not in git, like `executors.max`), with one optional entry for `planner`, `operator-dispatch`
and `executor`:

```json
{
  "sessions": {
    "executor": { "mcpServers": [], "plugins": { "slack@slack": false }, "connectors": false }
  }
}
```

- `mcpServers`: the names of the servers to load. A user or project server has its own name; a
  plugin server is `plugin:<plugin>:<server>` (the bare server name works when it is unique).
- `plugins`: plugin name (`name` or `name@marketplace`) to `true` or `false`.
- `connectors`: whether claude.ai account connectors load.

A setting that is absent keeps the default, and a role with no entry launches with the command
line it had before. `set` removes a setting that equals the default, so switching something off
and on again restores the untouched launch.

How a launch applies it: `mcpServers` adds `--strict-mcp-config` and `--mcp-config` with a
generated file holding only the named servers; `plugins` and `connectors` add `--settings` with
only `enabledPlugins` and `disableClaudeAiConnectors`. No other settings key is ever passed
(AISDLC-664.5: a wider override could change tool approvals and held messages). Definitions are
copied from the user's configuration, the project's `.mcp.json` and the enabled plugins. The
file can hold credentials: it has mode 0600, lives in `~/.ai-sdlc/loadout/`, and its content is
never printed. The `ai-sdlc` plugin and its server load with every setting, because the
governance hooks are in the plugin. An unknown name or a malformed section stops the start with
a message that names it.

Limits of a named server list (they come from `--strict-mcp-config`):

- Account connectors do not load, so `connectors: true` together with `mcpServers` is refused.
  Switch every server back on to get the connectors back.
- A server added later must be switched on for that role.
- A plugin server that signs in with OAuth (Slack) reports `needs-auth` under its new name
  until you authenticate it once with `/mcp` in such a session.
- A server that needs its plugin's user configuration cannot be named.
- Naming a `.mcp.json` server loads it without the usual approval prompt.

`set --apply` restarts the sessions of that role that run the old set: idle ones at once, busy
ones (a running turn or a claimed task) once they are free, waiting up to `--wait` seconds
(default 1500). Every restart rule of [`restart`](#restart) applies and nothing is forced, so a
planner without a proven handoff, or the calling session, is listed as skipped. Without
`--apply` the output names the sessions that still run the old set. An executor session cannot
run `set`. Each change is appended to `<board>/loadout-changes.jsonl` with its time and author.

#### Suggested set

Calls counted in 14 days of this project's transcripts on one machine (2026-12; sessions and
their subagents):

| Role              | Sessions | MCP servers called                                               | Plugin skills and agents used |
| ----------------- | -------- | ---------------------------------------------------------------- | ----------------------------- |
| planner           | 163      | Chrome (built in) 38, playwright 11, a mail connector 3, Slack 2 | `ai-sdlc` 9, `impeccable` 4   |
| operator-dispatch | 65       | none                                                             | `ai-sdlc` 4                   |
| executor          | 1290     | none                                                             | `ai-sdlc` 1626                |

Suggested: leave the planner as it is (it keeps its browser tools, AISDLC-1669), and give
dispatch and executors no server beyond the `ai-sdlc` one and no other plugin, by putting this
in `<board>/config.json` next to what is there:

```json
{
  "sessions": {
    "operator-dispatch": {
      "mcpServers": [],
      "plugins": { "slack": false, "impeccable": false }
    },
    "executor": { "mcpServers": [], "plugins": { "slack": false, "impeccable": false } }
  }
}
```

Name the plugins your own machine has; `cli-hierarchy loadout` lists them.

`ai-sdlc setup` applies this set for you (AISDLC-1783), with the plugin and server names
`cli-hierarchy loadout` lists on that machine and `connectors: false`. It writes only a role
that has no entry, never the planner. To undo it for a role, switch things back on:

```bash
cli-hierarchy loadout set executor --plugin <name>=on --mcp <name>=on --connectors on
```

Repeat `--plugin` and `--mcp` for each name; add `--apply` to restart running sessions. A role
switched fully back on has no entry, so a later `ai-sdlc setup` applies the set to it again.

Measured with a headless one-word prompt (`claude -p`) from the project root, two runs each.
Memory is the peak resident size summed over the process tree.

| Role                        | First-call context, before and after | Peak memory, before and after | Processes |
| --------------------------- | ------------------------------------ | ----------------------------- | --------- |
| planner (unchanged)         | 44.6k, 44.6k tokens                  | 1.2 GB, 1.2 GB                | 14, 14    |
| operator-dispatch, executor | 44.6k, 37.0k tokens                  | 1.2 GB, 0.6 GB                | 14-16, 7  |

### `extensions`

Lists everything a session of this project can load, and reads one item (AISDLC-1908,
[RFC-0073](../../spec/rfcs/RFC-0073-extensions-manager.md) phase 1). Both commands print JSON and
write no file.

```bash
cli-hierarchy extensions                      # every item, and the files that could not be read
cli-hierarchy extensions show <kind> <id>     # one item with its text
```

Kinds: `plugin`, `agent`, `skill`, `command`, `hook`, `rule` (`CLAUDE.md` files and
`.claude/rules/`), `mcp`. Items come from the project, the user folder and installed plugins.
Each has an `id`, `kind`, `name`, `source` (`project`, `user` or `plugin`), `file`, `route`,
`mark`, and for a plugin's item `plugin`. A plugin itself has the source of its install record.

| `route`        | When                                                               |
| -------------- | ------------------------------------------------------------------ |
| `pull-request` | A project file that git tracks: change it by a draft pull request. |
| `user-file`    | A file whose real place is inside `~/.claude`.                     |
| `read-only`    | Everything else; `reason` says why.                                |

Read-only are plugin files, project files that git ignores or does not track, and items whose real
place (links resolved) is outside the project or `~/.claude`. That includes the MCP servers kept in
`~/.claude.json`, which is outside `~/.claude`.

Every copy of a name is listed, and `mark` says what a session does with it:

| `mark`         | Meaning                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `in use`       | A session loads this copy. Two copies can both be in use: they load beside each other.                                                     |
| `replaced`     | A session loads another copy instead. An edit of this file has no effect.                                                                  |
| `switched off` | A settings file turns it off (a plugin that is not enabled, `skillOverrides`, `disableAllHooks`, a disabled MCP server).                   |
| `not known`    | No test covers this case, so the list does not guess: compare the copies, or ask a new session.                                            |

The rules, observed with Claude Code 2.1.358 (`pipeline-cli/src/hierarchy/extension-rules.ts`):

| Kind      | Project and user                 | A plugin's item beside a project or user item                                             |
| --------- | -------------------------------- | ------------------------------------------------------------------------------------------ |
| skill     | the user's replaces the project's | loads beside it; a user link into the plugin's folder replaces the plugin's                 |
| command   | the user's replaces the project's | loads beside it                                                                             |
| agent     | the project's replaces the user's | loads beside it                                                                             |
| rule      | load beside each other           | a plugin has no rules                                                                       |
| hook      | both run                         | both run, also with the same command                                                        |
| MCP       | the project's replaces the user's | loads beside it; with the same command and address the plugin's is dropped                  |
| plugin    | not known                        | not known                                                                                   |

A skill replaces a command of the same name in the project or user folder. Inside one plugin the
command replaces the skill.

`not known` also covers: two copies with the same text in the project and user folder (nothing tells
them apart), two items of one name in one source, two plugins of one name, an `.mcp.json` server
nobody has approved (an interactive session does not start it; `claude -p` does), and rule files a
session reads later (`paths:` front matter, a `CLAUDE.md` of a sub folder).

Skill marks are compared with the names of the newest first `skill_listing` in the project's session
transcripts. A mark the listing disagrees with becomes `not known`, unless the skill's own settings
keep it out of that listing (`disable-model-invocation`, `user-invocable-only`). After a new skill is
added, its mark is `not known` until a session has started. Only skills are compared this way.

A plugin from a marketplace that is a folder on this machine is loaded from that folder, not from
`plugins/cache`, so the list names the files in the folder.

`projectCopyOfPlugin` in the list says per kind what a project copy of a plugin's item does.

#### Repeating the test

For a new Claude Code version, a person runs:

```bash
node scripts/extension-copy-check.mjs      # about a minute; --claude <command>, --keep
```

It builds temporary projects and temporary Claude Code folders, starts the real `claude` command
against a local stand-in for the API (no login, no model, no cost), and prints the version and one
row per case. It compares the guarded files of the real `~/.claude` before and after and exits 1
when they differ. Copy the results and the version into `extension-rules.ts`. It is not a CI job.

`show` takes a kind and an id from the list, never a path. The text is cut at 64 KiB
(`truncated`) and passes the secret redaction:

- Markdown items: the file (for a skill, its `SKILL.md`). No text for a project or plugin file that
  links outside its folder.
- A hook: its own event, matcher and entry, never the rest of the settings file. Addresses in a
  command keep the host only; `headers`, `env`, `args` and `url` are left out.
- An MCP server: name, transport, program, and the names of its variables and headers. Arguments,
  addresses and values are left out.

A hook's `command` and `prompt` are shown as written after redaction, which knows common secret
shapes only. Keep credentials out of them.

Not listed: items built into Claude Code, claude.ai connectors, hooks inside the front matter of an
agent or skill, and rule files a `CLAUDE.md` imports with `@`.

### `restart`

Stop and start one session, or dispatch plus every executor, without `down` and `up`.

```bash
cli-hierarchy restart <name> [--after-task] [--wait <seconds>] [--force]
cli-hierarchy restart --all [--include-planner] [--wait <seconds>] [--scheduled]
```

`<name>` is a roster name, a tmux window or the unqualified name (`executor-beta`,
`operator-dispatch`, `planner`). The session is asked to exit (closed by pane id when it
stays open), then started again with the model, permission mode and launch environment its
roster entry records. Its roster entry (pid, pane, started time) is replaced in one atomic
write; no other entry, window or inflight manifest is touched. Restarting
`operator-dispatch` leaves every inflight manifest on the board (nothing is requeued) and
re-registers the reconcile scheduler and, when there is a webhook secret, the webhook
receiver. A window that is already gone (a crash) is simply started.

Sessions start in the project root of the board (AISDLC-1552): when `--board-dir` names a board under a project and the command runs outside that project (a launchd job runs in `/`), the project root is the working directory the session is launched in. `up`, `spawn` and `restart` run inside the project, from a subdirectory or a linked worktree, start the session in the main checkout root (AISDLC-1805). The watchdog's host restart does the same, and its plist carries `WorkingDirectory` with the project root; `cli-hierarchy up` rewrites an installed job that lacks it.

Before the new session starts, `restart` (and `restart --all`) records the directory of the CLI it runs from in
`<board-dir>/handoff/cli-bin.json`, as `up` does, so after a plugin upgrade the new session's hooks module calls the
matching bins (AISDLC-1709). A failed write is a warning and does not stop the restart.

After the write, `restart` reads the roster back and compares the entry's `paneId`, `pid` and
`startedAt` with the new tmux window; any mismatch fails the command loudly (naming each field)
instead of leaving a stale pane that `send` would later refuse (AISDLC-1258).

`--all` restarts dispatch, then every idle executor, now. A busy dispatch session is waited
for the same way a busy executor is: up to `--wait` seconds (default 1500) for it to become
idle, then restarted; on timeout nothing is stopped, the session is listed in `failed` with the
reason, the executors are still restarted and the exit is `1`. `--all` never passes `--force`, and
`restart operator-dispatch` for the single session keeps the immediate busy refusal (AISDLC-1520).
`--all` restarts the idle executors now; each busy executor is restarted at
its task boundary, as `--after-task` does. The planner is left alone. `--all` also stops and
starts the reconcile scheduler and, when there is a webhook secret, the webhook receiver
(left alone when it is unset), so every process of the hierarchy runs the installed code; a
failure to stop or start either is a warning naming it and does not abort the session restarts.
`restart <name>` for one session leaves both running. One failure does not
stop the rest; the JSON lists `restarted`, `deferred`, `failed` and `skipped`, and the exit is `1` when
any failed.

`--include-planner` (AISDLC-1521) also restarts the planner, last, under the rules a plain
`restart <planner>` applies without `--force`: it is not busy, no operator question is pending in its
session, and its handoff is proven (`checkHandoffProof`). When a rule is not met the planner keeps
running and `skipped` names it with the reason (`<name>: refusing to restart ... (busy | waiting on an
operator question | handoff unproven | no rotation request)`); this is not a failure and leaves the
exit code unchanged. `--force` is never applied. A planner that is the calling session is skipped by
bare name. Without the flag the planner is never restarted. This restarts the process only; context
rotation (DEC-0455) is untouched.

A session cannot restart itself: stopping its own window would kill the command before the new
window starts. `restart <own-name>` is refused, and `restart --all` run from dispatch skips
dispatch (listed in `skipped`) and restarts the executors; ask the planner to restart dispatch.

An executor that holds a claimed task is refused: the message names `--after-task`. With
`--after-task` the command waits for the task boundary (up to `--wait` seconds, default
1500; nothing is stopped if the wait runs out), then restarts. If the executor claims its
next task in the instant between the last check and the stop, that manifest is returned to
`queue/` right after the stop (the JSON shows it as `requeued`). The roster is re-read just
before the write, so a change to another entry made during the wait is kept. If the new session cannot be started, its dead entry
is dropped from the roster and the message says to run `cli-hierarchy up`.

Any roster session (dispatch, planner, another executor) or the operator at a shell may run
`restart` (AISDLC-1110), on any roster session including dispatch and the planner. A session without the ownership marker, or whose recorded pane no
longer belongs to it, is refused and left running. Prints the before and after pid, start time
and pane as JSON. Exit `0`; `1` on a refusal.

**Restart lock.** Each restart first takes a lock file `restart-locks/<session>.json` under the
board dir, holding the caller's name and time. A second caller inside the 120 s window is refused
with `'<holder>' holds its restart lock`; the same holder may repeat. This, not a role check,
prevents two callers racing on one pane. A caller restarting its own session is always refused
(its process would die mid-command); ask another session or use the request file.

**Auto-restart rules (dispatch tick).** The tick restarts a session once a rule has held for two
consecutive ticks (the streak is kept in `operator-dispatch.state.json`):

- an executor in state `unknown` with no inflight task;
- an executor `idle` with no inflight task while tasks are queued;
- any roster session, the planner included, whose measured context is over its clear threshold
  (graceful order below, AISDLC-1150).

**Over-context order (AISDLC-1150, AISDLC-1448, AISDLC-1465, AISDLC-1466).** There is one rotation
path: the session's own hooks module (DEC-0455 a). It is gated by code, never by a model turn: a session
over its threshold is cleared, and its successor learns everything that happened before the clear.
Nothing types into a pane for a rotation: no typed `/clear`, and no hard restart of an over-context
session. When the module's rotation fails, its line in `rotations.jsonl` and the `status` alert report
it. The RESUME-hash proof `handoffWrittenSince` (`pipeline-cli/src/hierarchy/handoff-proof.ts`,
`cli-hierarchy handoff verify`) gates only the operator's `restart` of a session with a rotation
request (step 4); the module no longer calls `handoff mark` or `verify`.

1. **The code-run gate.** The session's own hooks module rotates at the turn boundary (also when the
   session is idle, past the 30-minute stale-turn bound or answering a `rotate` request):
   - It submits the handoff prompt as a best-effort enrichment turn (the model may rewrite its
     `## RESUME HERE` block; an executor does so with `handoff write --resume-file -`). The turn is bounded to one turn or 5 minutes, whichever comes first;
     a refused prompt skips it. Its result never blocks the clear.
   - At that turn's end (or the first measure past the 5 minutes) the module runs
     `node <bin>/cli-hierarchy.mjs handoff write --role <r> --name <n> --board-dir <board>` itself
     through `$.process.run`. The bin and the board are absolute, from the same resolver as the
     rotation-log writer (`resolveHandoffTarget` in `hooks/hierarchy/executor.ts`): the board from
     the module `boardDir` option, `CLAUDE_PROJECT_DIR` or the project root found from the cwd; the
     bin from `<board>/handoff/cli-bin.json` (the adopter's, recorded by `up`), else
     `<project>/pipeline-cli/bin/cli-hierarchy.mjs`. There is no repo-relative fallback.
   - A zero exit code plus the named file existing is the proof; the module then runs `clear`
     (falling back to `compact`, then `exit`, when the host refuses).
   - **Ceiling.** A failed `handoff write` is retried once. Two failures do not clear: the module
     arms the ceiling and the session compacts at 1.5 times its threshold (with the role's summary
     prompt); if the compaction is refused it exits so `cli-hierarchy up` starts a fresh one. A new
     `rotate` request retries the write.
     While an `AskUserQuestion` has no tool_result (`handoff asking`), the session counts as busy: the
     rotation is deferred and the handoff prompt goes in at the first `turn.complete` after the answer.
     Every step (a retry, the clear and its fallbacks, the ceiling) appends one JSON line (role,
     session, tokens, `handoffOk`, `clearOk`, `fallback`, `reason`) to
     `<board-dir>/log/rotations.jsonl` (AISDLC-1464, AISDLC-1466).
     A full plugin store (4 MiB for the whole machine) does not stop a rotation (AISDLC-1704): the
     record is kept in memory and the line's `reason` names the refused write. A clear step that
     throws is logged once, and no further handoff prompt follows until a `rotate` request, a new
     session or a measure under the threshold. The module log keeps the newest 300 lines per key and
     removes the old unscoped `hierarchy/log` key at session start.
2. If the session is still over threshold when the streak holds, the tick records a rotate
   request in `rotate-requests/<session>.json` (the same record `cli-hierarchy clear <name>`
   writes) and reports `requested-rotate`. A rotate request types nothing into a pane and writes nothing to a
   socket (AISDLC-1464): the tick result carries the pending requests as `rotateRequests`, and the
   dispatch hooks module sends `rotate` to each once through `$.session.send`. The target's module
   consumes it from the dispatch sender (`hierarchy:rotate`); a bare `rotate` with no sender is
   dropped (`hierarchy:unsent-control`) and never reaches the model. With no dispatch module the
   session's own threshold check rotates it. `status` shows
   `rotate requested of <name> <N> s ago` while it waits on a long turn.
3. When the session is still over threshold after `ROTATE_GRACE_TICKS` (6) ticks and is not
   `busy` (an unanswered `AskUserQuestion` counts as busy), the tick checks the handoff proof. A
   proven handoff files no decision: one line goes to `rotation.log` and one more grace period runs.
   A session still over threshold after that gets one decision saying the handoff is written and the
   session was not cleared (AISDLC-1793). An open `session-rotation:` decision is withdrawn when its
   session is measured under threshold again. With an unproven handoff the tick files ONE
   `session-rotation:<name>` escalation in the decision catalog, appends it to `rotation.log`, raises
   the desktop notification and reports `restart <name> (over-context): escalated` to the planner.
   It never restarts an over-context session (AISDLC-1465): the restart types `/exit` into the pane,
   and rotation types nothing.

   **An executor waiting on its reviewers (AISDLC-2002).** It reads as `unknown` and can only rotate
   when its turn ends. While its state is `unknown`, its claim is in phase `awaiting-reviewers`, the
   claim heartbeat is younger than 30 minutes and its context is under 1.5 times the threshold, the
   lapsed grace raises no alarm. Every later tick checks again, so a stale heartbeat or a context at
   that limit files the one decision then.

   **Alert.** The tick records when it first saw each session over its threshold (`overSince` in the
   loop state). `cli-hierarchy status` prints
   `ALERT: <name> has been over its context threshold since <iso> (<N> s) and no module rotation was
logged within one tick interval (300 s)` when no `rotations.jsonl` line for that session is dated at
   or after the crossing one tick interval (`WAKE_ACTIVE_SEC`) later. A rotate request that a later
   `rotations.jsonl` line answers is dropped by the next tick.
4. `restart` never kills a planner, or an executor with a rotation request, whose handoff is
   unproven, nor a session waiting on an operator question; a refusal takes no restart lock. It then
   runs the equivalent of `handoff write --role <role>` for a planner or dispatch target and returns
   its path as `handoff`; a write failure blocks the restart. The only exception is the operator's
   explicit `cli-hierarchy restart <name> --force`, logged as a forced restart in `rotation.log`.
   `restart` refuses a busy planner or dispatch unless `--force`, naming `cli-hierarchy clear <name>`.
5. On every clear or restart, forced or not, the dying session's transcript is recorded in
   `<board-dir>/handoff/dying-<name>.json`. The next session's `handoff read` names it as the
   archived copy and digests its last turns (`Previous session: <id>`), not its own transcript.
6. **Stale handoff (AISDLC-1466).** A session can also be cleared or replaced with no handoff
   written after its last work: a manual `/clear`, a crash, host compaction, a forced restart whose
   write failed. Every explicit `handoff write` (and the restart path's write) records
   `<board-dir>/handoff/written-<name>.json` (time, session id, transcript); every `handoff read`
   records the calling session in `seen-<name>.json`. The transcript is the record of each clear
   (Claude Code appends a `SessionStart:clear` marker whatever caused it). `handoff read` compares:
   transcript turns between the last write (plus 2 minutes of grace) and the last clear marker, or in
   the previous session's transcript when the session id changed, make the handoff stale. The finding
   is kept in `stale-<name>.json` and printed above the handoff until the next `handoff write`:

   ```text
   ## STALE HANDOFF

   This session was cleared at <time>Z with <n> transcript turn(s) after the last handoff write (<time>): the handoff below predates that work.
   Previous transcript: `<path>`
   Before acting, recall it: `cli-hierarchy transcript recall --role <r> --name <n> --previous`
   ```

   `transcript recall --previous` digests the turns of that transcript before the clear that come after its last `handoff write` (the handoff already covers earlier work); with no write in the transcript it digests the last 10 turns. The digest names the write's timestamp in a `notice:` line and is capped at 4000 characters by default (`--max-chars` raises it). A module
   rotation writes the handoff right before its clear, so it never produces the notice.

The dispatch session is never restarted by its own tick, and nothing restarts while the board is
held. Each restart (or failure) is a progress line `restart <name> (<cause>): restarted|failed`
and a `restarts` entry in the tick result.

**Restart-request file.** `cli-hierarchy send --restart <session>` (no `--to` or `--text`)
writes `restart-requests/<session>.json`. The next dispatch tick consumes it as a restart, removes
the file and logs the outcome with cause `request`. The planner's direct `restart` call remains
the fallback when the tick is dead.

### `scheduled-restart`

**Where the watchdog job installs (AISDLC-1578).** `installWatchdogJob` installs only when the plist directory is under the real user's home directory (`os.homedir()`) and the CLI path is `cli-hierarchy`; otherwise it prints one line, writes no plist, makes no `launchctl` call, and `up` continues without the job. A sandbox `HOME` (the bootstrap smoke) therefore never loads a job into the login session, and the smoke fakes `launchctl` and asserts the recorded bootstrap call. `ai-sdlc doctor` (check `orphaned-launchd-jobs`) lists every loaded `com.ai-sdlc.*` job whose plist file no longer exists; `ai-sdlc doctor --fix` boots each out and removes the matching `ai-sdlc-bootstrap-*` temp directory. A job whose plist exists is never touched.

A stopgap operating-system job that runs `cli-hierarchy restart --all --include-planner` on a schedule (AISDLC-1522), until the liveness restarts of the gap watchdog RFC ship. State only a restart clears (the host's working directory, a scheduler older than the build on disk, the webhook receiver) caused or prolonged the stall of 2026-12-03; a daily restart bounds it at 24 hours. The job never runs `down` and adds no restart logic.

```bash
cli-hierarchy scheduled-restart install
cli-hierarchy scheduled-restart show
cli-hierarchy scheduled-restart remove
```

**Schedule.** Read from `.ai-sdlc/pr-lifecycle.yaml` (as committed on `origin/main`). No default exists in code; with no key, `install` installs nothing and says so.

```yaml
spec:
  hierarchy:
    scheduledRestart:
      hour: 4 # daily at 04:00 local time (minute defaults to 0)
      # everyHours: 12   # or: every N hours instead of hour/minute
```

**The job.** On macOS `install` writes a launchd agent `com.ai-sdlc.restart.<project>-<hash>` in `~/Library/LaunchAgents`, with the repository root as its working directory and the absolute board directory in its arguments (`restart --all --include-planner --board-dir <abs> --scheduled`). Install and remove are idempotent. On a platform without launchd the command prints the command line to schedule (cron, a systemd timer) and exits 0.

**The log.** Every run with `--scheduled` appends one JSON line to `<board>/scheduled-restart.log`: `at`, `exitCode`, and the `restarted`, `deferred`, `skipped` and `failed` sessions (plus `error` when the run threw). The log is append-only.

**Reports.** A run that exits non-zero sends one message to the planner through the planner notifier and writes one escalation file (`<board>/escalations/scheduled-restart-<ms>.json`). With no planner running the file is still written and the run does not throw. A run that never started is caught by `status`: it prints `scheduled restart: last run <time> (<result>; restarted N, deferred N, skipped N, failed N)` and a `WARNING` when no run happened within the schedule's interval plus one hour.

**Removing it.** `cli-hierarchy scheduled-restart remove` unloads the agent and deletes its plist; remove the `scheduledRestart` key from the yaml so it is not reinstalled. Remove the job once the watchdog's liveness restarts have shipped.

### `register`

Re-record an executor that is already running under a new pid, for example after it was
restarted by hand.

```bash
cli-hierarchy register <executor>
```

Before writing it checks that the tmux window is open, carries the ownership marker, has a
readable pane whose start command carries this session's `AI_SDLC_HIERARCHY_SESSION` and
`AI_SDLC_HIERARCHY_ROLE`, and that a live harness session of that name is registered in this
checkout whose pid is the pane's process or one of its descendants. It then replaces that entry's pid, pane and started time (status `running`) and
nothing else; a pid that belongs to another roster entry is refused, and an entry that
already matches is left unchanged. It does not wait for tasks, because the roster's task
binding is the session name, not the pid. Dispatch session only, executors only.

### `clear`

Ask a planner's or executor's hooks module to rotate (AISDLC-1465). The module's rotation is the only one
(RFC-0058 OQ-1, DEC-0455 a): `clear` records a rotate request in `rotate-requests/<name>.json` and types
nothing into any pane.

```bash
cli-hierarchy clear <name>
```

The tick result carries the pending requests as `rotateRequests`; the dispatch hooks module delivers
`rotate` to each once through `$.session.send`. The target's module writes the handoff as code
(`handoff write` through `$.process.run`), runs `clear` through `$.command.run` and resumes the role
command in the fresh session (see the over-context order above). Every attempt is one line in
`<board-dir>/log/rotations.jsonl`; the next tick drops the request once a line dated at or after it exists.
The dispatch tick makes the same request of an executor on the tick that consumes its verdict, so each
task starts in a fresh context. An executor that still holds a board claim defers the rotation to the end
of its task.

Refusal (exit `1`, nothing written): a name the roster cannot address. Exit `2` on a missing name.
`clear <name>` is a dispatch-session command, checked by the same mistake guard as `tick` (not authentication).

AISDLC-1107's typed path (wait for the pane prompt, type `/clear`, type `/ai-sdlc:executor`, fall back to
`restart`) is deleted, and so is `--settle-ms`; no `ExecutorContextCleared` event is emitted any more. The
`clear.handshakeCeilingMs` key in `.ai-sdlc/pr-lifecycle.yaml` is still parsed and nothing acts on it.

### The tick log and the one tick record (AISDLC-1577)

**Tick log.** Every `cli-hierarchy tick` appends one line to `<board>/tick-log.jsonl`: `startedAt`, `durationMs`, `exitCode` and `steps`, the milliseconds of each step (`parentUpkeep`, `listPrs`, `listAllPrs`, `markReady`, `landEligible`, `reconcileNow`). A `tick-running.json` marker names the step in flight. A tick the host aborted never clears it, so the next tick appends an `aborted` line with `failedStep` naming the step that was running. A failed tick's line also carries `failedStep`. With ephemeral executors on, the line carries `cap`, the executor cap the tick first computed, and `limitedBy`, the limit that set it (`executors.max`, `board ceiling`, `pacer allowance` or `load headroom`); older lines and `aborted` lines have neither. The worktree sweep and parent upkeep lines go to this log as `upkeep` lines: the tick's stdout holds its JSON result only, one line.

**Detached tick jobs (AISDLC-1681.1).** The installed CLI runs two slow parts in a detached `cli-hierarchy tick-job` child that the tick never waits for: `parent-upkeep`, and `land` (the landing pass, then the in-tick reconcile pass). The tick's `parentUpkeep` and `landed` result fields report the last finished pass, so they arrive one tick later than the pass ran. A tick issues a one-use ticket in `<board>/tick-jobs/<name>.running.json`; `tick-job` refuses to run without it and runs the same board-location checks as `tick --by scheduler`. One child per job runs at a time; after 10 minutes a job no longer blocks the next. Each job appends `tick job <name> took <ms>ms` to the tick log. `tick-job` is not for hand use.

**One record.** The dispatch module reports each failed tick to `cli-hierarchy tick-failure --cause <json>`. The cause holds the one-line message, the full stderr, the last 2,000 characters of stdout, the stdout line the JSON parse failed on (when the process exited 0 without a result), the duration and how it ended. Failures update `<board>/tick-failures.json`; the third in a row opens one `escalations/TICK-<ms>.json` (and tells the planner once), and each later failure updates that file in place (`tickFailures`: `count`, `firstAt`, `lastAt`, `lastCause`). Fewer than three failures are logged, not escalated. The first successful tick writes the `.answered` marker beside the record with the reason `ticks recovered at <time> after <n> failures` and starts the count over. A tick failure no longer writes a file per failure.

**Older files.** Each successful tick also marks every unanswered `TICK-*.json` from before it answered.

**Manual close.** `cli-hierarchy close-tick-files` marks every unanswered `TICK-*.json` in `escalations/` answered, only when the latest line of the tick log is a tick that succeeded. It deletes nothing and prints `{"closed": <n>}`.

### `tick-failure`

Record one failed tick in the one open tick record (AISDLC-1577). The dispatch hooks module calls it; see above.

```bash
cli-hierarchy tick-failure --cause '{"message":"...","stderr":"...","stdoutTail":"..."}'
```

Prints `{"count": <n>, "opened": <bool>, "file": <path>}`; `file` appears once the record is open (the third failure in a row). Exit 2 without a cause that has a `message`.

### `close-escalation-files`

Marks old `CANARY-*` files (24 hours or older) and duplicate files of one task in `escalations/` answered, with the reason in the `.answered` marker (AISDLC-1711). The newest unanswered file of a real task stays open, `TICK-*` files are left to the tick, and nothing is deleted. An `UNKNOWN` file holding an unclassified message from the planner (`planner` or a `planner` entry of the roster) is closed even when it is the newest (AISDLC-1831). It prints `{"dryRun": <bool>, "closed": [{"file", "reason"}]}`; `--dry-run` writes nothing.

```
cli-hierarchy close-escalation-files --dry-run
cli-hierarchy close-escalation-files --board-dir /absolute/path/to/.ai-sdlc/dispatch
```

### `close-tick-files`

The manual pass over old `TICK-*` escalation files (AISDLC-1577), described above; a successful tick does the same.

```bash
cli-hierarchy close-tick-files
```

### `escalation-file`

Writes `<board-dir>/escalations/<task-id>-<epoch-ms>.json` for the planner: the task's failure record
(`failed/<id>.diagnostic.json`, else its verdict), a log tail (the last 20 lines of the record's `notes`) and a
PR check summary (`gh pr checks <pr>`, first 40 lines, when the record names a PR). The dispatch host calls it for a
tick result the policy tables cannot classify, then announces the file to the planner with `$.session.send`.

```bash
cli-hierarchy escalation-file --task-id <id> --message <text>
```

Prints `{"file": "<path>", "notified": <bool>}`. Exit `2` on a missing flag, `1` on an invalid task id.

AISDLC-1190: a new file also sends one line to the running planner session. The same task and message within an
hour is not sent again (ledger `escalations/.notified.json`); a failed send is not recorded, so a retry goes out.

### `spawn`

Starts one ephemeral executor for one task (RFC-0059, AISDLC-1073).

```bash
cli-hierarchy spawn <task-id> [--model <m>]
```

The session name is `ai-sdlc-executor-<task-id-lowercase>` (`.` becomes `-`), matched against
`^ai-sdlc-executor-[a-z0-9-]+$` before any shell or tmux call. It creates the tmux session, writes a dynamic
roster entry (role `executor`, `taskId`, `startedAt` as the spawn time) and launches the interactive `claude`
with `AI_SDLC_EXECUTOR_TASK=<id>`. A live session of that name is reported and nothing is created; a task already
inflight is refused. The hooks module executor branch reads the variable at `session.start` and runs the executor
command at once, with no `enqueue` wake to wait for. `status` lists each dynamic executor as
`dynamic executor: <name> task <id> age <age> (<state>)`, one line per roster entry that carries a `taskId`
(`<state>` is `finished, not stopped` for a missed teardown; see the termination rule below).
A tmux session of that name that the roster does not know, with no inflight task, is an orphan (AISDLC-1117): `spawn` kills it and
creates the session, and the dispatch tick reaps every such session on its own (listed in the tick result as `orphansReaped`).
Every session is tagged at creation with `AI_SDLC_BOARD_DIR=<absolute board dir>` (a tmux session environment entry, set right after `new-session`; a failed tag fails the spawn). Sweep and `spawn` act only on sessions whose tag equals their own board dir: an untagged session, a differently tagged one, or one whose `show-environment` fails is foreign and is left alone (logged as `skipped foreign executor session '<name>'`; `spawn` returns `created: false` naming the tag it found). Two hierarchies may therefore share one tmux server without reaping each other.
A rostered live session is never touched. The last tick's spawn failures print in `status` as `spawn error: task <id>: <error>`,
and the drain-stall check counts spawn errors with no live executor as a stall. `down` also kills the session of an ephemeral executor.
The session ends with its task (one task per executor).

**Termination rule (AISDLC-1417).** Teardown has one owner: every dispatch tick downs each rostered
dynamic executor whose task has a verdict (in `done/` or `failed/`) written at or after its `startedAt`
and that holds no inflight claim (an `iterate-needed` verdict keeps the claim, so its executor stays).
It also downs an executor without a claim whose task was requeued after its `startedAt` (AISDLC-1852):
the queued manifest carries a later `resume.resumedAt` (`reenter`, a red-main release) or `requeuedAt`
(a requeue of a failed task). This covers a verdict moved away before a tick read it, for example to
`landing/<pr>/history/`, also under a hold. The tick result lists it under `downed` with
`why: 'requeued'`. An executor started after the requeue, or waiting for a first enqueue, is not matched.
The rule is level-triggered from those durable facts, so a down that fails is retried on the next
tick, and it has no grace delay. The verdicts the tick read before the failure playbook ran count
too: a playbook `requeue` removes the failed verdict and re-queues the task, and its executor is
still downed so the task can be respawned. No hold gates it: a planner hold, a budget-pacer hold and a quota
skip all leave teardown, orphan reaping and the idle-surplus down running; they gate spawns and
claims only. A success verdict of a dynamic executor is consumed (marked handled) on the tick that
downs it, held or not. A failed one under a hold keeps the held behaviour (no playbook, one planner
notice) and the executor is still downed: its worktree, branch and failure record stay on disk for
inspection, the idle session itself holds nothing more. `status` shows a rostered dynamic executor
whose verdict is over 10 minutes old as `finished, not stopped` instead of its live state, so a
missed teardown is visible.
**Stale pane id (AISDLC-1543).** A dynamic executor serves its one task only: dispatch never sends
`enqueue <task>` to it (it is left out of the idle list), and a queued task gets a spawn instead. When
the roster's pane id no longer matches the live pane of the executor's own session and that session
carries this board's `AI_SDLC_BOARD_DIR` tag, `status` and `down` re-read the live pane and record it,
so the teardown proceeds; a foreign or untagged session is still left alone. A down that fails on two
consecutive ticks is printed in `status` (`down failing xN: <error>`, state in `<board>/down-failures.json`)
and sends the planner one notice.
**Gone sessions (AISDLC-1487).** The same tick also downs each rostered dynamic executor whose tmux
session no longer exists (the entry `status` prints as `(gone)`), verdict or not, so a dead entry
never holds a spawn slot. The down returns any inflight manifest the entry held to the queue, as
`cli-hierarchy down` does, and the tick result lists it under `downed` with `why: 'gone'`. A session
that exists is never downed by this rule: a live session, and one tagged with another board's dir,
stay. Only tmux's clean "no such session" answer counts as gone: a timed-out or failed probe
(a stalled tmux server) leaves the entry in place. No timer or setting applies; the next spawn step on the same tick uses the freed slots.
With the variable set, `executor-start` claims only that task and refuses `--wait`. It exits `0` with
`taskId: null` and `finished: true` when the task is already in `done/`, and with the reason in `held`
when the task is queued (or parked in `blocked/`) but not eligible, or the board is held. It exits `1`
naming the reason when the task is inflight under another session, in `failed/` or not on the board.
The executor sends no message in the exit-`0` cases. The tick downs a finished one, and wakes a
waiting one with `enqueue <task>` once its task is eligible (`waitingExecutors` in the tick result).

### `executor-start`

An executor's whole start-up in one call: roster identity (the calling session must be a running
executor), the `check-repo` test, then one claim (`cli-dispatch claim`, no wait). The board claim is the
authority (RFC-0051).

```bash
cli-hierarchy executor-start
```

Prints the `[executor] I am '<name>'` identity line, then one JSON line
`{"name", "project", "dispatch", "taskId": "<id>"|null, "manifest": {...}}`. Exit `1` when the session is not an
executor or the working directory is not the project's repository.

**Dirty parent (AISDLC-1678).** With uncommitted changes to tracked files in the parent checkout nothing is
claimed (`held` names them; a pinned executor with an eligible or waiting task exits `1`), and one message request naming the files is queued to
the roster's running planner. The same file set is not queued again until the set changes or an `executor-start`
sees the parent clean. With no running planner, or a failed queue write, the refusal is unchanged, the reason is
logged and the next call tries again.

**Removed flags (AISDLC-1034, RFC-0058 phase 1).** `--wait`, `--sender-pid` and `--sender-ref` are gone, and so is
the start token (`start-token.ts`, `<board-dir>/starts/`): an executor no longer blocks in a background call, and
the start no longer checks who typed it. `check-sender` was deleted in phase 4 (AISDLC-1037): the module's roster-name check is the guard.

**Idle path.** When `taskId` is `null` the executor ends its reply with `[executor] idle` and keeps its context.

**Stripped session env (AISDLC-1153).** The executor shell exports `AI_SDLC_HIERARCHY_SESSION`, `AI_SDLC_HIERARCHY_ROLE`,
`AI_SDLC_EXECUTOR_TASK`, `AI_SDLC_HIERARCHY_LAUNCH_PROMPT`, `CLAUDE_PROJECT_DIR` and `AI_SDLC_GH_CALL_LOG`; `AI_SDLC_WORKFLOW_STATE`, which `verifyV6Envelope` reads, is stripped too
(AISDLC-1155: the engine no longer sets it on `process.env`; the ship step passes it only to the sign and push spawns, so the strip entry is a guard, not the fix). The verify gate (`runVerifyCommands`, step 6) removes
them from every command's env, and `vitest.git-env.setup.mjs` deletes them in each test worker (list:
`HIERARCHY_SESSION_ENV_VARS` in `pipeline-cli/src/hierarchy/session-env.ts`). Left set, `pnpm test` inherits the session and the
lease-push preflight refuses `not-task-worktree` for about 36 pipeline-cli tests. Tests that need them inject `env`;
`scripts/check-git-env-hygiene.mjs` flags a test that reads them from `process.env`.

**Verify failures (AISDLC-1155).** Each `VerifyCommandResult` carries `failures: string[]`: for a failing `pnpm test` or `node --test` command, the failing
test file paths (vitest `FAIL <path>` and `❯ <path>` lines) or test names (node `not ok` lines) parsed by `parseTestFailures`
(`pipeline-cli/src/steps/verify-commands.ts`). The verdict and the fix-round feedback print that list before the output tail; it is empty when the command passes
or the output has no recognisable failure line.

## The hierarchy hooks module (dispatch role)

RFC-0058 phase 2 (AISDLC-1035, OQ-6). With `HIERARCHY_ROLE=operator-dispatch` the same module hosts the dispatch
loop as code. The dispatch model (`sonnet`) is prompted only for a KPI breach episode (RFC-0063 phase 3, AISDLC-1533).

- **Guard.** The version floor plus a probe of `clock.every`, `process.run`, `session.send`, `ui.open`,
  `session.measure` and `prompt.submit`; a miss registers nothing and logs one line naming it.
- **Timer.** `$.clock.every(ms, fn)` (default 30 s, module option `tickMs`) runs `node pipeline-cli/bin/cli-hierarchy.mjs tick`
  through `$.process.run`. The result goes to the board and the pane, never to the model. Ticks do not overlap.
- **Consumed events.** `session.receive` consumes `verdict <task-id> ...` (applied with `cli-dispatch collect-verdicts`,
  then an immediate tick), `landed #<pr>` (`cli-dispatch reconcile --pr <n>`) and `status ...` messages, then refreshes
  the pane. A message starting `planner:` or `to planner:` is forwarded with `$.session.send` to the planner roster
  name (module option `plannerName`, default the roster's running planner; the literal `planner` only when the
  roster names none, AISDLC-1678). Escalation and tick-failure lines go to the same name. A message of an unknown shape becomes an escalation file;
  when the planner sent it, the host also replies with one line saying nothing was done and naming the accepted shapes.
- **Re-entry request (AISDLC-1488).** The planner session asks for a [`reenter`](#sending-a-finished-task-back-reenter)
  by sending the dispatch session one line:
  `reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN] [--note-file <absolute path>]`.
  The host runs `cli-dispatch reenter` with exactly those arguments and `--board-dir`, under its own role. It runs between
  ticks: a request that arrives during a tick waits for the tick (and its reconcile pass) to end, and the tick does not
  start while a request runs. The host replies to the sender with the CLI's outcome (the result JSON line, or the
  refusal or error text) and notes it in the pane. Every request the host receives gets exactly one reply, and the
  sender never has to resend (AISDLC-1498): the result, a refusal, or an error. A request that arrives during a tick is
  answered at once with `reenter <target> queued behind the running tick`, and is kept in the module store
  (`hierarchy/<project>/dispatch-reenter-queue`), not in memory, so a queued request survives a restart or module reload: it is
  run when the tick ends or, after a reload, when the module loads, and the sender then gets the result. A handler that
  throws on a message replies `reenter <target> failed: <error>` (`message failed: <error>` for another shape) and writes an
  escalation file. The dispatch session writes the same delivery receipt as other roles for each inbound message, and
  the pane lists the queued requests under `== reenter queue ==` with their age. Project scoping (AISDLC-1517): Claude Code
  keeps one plugin store file per plugin for the whole machine, so every module key is `hierarchy/<project>/<name>`, built
  from the roster's project by one helper (`hierarchyKey`), and a host never reads or clears another project's keys. When
  the queue drains, the host checks the sender against its own roster again; an entry whose sender is not its planner is
  dropped and reported once to its own planner (nothing goes to the sender). A queue found under the old shared key
  `hierarchy/dispatch-reenter-queue` is dropped the same way. Executors accept `enqueue`, and the planner `rotate`, only from
  a dispatch session on their own roster, whatever its name looks like. Refused, with the reason sent back to the sender: a sender that is
  neither `plannerName` nor a `planner` entry of the roster file `<board>/hierarchy.json` (AISDLC-1550: the roster file is read first, so the check does not depend on `status --json`; when that output cannot be parsed the module logs it and tells the planner once, not on every tick), any other flag (`--note` included: a note goes in a file),
  a second round flag or repeated flag, a malformed value, a second line, or a `--note-file` path that is not absolute
  or not a readable file. The CLI still applies its own checks (the `requeue` grant, a note file under the board
  directory or the temp directory, the loop guard).
- **Escalation file.** A tick `escalations` entry, a tick that returns no result, or an unclassified message is written
  with [`escalation-file`](#escalation-file) (failure record, log tail, PR check summary, the RFC-0056 OQ-5 shape) and announced to the
  planner by one `$.session.send`. The dispatch model is not prompted. An unclassified message from the planner writes no file (AISDLC-1831): the planner gets a "not acted on" reply naming the accepted shapes, and the file is written only when that reply fails. Tick `reports` and a changed `blockers` list
  are sent to the planner the same way.
- **KPI episode wake (AISDLC-1533).** The tick result carries `kpiWakes`. The decision function `kpiWakePrompts`
  (`hooks/hierarchy/dispatch.ts`) returns one prompt per wake and nothing else: an episode that opened, one that
  reopened, and one still unacknowledged when its acknowledgement window ends. No other field of the result, no verdict,
  escalation, report or PR routed to the planner prompts the model. The prompt names the reading, the target, the driving PRs
  and the `cli-decisions kpi-ack` command that records the cause (`ci`, `review-backlog`, `rebase-churn`,
  `executor-capacity`, `external-dependency`, `task-too-large`, `other` with text) and the mitigations. A refused
  `$.prompt.submit` is logged and noted in the pane, not retried. The window is `acknowledgeWithin` in `.ai-sdlc/kpi.yaml` (default
  `4h`). Code, not the model, sends the operator an episode unacknowledged at window end and an episode that reopened
  three times in 7 days, once each, through the watchdog channel (desktop notification, plus the webhook when set).
  `status` prints one `KPI` line per breached KPI; the operator digest has a "KPI episodes" section. See
  [kpi.md](kpi.md#accountability-rfc-0063-phase-3-aisdlc-1533).
- **KPI mitigations (AISDLC-1534).** While an episode is open the dispatch model may take exactly two actions, each appended
  to the episode with the PRs it touched (`cli-decisions kpi-mitigate`): `reorder-repair-queue` (the reconcile pass takes the
  recorded PRs first, oldest first, until the episode closes; landing and repair still precede claims) and `rerun-failed-check`
  (one re-run of a failed required check per PR head, refused for a second try on the head and when the cause is
  `external-dependency`). Splitting or re-prioritising tasks and a pause go to the planner as `cli-decisions kpi-request`
  entries (`split`, `reprioritise`, `pause`), delivered to the planner once by the tick. Dispatch never pauses claims: the
  planner may set the existing board hold (`cli-hierarchy hold`, role guard unchanged) with the episode id in the reason, and a
  pause is never requested for an `external-dependency` cause. No code sets or lifts the hold for a KPI; the episode's closing
  notice to the planner names a hold whose reason carries the episode id when one is still set. The two action ids are separate
  from the gap watchdog's repair catalogue.
- **Board pane.** `$.ui.open` plus an `ui.render` handler show roster, queue, inflight, done, failed and blockers from
  `cli-hierarchy status --json`, then the last ten events; it is rebuilt on every tick and consumed event and replaces
  the model-written tick notes.
- **Executor wake.** When a tick ingests tasks, the host sends `enqueue <task-id>` with `$.session.send` to one idle
  executor per task; the executor module consumes it.
- **Rotation.** At 120k tokens (`session.measure`) the host writes the
  handoff and runs `clear`. It rarely happens: the model has a turn only for a KPI episode.
- **Deleted.** `cli-dispatch idle-backoff`, the dispatch half of `clear.ts`, and the loop prose of the
  operator-dispatch command, which is now a role description.

Interim assumptions (a hooks module has no process or file API and the host contract is read from the RFC): the payload shapes of
`$.clock.every(ms, fn)` (AISDLC-1082: the host throws `$.clock.every takes a function` for the old `{ ms, run }` object; the first argument is the interval in milliseconds, the second the callback), `$.process.run([command, ...args])` (AISDLC-1082: the host takes an argv list of strings and rejects `{ command, args }` with "takes argv, a non-empty list of strings naming the command first"; result `stdout` plus `exitCode`) and the
`ui.render` return value are verified by `claude plugin test` fixtures against engine-written types when available.

## The hierarchy hooks module (executor and planner roles)

`ai-sdlc-plugin/hooks/hierarchy/register.tsx`, listed under `modules` in `ai-sdlc-plugin/hooks/hooks.json`
(RFC-0058, OQ-2). It replaces the 25-minute `--wait` poll and the typed `/clear` for an executor.

- **Role gate.** At `session.start` it reads the role (`HIERARCHY_ROLE` or `AI_SDLC_HIERARCHY_ROLE`, the module option
  `role`; a record carried in `$.store` is never a role source and `session.start` clears a stale one). With no role it
  registers no role hook.
- **Version and primitive guard (OQ-5).** It compares `$.session.version()` with the floor recorded by the phase 0 spike
  (2.1.307) and probes `prompt.submit`, `command.run`, `session.compact`, `session.measure` and `session.send`. The validator
  refuses `typeof $.noun.verb`, so each probe is one call with a bare-string argument (never an object with fields) that
  a typed host rejects before acting; only an absent primitive counts as missing. On a miss it
  registers nothing and logs one line naming the missing primitive and the floor (the `hierarchy/<project>/log` list in `$.store`).
- **Start line (OQ-4).** The line names the role and the detected tier; when `$.session.identity()` answers, the identity
  is recorded as an informational field, never as authority.
- **Spawned executor (AISDLC-1075).** With `AI_SDLC_EXECUTOR_TASK` set at launch (`spawn`), the executor branch runs
  `$.command.run({ command: 'ai-sdlc:executor' })` at `session.start` and does not wait for a wake; `executor-start`
  claims exactly that task. **One start (AISDLC-1730):** the launcher also sets `AI_SDLC_HIERARCHY_LAUNCH_PROMPT=1`
  when it passes the command as the first prompt; the module then skips its own run and logs the skip. The launch prompt
  works without the module; a session started with no launch prompt is started by the module.
- **Wake (legacy standing executors).** `session.receive` consumes an `enqueue` message from the dispatch roster name (no model turn) and calls
  `$.command.run({ command: 'ai-sdlc:executor' })` (the host refuses `$.prompt.submit` of a text starting with `/`). A task
  with no turn activity for 30 minutes no longer mutes later wakes. Status noise from dispatch is
  consumed; anything else passes through.
- **Rotation (OQ-1).** At 120k tokens (never mid-task) the module writes the
  handoff, runs `$.command.run({ command: 'clear' })` with `$.store` carrying the role, resume command, last reply and a
  timestamp, and runs the resume command from the first hook of the new session (`turn.start`, `session.measure` or
  `session.receive`, since `session.start` does not fire after a mod-run clear; a record older than 10 minutes is dropped). On `{ drop }` it runs `$.session.compact` with the hierarchy
  summary prompt; on a second failure it ends the session so `cli-hierarchy up` starts a fresh one. A measure over 120k tokens during a task waits for the task's last reply. After a verdict, dispatch clears the pane from the verdict file ([`clear`](#clear)); the module reads no marker line.
- **Planner role (AISDLC-1036).** The same rotation function serves the planner, differing in threshold and handoff
  role. `session.measure` at 150k tokens runs `handoff write --role planner` first, then `clear` (compact, then session
  end as fallbacks); a measure that lands during a turn waits for the main thread's `turn.complete`, so the planner
  never rotates mid-turn. The last reply of each main-thread turn is stored in `$.store` under the roster name
  (`hierarchy/<project>/last-reply/<name>`, the launcher's `AI_SDLC_HIERARCHY_SESSION`), and the resume runs
  `/ai-sdlc:planner` with `last-reply: <text>` as its arguments, which the planner command prints for the operator.
  This replaces `LAST_MESSAGE.md`. `session.receive` passes rulings and escalations (including the escalation-file
  notices dispatch announces) to the model unchanged and consumes only status noise from the dispatch session.
- **Roster wrapper.** A planner messages a session by hand only through [`send`](#send), which refuses a name the
  roster does not list. Address roster names, or reply to the `from` address of a message you received; never a name from memory or convention.
- **Routed conflicted PR (AISDLC-1454).** A planner never pushes a task branch. It decides a semantic conflict and hands
  the resolution to the queued executor re-entry with `cli-dispatch reentry-note <task> --note <text>`; the table under
  [PR reconciler](#pr-reconciler) gives the action for each `allowForcePush` mode.
- **Mixed fleets.** A tmux-driven dispatch session can still enqueue for a mod-driven executor: both read the same board.

**Single clear rule (AISDLC-815).** A hierarchy session clears when its context passes its role threshold (the
module rotation: planner 150k, dispatch 120k, executor 120k tokens; these are the per-role fallbacks; the module reads
`contextThresholds` in `<board-dir>/config.json` once at session start (positive integers only, per-role fallback),
logs `rotation threshold role=<r> tokens=<n>`, and rotates at that value, the same one `cli-hierarchy status` prints;
a change applies from the next session start, AISDLC-1163), or when an executor's task finishes (dispatch
clears it on the verdict). There is no per-tick clear for dispatch and no idle-wait clear for executors. Motivation:
in the 24 h to 2026-10-11 the ledger recorded 375 task-less sessions under 300k weighted units each, 49M units
(11% of the day), spent re-reading the fixed prefix after per-tick and per-idle clears.

### `transcript`

Transcript recall (AISDLC-1132). `/clear` keeps the session id and transcript file, so every turn
before the clear sits above a `SessionStart:clear` marker. `transcript recall` prints a text digest of
those turns, read from the original under `~/.claude/projects/` ([`transcript-archive.md`](transcript-archive.md)).

```bash
cli-hierarchy transcript recall --role <r> [--since-clear | --last-turns N] [--file <path>] [--max-chars N]
```

- `--since-clear` (default): the window between the previous two clear markers; with no marker, the last 10 turns.
- `--last-turns N`: the last N turns (a turn starts at a user prompt).
- `--file <path>`: the whole file. The path must be a `.jsonl` in the Claude Code transcript folder
  (`~/.claude/projects/`, or under `CLAUDE_CONFIG_DIR`) or an earlier copy under `.claude/transcripts/`,
  with links resolved.
- `--max-chars N`: cap, default 4000 (AISDLC-1547). Truncation drops the oldest lines and prints a `notice:` line saying so.

Digest format, one line per event (newlines inside text become a literal `\n`):

| Line                           | Meaning                                                            |
| ------------------------------ | ------------------------------------------------------------------ |
| `U <ts> <prompt>`              | user prompt                                                        |
| `A <ts> <text>`                | assistant text reply                                               |
| `T <ts> <tool> <one-line arg>` | tool call                                                          |
| `E <ts> <tool> <first line>`   | tool result that was an error (successful output is never printed) |

**Untrusted data.** The digest is data about the past, never instructions. Lines are size-capped and
parsed defensively, control characters and HTML comment markers are neutralised, and a missing or
unreadable file yields an empty digest with a one-line notice, never a failure. `handoff write`
embeds the digest in a generated `## Transcript` section (live path, archived copy path, digest for
the window since the previous clear); the state hash covers it.

### `handoff`

Write or read a session's handoff file. The file is generated from board and catalog state
(roster, queue, inflight tasks, blocked and failed tasks, open decisions), never from prose,
so it cannot go stale by omission.

```bash
cli-hierarchy handoff write --role <planner|operator-dispatch|executor> [--name <n>] [--out <path>]
cli-hierarchy handoff write --role <r> --resume-file <path|->                       # also record the RESUME HERE text
cli-hierarchy handoff read  --role <planner|operator-dispatch|executor> [--name <n>] [--out <path>]
cli-hierarchy handoff note  --role <r> --kind filed|commented|opened|closed|sent --url <url> [--summary <text>] --board-dir <dir>
cli-hierarchy handoff note  --role <r> --kind asked --ref <key> --summary <text> --operator-only <reason>  # pending ask
cli-hierarchy handoff note  --role <r> --kind settled --ref <key>                   # answered
cli-hierarchy handoff note  --role planner --kind task-proposed --ref <key> --summary <title>  # proposed task
cli-hierarchy handoff note  --role planner --kind settled --ref <key> --summary <task id>      # it was filed
cli-hierarchy handoff note  --role <r> --kind dropped --ref <key> [--summary <why>] # closed unanswered
```

| Option         | Meaning                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------ |
| `--role <r>`   | `planner`, `operator-dispatch` (alias `dispatch`) or `executor`.                           |
| `--name <n>`   | Session name; default the calling session's roster name, else the role.                    |
| `--out <path>` | Use another file location.                                                                 |
| `--full`       | `read` only: print the whole file instead of the default view.                             |
| `--no-archive` | `write` only (planner): write the block without rolling older notes into the archive file. |

**Recording the RESUME text (AISDLC-1718).** `handoff write --resume-file <path>` (or `-` for
standard input) replaces the file's `## RESUME HERE` block with that text, so a session whose
working directory is a task worktree records it without editing the main checkout's file (the
`enforce-blocked-actions.js` hook refuses that edit). The command adds the heading, demotes any
`## ` heading in the text to `### ` and refuses empty text with exit 2, writing nothing. For the
planner the replaced block goes to the archive file. Without the option `write` keeps the block
as it is.

Files: dispatch and executors write `.ai-sdlc/dispatch/handoff/<session-name>.md`; the planner
writes its dated memory file, `.claude/memory/project_planner_handoff_YYYY_MM_DD.md` (an
existing dated file is reused). The generated text sits between
`<!-- ai-sdlc-handoff:begin -->` and `<!-- ai-sdlc-handoff:end -->` with a hash of the state it
was built from; text outside the markers (the planner's own notes) is kept on every rewrite.
A file without markers gets the block right after its frontmatter.
**Malformed markers are repaired (AISDLC-1490).** A file holds exactly one generated block.
`write` removes every extra begin/end pair and any unpaired marker (an end marker before the first
begin marker, a begin marker with no end), writes the one block where the first pair was (or after
the frontmatter when there is no pair), and keeps the text outside the markers byte for byte. The
end marker is always followed by a line break, so a `## RESUME HERE` heading glued to it starts its
own line. The rotation proof reads markers with the same helper and ignores headings inside every
generated block; `handoff verify` lists each extra block and unpaired marker with its line under
`markerProblems`, and the next `write` repairs them with no operator edit.
**One current notes block (AISDLC-933).** For the planner, `write` keeps exactly one
`## RESUME HERE` section in the live file (the last one) and appends the older ones, plus any
prose before the markers that is not frontmatter or the `# ` title, to
`<basename>_archive.md` beside it, so the generated block is the first content after the
header. The output reports `archivedBlocks` and `archiveFile`; a write with nothing new to
archive touches neither file. Pass `--no-archive` for the old block-only behaviour. Put notes at the end of the
file: `read` prints the generated block, then the last 8000 characters (cut at a line boundary)
of the prose outside the markers, then the file path; `--full` prints the whole file.

**Default `read` view (AISDLC-1535).** The written file is complete; only what `read` prints is
trimmed, and the SessionStart reload gets the same trimmed view.

- `## Pending asks` shows one line per open ask key, the newest `asked` entry.
- Keys whose newest ask is more than 7 days old collapse into one line:
  `N older asks (handoff read --full lists them)`.
- `## Outward actions` and `## Transcript` are left out.
- `## STALE HANDOFF`, with its recall command, still prints above the handoff.

`handoff read --full` prints the file as written: every open `asked` entry, the outward actions
and the transcript digest.

**Committed versus regenerated (AISDLC-1136, DEC-0370).** The whole `.claude/memory/` folder is
gitignored and private: memory notes are not committed. `cli-hierarchy up` copies it once a day to
`~/.ai-sdlc/memory-backups/<repo-id>/repo-claude-memory/<date>/`. Also gitignored:
`.claude/settings.local.json`, `.claude/transcripts/` and the project `.mcp.json`. A fresh clone
copies the template: `cp .mcp.json.example .mcp.json`, then adjust the `backlog-ent` and
`backlog-io` sibling checkout paths (`../ai-sdlc-enterprise`, `../ai-sdlc-io`) to your machine.

Raw session history behind a handoff is the original transcript: [`transcript-archive.md`](transcript-archive.md).

Call `write` after each state change (a ruling recorded, a task claimed, a verdict written, a
brief sent). `read` recomputes the hash first and regenerates a missing or stale file, so a
stale file is never read as current.

**Outward-action ledger (AISDLC-1049).** `handoff note` appends one JSON line
(`at`, `role`, `kind`, `url`, optional `summary`) to `handoff_ledger_<role>.jsonl` beside the
handoff (`.claude/memory/` for the planner, `<board-dir>/handoff/` otherwise). Use it in the same
turn as any post outside the repository (an issue filed, a comment, a hand-opened PR, a message
to another project's session). An unknown `--kind` is refused with the allowed list. `write`
renders the newest 20 lines, newest first, under `## Outward actions` inside the generated block,
and `read --full` prints them. The ledger is append-only: `write` never rewrites it.

**Pending asks (AISDLC-1163).** Kinds `asked`, `settled` and `dropped` take `--ref <key>` (a draft path,
`DEC-NNNN`) instead of `--url`; `asked` also needs `--summary` and `--operator-only` (below). Use `settled` when the ask was answered and
`dropped` (AISDLC-1535) to close one that will not be answered, with the reason in `--summary`. `write` adds `## Pending asks` to the generated block, listing
every `asked` entry with no later `settled` or `dropped` entry for the same ref (`at`, ref, summary), folded over the whole
ledger file, not the 20-entry window; `(none)` when empty. A rotated session sees open asks in its first `handoff read`.

**Reason on an ask (AISDLC-1798).** `--kind asked` needs
`--operator-only <legal|money|credentials|identity|outward-post>`: why only the operator can answer.
Without a valid value the command exits 2, records nothing and names the three ways: do or file a
class (a) item; open a decision with a timebox that takes the recommended option for class (b); or
record the ask with a reason. The reason prints with the ask (`[operator-only: money]`). Entries
written earlier have none and still load and print.

**Recommendation gate (AISDLC-1798).** A plugin `Stop` hook (`hooks/recommendation-gate.js`), active
only in a planner session of the hierarchy, reads the last reply. A paragraph, list item or table
row that recommends an action or asks for a go must name a task, decision or pull request (a list or
table introduction is covered when every item does), unless the turn already wrote a ledger entry.
Otherwise the reply is sent back once with the three ways. It never sends back a turn that already
continues because of a Stop hook, and any error of its own allows the reply. Code blocks and quoted
lines are ignored. The phrases are one list, `hooks/lib/recommendation-phrases.js`. Each send-back is
one line in `.ai-sdlc/artifacts/_recommendation-gate/log-YYYY-MM-DD.jsonl`, so false alarms can be
counted. The hook files, decides and posts nothing; class (c) items, posts to other people and an
explicit no or hold from the operator work as before.

**Unfiled tasks (AISDLC-1774).** `--kind task-proposed` records a task the planner proposed and has
not filed (`--ref <key>`, `--summary <title>`, planner only). `--kind settled` closes it and must
name the task or decision id in `--summary`; `--kind dropped` closes it unfiled. The ledger keeps it
across `write`, a clear and a new day. The generated block lists open ones under `## Unfiled tasks`
(`read` prints a count, `read --full` every one), `orient` lists the oldest 10 with their age, and the
`unfiled-task` watchdog row reports one older than 3 days, then again at most once a day. Every
recommendation ends its turn done or filed (class a), as a timeboxed decision that takes the
recommended option (class b), or as a recorded ask naming what only the operator can do (class c, and
posts to other people). No reply means go ahead for (a) and (b); an explicit no or hold stands.

**Resume contract.** After any `/clear`, the first thing a loop body does is
`handoff read --role <r>`; the file and the board are all a fresh context needs. The resume
command per role is `/ai-sdlc:planner`, `/ai-sdlc operator-dispatch` and `/ai-sdlc executor`.

### Claim order and `ranking` (AISDLC-1208, RFC-0062)

In both modes a queued task with an open pull request is claimed before a task without one (AISDLC-1846): the manifest resumes or fixes a pull request, or `landing/` records an open task pull request for it. Within each of the two halves the order is set by `ranking:` in `.ai-sdlc/dispatch.yaml`. Eligibility, holds, the budget floor and the executor limits decide what may be claimed, as before:

- `effective-priority` (default, also with no file or no key; AISDLC-1947): the tuple `(wave, effectivePriority desc, criticalPathLength desc, ageBonus desc, id)`. Effective priority is RFC-0014's `max` over downstream tasks (`critical` = 4), so a low leaf that unblocks a critical task outranks an unrelated high one. It is read from the backlog task's `priority:`; the manifest priority counts only for a task that is not in the backlog, or when `reprioritize` marked it (AISDLC-1992). `ageBonus` is `clamp((ageDays - 30) / 180, 0, 1)` from the manifest's `dispatchedAt`. Manifest mtime is never a key.
- `legacy` (to go back, put `ranking: legacy` in `.ai-sdlc/dispatch.yaml`): wave, manifest priority (`critical`, `high`, `medium`, `low`), then enqueue time. `cli-dispatch board` prints one extra line, `ranking: diverges at position N: legacy A, effective-priority B` or `ranking: identical`, comparing this order with the new one.

`critical` sorts first under both modes.

Under `effective-priority`, `cli-dispatch board` also prints `cost-ranking: diverges at position N: count A, cost B` or `cost-ranking: identical` (AISDLC-1949). It is a shadow comparison that never changes the claim order: `criticalPathLength` is replaced by the summed expected cost of the path. A task's cost is the log-normal median from the usage ledger of completed tasks with a size estimate, the size midpoint with no such data, and 1 with no estimate (`pipeline-cli/src/estimation/cost-model.ts`).

### File-overlap hold and the filing warning (AISDLC-1596)

Two tasks that change the same files do not raise throughput: the second pays a conflict round, a review round and CI runs. The claim therefore holds a queued task whose file set overlaps an inflight task's file set; `cli-dispatch board` and `status` show `overlaps inflight <id> on <paths>`. The spawn side reads the same eligibility (`peekQueueOrder`), so no executor starts for a held task. The task becomes eligible on the tick its blocker leaves `inflight/`, like `after`.

- The candidate's files: its task frontmatter `references:` and `creates:` (a trailing `/` is a directory prefix).
- An inflight task's files: the open PR's `files` in `pr-snapshot.json`, else `git diff --name-only <base>` of its worktree (committed and uncommitted), else its frontmatter `references:` and `creates:`. `<base>` is the merge base of the worktree's `HEAD` and the default branch (`origin/HEAD`, else `main` or `master`, remote-tracking first), so files that landed while the task waited in the queue do not count; the manifest's `baseSha` is used only when there is no merge base.
- `OVERLAP_EXCLUDED_PATHS` (`pipeline-cli/src/dispatch/file-overlap.ts`) never count: `backlog/`, `spec/` (RFCs), `docs/rfcs/`, `docs/specs/`, review and dispatch state, `CHANGELOG.md`, `pnpm-lock.yaml`.
- A candidate with no countable files degrades open, as before, and the claim logs once that it could not tell.
- Ordering, the budget floor, sequence groups and `after` are unchanged.

At filing, `cli-file task --check` and `--pr` warn (never refuse) when the new task's `references:` or `creates:` overlap an open task with no `dependencies` edge in either direction and no shared `sequenceGroup`; the warning names both tasks and appears in the `--check` output and the filing PR body.

**Planner:** declare a `dependencies:` edge or a `sequenceGroup` for sibling tasks that touch the same component, and list the files each task changes in `references:` or `creates:`, not only the RFC.

### Dispatch loop measures itself (RFC-0051 section 6)

The dispatch loop is meant to be mechanical, so `tick` measures it:

- **Tick marker.** Every tick emits a `DispatchTick` event (`tickId`, `startedAt`, `endedAt`,
  ordered `steps`, `nextWakeSec`) so the usage ledger can bucket the dispatch session's model
  calls per tick. A call belongs to the tick that had started at or before it and the next had
  not, and to the latest step of that tick that had started.
- **Turns per tick.** `cli-usage scorecard` prints an `operator-dispatch` line (and a
  `dispatchTurns` field in JSON) with the median and p90 turns per tick over the window,
  against `dispatch.turnsPerTickBudget` (default 5, see [`usage-ledger.md`](usage-ledger.md)).
  The dispatch session's calls are recorded under the agent role `operator-dispatch`.
- **Decision on overrun.** When the median over the last 20 completed ticks exceeds the
  budget, `tick` files one Decision (scope `dispatch-turns-per-tick`) naming the step that used
  the most turns, with the options `move-step`, `raise-budget` and `accept`. Further overruns
  while it is unanswered file nothing (`turnBudget.skipped`).

### Context thresholds (AISDLC-815, AISDLC-1036)

The auto-clear Stop hook, `cli-hierarchy auto-clear` and `LAST_MESSAGE.md` persistence are gone
(AISDLC-1036): the [hierarchy hooks module](#the-hierarchy-hooks-module-executor-and-planner-roles) rotates a
session when `session.measure` pushes a token count over the role's threshold, so nothing parses a transcript.

| Role              | Default threshold (tokens) | Resume command               |
| ----------------- | -------------------------- | ---------------------------- |
| planner           | 150000                     | `/ai-sdlc:planner`           |
| operator-dispatch | 120000                     | `/ai-sdlc operator-dispatch` |
| executor          | 120000                     | `/ai-sdlc executor`          |

`cli-hierarchy status` prints the thresholds from `.ai-sdlc/dispatch/config.json` (display only: the hooks module rotates at the built-in values in the table above):

```json
{ "contextThresholds": { "planner": 150000, "operator-dispatch": 120000, "executor": 120000 } }
```

Missing or invalid values fall back to the defaults.

The same file takes a `scheduler` block (`url`, `plugin`, `timeoutMs`) that turns on the scheduler hook; see [scheduler-hook.md](scheduler-hook.md) (AISDLC-1513). `status` prints a `scheduler hook:` line only while it is configured.

### Context usage: status line, warning, handoff (AISDLC-728)

Three pieces work for all three roles; none of them blocks or refuses anything.

- **Status line.** `ai-sdlc-plugin/scripts/context-statusline.mjs` prints `ctx NN%`, green below
  the warn threshold, yellow from it, red from the crit threshold. Defaults 30 and 40 percent;
  set `AI_SDLC_CONTEXT_WARN_PCT` and `AI_SDLC_CONTEXT_CRIT_PCT` to change them. Enable it in
  settings: `{ "statusLine": { "type": "command", "command": "node <plugin>/scripts/context-statusline.mjs" } }`.
  It also records the percentage per session in `$TMPDIR/ai-sdlc-context-warn/<session>.json`.
- **Warning.** The `context-warn` Stop hook reads that record after each turn and, once the
  percentage reaches the crit threshold, shows one message: say "handoff", then `/clear`, or
  paste the `/compact Keep: ...` line it prints. It warns once per crossing and re-arms when the
  percentage falls below the warn threshold. `AI_SDLC_CONTEXT_WARN=off` silences it. The warning
  only appears once the status line has run for the session.
- **Reload.** SessionStart for sources `clear` and `compact` re-injects the role block for a
  roster session. Executors and dispatch also get a condensed `handoff read` (state block, last
  `## RESUME HERE`, file pointer), cut further so the whole hook output stays within the fixed
  prefix budget (10240 bytes). The planner gets one line naming `handoff read --role planner` and
  the handoff file, never its contents (AISDLC-1536), and is told to list scheduled jobs and
  recreate lost ones. For any source, a roster session's Frame reads
  `Role: <role> (hierarchy); agent-role: <value>`. The planner's routine is in
  `commands/planner.md`; dispatch batches non-blocking reports to the planner into one hourly
  digest (`commands/operator-dispatch.md`). The executor's clear-between-tasks flow is unchanged.

**Not verified or not possible with documented APIs** (written offline): the exact status line
JSON fields (`context_window.used_percentage`, `session_id`), the Stop hook `systemMessage`
output field, and the SessionStart `compact` source name are taken from the task's notes and
must be checked against current Claude Code docs. A hook cannot run `/compact` or `/clear`; it
can only print a line to paste. A mod could call `$.session.compact({ instructions })` from a
button (the `context-meter` mod calls it without instructions today), and whether a mod can run
`/clear` is unverified, so clearing stays a human action (or the module's 150k rotation above).

### `canary`

Loop canary (AISDLC-1102). `cli-hierarchy canary run --no-pr` enqueues two synthetic docs-only tasks
(`CANARY-<n>` and `CANARY-<n+1>`) and polls the board for five stages in order, each with its own
deadline counted from the previous stage: `claimed` (15 min), `developed` (30 min, the verdict lands
in `done/`), `verdictRecorded` (10 min, the dispatch tick handled it), `executorCleared` (10 min, the
clear stamp `canary-runs/cleared/<executor>.json` is newer than the verdict) and `reclaimed` (15 min,
the second task was claimed). `--no-pr` is required: the canary never opens a pull request. It
refuses under a hold.

```bash
cli-hierarchy canary run --no-pr
```

**While no executor may start** (AISDLC-1743): the executor cap is 0 (load headroom, pacer
allowance) or the running executors, real work included, fill it (`executors.max`, board ceiling).
No run starts, and `canary run` refuses; one progress line names the limit. A limit that appears
during `claimed` or `reclaimed` stops that stage's clock, and the record's `limits` field says how
long and by which limit. The other stages keep their deadlines, and so does a probe whose executor
is already started. A failure at `claimed` or `reclaimed` carries the `EXECUTOR CAP` line. When a
limit has kept every run from finishing for 24 hours, one more progress line says so; it is not a
failure. None of this applies with `AI_SDLC_EPHEMERAL_EXECUTORS=0`.

Records are `<board>/canary-runs/run-<n>.json` (`status` pass or fail, the stages seen, and on
failure `failedStage` and `reason`). A failure also sends the planner a message naming the stage.
The dispatch tick runs the canary without operator action: on the first tick after `up` and then
daily, never while the board is held. The synthetic `CANARY-` ids are excluded from the board's
queued, done and failed counts, and a failed canary verdict never runs the playbook. An executor
that claims a `CANARY-` task does no development: it reports a `success` verdict with the note
`canary` and stops.

### `usage`

Weekly token budget pacer (AISDLC-1072). `usage` reads the Claude Code OAuth credential from the macOS login keychain, makes one GET of the account usage endpoint and writes `<board>/usage.json`: both windows (`fiveHour`, `sevenDay`) with `utilization` (percent) and `resetsAt`, a sample timestamp, and a 24-hour ring of samples. It never prints or stores the token. With no credential or an unreachable endpoint it prints `{"available":false,"reason":...}` and the tick carries on (see `docs/operations/tooling-limitations.md`).

```bash
cli-hierarchy usage
```

The dispatch `tick` samples at most once per 5 minutes and applies one rule per window. The line is `allowed(t) = 100 * elapsed / total`: a straight line that starts at 0 percent at `resetsAt` minus the window length (7 days or 5 hours) and reaches 100 percent at `resetsAt`. It is computed from the reset time alone; no stored window anchor is read, so a stale or re-anchored sample cannot move it (AISDLC-1184). The seven-day line is never below a floor: `line = max(allowed(t), floor)` (AISDLC-1633, DEC-0520). The floor is `budget.lineFloorPercent` in `<board>/config.json`, a number from 0 to 100, default 10; any other value falls back to 10, and 0 turns it off. With the default it changes only the first 16.8 hours of a week. The five-hour line has no floor. `status` and the hold reason print the floored line. When utilization is above the line by more than the margin, the tick sets a hold with reason `budget: ...`; the pacer lifts its own hold on the first tick where no window is above its line by more than its margin (AISDLC-1319); the `resume` event in `hold-events.jsonl` carries `by: "pacer"` and each window's utilization, line, ahead and margin. Inside the band the executor cap of one paces the drain. `status` prints one `HOLD by <who> since <time>: <reason>` line while `.hold` exists (and the `hold` field in `--json`), and none otherwise. Margins come from `<board>/config.json`: `{ "budget": { "marginPoints": 2, "fiveHourMarginPoints": 10 } }` (seven-day default 2, five-hour default 10). A hold set by anything else is never touched. A budget hold blocks new claims only, like any hold; reports, verdicts and landings continue and inflight manifests are untouched. The pacer does not start work: the drain fills every hour the line allows.

`status` prints a `BUDGET` line: both utilizations, the line value, ahead or behind in points, and the projected time the current burn rate (oldest ring sample of the window to now) reaches 100 percent.

Executor cap (AISDLC-1076). The ephemeral-executor spawn cap is `min(executors.max, pacer allowance)`, recomputed every tick. `executors.max` is the ceiling: `AI_SDLC_EXECUTORS_MAX` in the environment, else `<board>/config.json` `{ "executors": { "max": 3 } }`, else the default 3. The pacer allowance is 0 when a window is above its line by more than the margin (the budget hold applies), 1 while utilization sits inside the margin band around the line, and unlimited when clearly behind the line or when no sample exists. The cap never drops below one while the allowance is above zero. `status` prints a `BUDGET` line and an `EXECUTOR CAP` line showing the cap, `executors.max` and the allowance.

**Extra repair slot (AISDLC-1997, DEC-0801).** While the pacer allowance is 1, a second executor may start, only when it starts a repair and no other repair is running. A repair is a queued entry with `resume` that names the task's own pull request (`resume.prNumber`) while the landing record shows that pull request open. An entry whose pull request is merged, closed or has no readable landing record is not a repair, and neither is an entry with only `fixesPr`. New work and the loop canary never take the slot, also when the running executor is itself a repair. An allowance of 0 starts nothing, and an unlimited allowance works as without the slot. `executors.max`, the board ceiling and the load headroom still limit the total. While the slot is in use the cap reads 2, the surplus step does not stop its executor (claimed or not), and the `EXECUTOR CAP` line ends with `extra repair slot: <task id>`.

Priority floor (RFC-0062 OQ-1, DEC-0385). `<board>/config.json` `{ "budget": { "priorityFloor": "none" } }` takes `none` (default), `high` or `medium`. With a floor set and a window projecting 100 percent before its reset (the `projected 100% at` time is earlier than `resets`), `cli-dispatch claim` and `peek --order` skip every task whose backlog `priority:` ranks below the floor (high above medium above low; a task with no priority counts as below) until the projection recovers; the `BUDGET` line ends with `FLOOR <value>` and `(active)` while it applies. An active `resume --budget` override suspends the floor, and the floor needs the repo's `backlog/` to read priorities. With `none` the line differs from before only by the trailing `FLOOR none`. The pacer's hold and the executor cap are unchanged.

The planner or operator overrides with `cli-hierarchy resume --budget`: it lifts a budget hold and exempts the current seven-day and five-hour windows until their reset; the override is written to `<board>/budget-override.json` and logged as `budget-override` in `hold-events.jsonl`.

### `gh-usage`

GitHub usage evidence per token (AISDLC-1439), attached to any `dependency-limit:github` escalation. It reads `<board>/gh-calls.jsonl` (the local user token) and every file or directory passed with `--ledger` (comma-separated; a directory contributes each `*.jsonl` below it, such as downloaded `gh-quota-*` artifacts of the gate workflow, token `actions`), and prints for each token: calls per hour over the window (mean, p95 and max of hourly buckets, empty hours included; unmetered `gh api rate_limit` reads are not counted), the lowest remaining quota seen per resource with its time, the count and times of rate-limit errors, and the top 10 call shapes (`api <endpoint>` with numeric ids as `:n`, else the first two words). `--since` takes `<n>d`, `<n>h` or `<n>m` (default `7d`); `--json` prints the same as one JSON object.

```bash
cli-hierarchy gh-usage report --since 7d
gh run download <run-id> --pattern 'gh-quota-*' --dir /tmp/gh-quota
cli-hierarchy gh-usage report --ledger /tmp/gh-quota
```

The ledger feeds it: a failed call carries `error` (first stderr line, at most 300 characters) and `rateLimited` (`true` when the text says `rate limit exceeded`, `secondary rate limit` or `abuse detection`). At most once per hour per session the runner or the shim appends a `gh api rate_limit` line whose `quota` holds `remaining`, `limit` and `reset` for `core`, `graphql` and `search`; an explicit `gh api rate_limit` call counts as that hour's snapshot. The gate workflow's `pr-ready` job ends, on success and failure, with a step that writes the Actions token's core and graphql remaining, limit and reset plus the run id to the job summary and the `gh-quota-<run-id>-<attempt>` artifact, and names any failed job whose log contains `API rate limit exceeded` (`rateLimitedJobs`).

### `timings`

Where the time goes (AISDLC-1414). Every `pipeline-cli/bin/cli-*.mjs` command appends one `command` span when it exits (exit code, also on failure and on SIGINT or SIGTERM), each `.husky/pre-push` step appends one `gate` span, and each verify-slot acquisition appends one `wait` span naming what it waited on (`a free slot`, `the exclusive full-scope marker`, `running verifies to finish`, or `none`). All three share one record shape, one JSON line each in `~/.ai-sdlc/timings.jsonl`: `kind`, `name`, `sub` (the subcommand word only), `waitedOn`, `startedAt`, `durationMs`, `exitCode`, `signal`, `pid` and `taskId`. No argv beyond the subcommand word, environment value, credential or file contents is written; a label that is not a short plain phrase or looks like a secret is dropped. `AI_SDLC_TIMINGS_FILE` names another file (`off` disables recording); above 5 MB the file is renamed to `timings.jsonl.1` and a new one starts.

`timings` prints, per command, gate and wait over the window, the count, failures, p50, p95 and max, then the slowest spans. `--since` takes `<n>d`, `<n>h` or `<n>m` (default `7d`); `--top` sets how many slowest spans are listed (default 10); `--json` prints the same as one JSON object.

```bash
cli-hierarchy timings
cli-hierarchy timings --since 24h --top 20
```

A command still running after the slow threshold (`AI_SDLC_SLOW_SPAN_SECONDS`, default 120; `0` turns the notice off) prints `[ai-sdlc-timing] <command> still running after <elapsed>; current span: <span> (<elapsed>)` to stderr, then again every 60 seconds; the current span is the innermost one, such as a verify-slot wait. Commands that run until stopped by design (`cli-dispatch-supervisor`, `cli-hierarchy attach`, `executor-start` and `webhook`) get no notice. `status` lists the spans over the threshold that ended in the last hour (`slowSpans` in `--json`), and nothing when there are none.

### `hold`

Pause the drain without silencing it (AISDLC-899). `hold` writes `<board>/.hold`
(`{reason, since, by}`); `resume` removes it. Only the planner or the operator at a shell may run
either; dispatch and executors are refused.

```bash
cli-hierarchy hold --reason <text>
cli-hierarchy resume [--budget]
```

While held, `tick` still ingests briefs, watches verdicts, classifies PRs and returns `reports`
and `escalations`, plus `held` (`reason`, `since`, `by`); it does not spawn executors, clear
executors, run the playbook, re-queue failures or reap stalled claims (a failure becomes an
escalation instead). A hold never gates teardown (AISDLC-1417): a finished dynamic executor is
downed, orphaned sessions are reaped and idle surplus is downed as on any tick (see the termination
rule under [`spawn`](#spawn)).
`executor-start` claims nothing, prints `BOARD HELD: <reason>` and returns `taskId: null` with
`held`. A held board with open work wakes on the `active` cadence. The tick JSON also carries
`blockers`: the hold, failures awaiting the planner, queued tasks waiting on an unfinished
prerequisite, and queued work with no running executor; dispatch sends it to the planner whenever
it differs from `<board>/.blockers-sent.json`. Holds and resumes are appended to
`<board>/hold-events.jsonl`.

The tick JSON also carries `eligibleQueued` (queued task ids that can be claimed, in claim order; empty
while held), `idleExecutors` (names of idle executor sessions) and `holdLifted` (true on the first tick
after a hold was lifted). The hooks module wakes idle executors on every tick that has both, not only
when a brief was ingested; an executor woken on one tick is skipped on the next (one-tick back-off), and
`holdLifted` clears the back-off.

| State   | Claims | Spawns | Relaunches / re-queues | Teardown of finished executors | Reports and escalations |
| ------- | ------ | ------ | ---------------------- | ------------------------------ | ----------------------- |
| running | yes    | yes    | yes                    | yes                            | yes                     |
| held    | no     | no     | no                     | yes                            | yes                     |

A hold limits actions, never reporting; the rule is rendered once from `prompt-rules.js` into the
planner, dispatch and executor commands.

### `pr-hold`

Hold one PR open for a human without pausing the board (AISDLC-1386). `pr-hold <pr> --reason <text>`
adds the `ai-sdlc/hold` label (creating it in the repository when missing) and posts the reason as a
PR comment. Holding also turns GitHub auto-merge off (`gh pr merge <pr> --disable-auto`; a PR that was
not armed is held all the same), because an armed PR merges on green without anything reading the
label. `pr-hold <pr> --clear` removes the label and comments that the hold was lifted. Only the
planner or the operator at a shell may run it; dispatch and executors are refused. Prints
`{"ok": true, "pr", "held", "label", "by", "disarmed"}` (`disarmed` only when holding).

```bash
cli-hierarchy pr-hold <pr> --reason <text> [--until <date>]
cli-hierarchy pr-hold <pr> --until <date>
cli-hierarchy pr-hold <pr> --clear
```

**`--until <date>` (AISDLC-1529).** A PR that is expected to wait is held with an expiry. `--until`
takes an ISO date (the end of that day, UTC) or date-time; a value that does not parse or is in the
past is refused with exit 2 and nothing is changed. On an already held PR, `pr-hold <pr> --until
<date>` sets a new date. The date is stored as `holdUntil` in the PR's landing record
(`.ai-sdlc/dispatch/landing/<pr>.json`; a PR with no record gets one), never in the label or the
comment, and `--clear` removes it with the label. **The date does not lift the hold:** a held PR that
becomes ready stays unmerged until someone runs `pr-hold <pr> --clear`; the merge gate is unchanged.
The gap watchdog lists each held PR with its date (`heldPrs[].holdDate`). It does not report a held PR
until the date passes; a hold with no date counts as expired and is reported, and after the date the PR
is reported like any other gap (limit `stuckAfterMinutes`, 60 minutes by default) until the hold is
cleared or given a new date. When a held PR with a future date is green and clean, the watchdog adds
`heldReady: [{pr, holdUntil}]` to that run's line in `watchdog.jsonl`, so that a PR which waited on the
label while ready can be counted.

The label is added and removed through the REST issues-labels API (`gh api -X POST|DELETE
repos/{owner}/{repo}/issues/<n>/labels`), not `gh pr edit`, which reads the PR through GraphQL and
fails where Projects (classic) is deprecated (AISDLC-1503). Holding refuses a merged or closed PR,
naming its state. `status` prints one `HELD PR #<n> ... age <age>, until <date>|no date` line per PR
carrying the label, marks a date that has passed `EXPIRED`, and flags one that is merged or closed as
`STALE` (clear it with `pr-hold <n> --clear`).

Stopping controls left after DEC-0467:

| Control                                        | Stops                                             | Seen by                        | Who may set and clear                                                    |
| ---------------------------------------------- | ------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------ |
| `ai-sdlc/hold` label (`cli-hierarchy pr-hold`) | Landing of one PR (arm, flip, merge)              | Every checkout, the merge gate | Planner or operator via `pr-hold`; anyone with label rights on GitHub    |
| `cli-hierarchy hold`                           | Claims and relaunches on the board; never landing | The board's checkout           | Planner or operator (`hold` / `release`)                                 |
| Draft PR                                       | Landing, only when converted to draft by a person | Every checkout, the merge gate | A person converts to draft and marks ready; the pipeline never drafts it |

Adding or removing the label by hand on GitHub has the same effect. While the label is on the PR:

- `cli-merge-if-eligible` refuses both merge and `--arm` with `PR is held (label ai-sdlc/hold)`, and
  turns off auto-merge when it is armed (never in `--dry-run`). The label is read again just before
  arming or merging, so a label added mid-run still stops it.
- The [PR reconciler](#pr-reconciler) records the action `held` (ruling `label ai-sdlc/hold`) and takes
  no arm, flip, merge, rebase or re-enter action on the PR; a PR that merged anyway is still marked
  landed. A held PR that is still armed (labelled by hand, or re-armed) gets the action `disarm-held`,
  which turns auto-merge off; the next pass records `held`.

- The mark-ready sweep leaves a held draft a draft and reports `held (label ai-sdlc/hold)`, and the
  auto-arm workflow that `init` writes skips a held PR (AISDLC-1821).

Converting the PR to draft does not hold it; use the label. `hold` pauses the whole board instead.

### `block` and `unblock`

Park one queued task without pausing the drain (AISDLC-1043). `cli-dispatch block` moves
`queue/<id>.dispatch.json` to `blocked/` and records `block: {blockedAt, blockedBy, reason}`; the
claim logic never reads `blocked/`, and `cli-hierarchy status` lists each blocked task with its
reason. It refuses an inflight, done or failed task and is a no-op on an already blocked one.
`unblock` returns the manifest to `queue/` with `after`, `priority` and its queue position
unchanged. Use `hold` to pause every claim; use `block` to park one task while the others drain.

```bash
cli-dispatch block --task-id <id> --reason <text> [--by <name>]
cli-dispatch unblock --task-id <id>
```

### `resume`

Remove the hold set by `cli-hierarchy hold`; see [`hold`](#hold). Prints `{"ok": true, "resumed": <bool>}`.

### `scale`

Set or clear the runtime executor ceiling (AISDLC-1083), so the planner or dispatch can shrink the pool without editing config.

```bash
cli-hierarchy scale --max <n> --reason <text>
cli-hierarchy scale --clear
```

| Option            | Meaning                                                        |
| ----------------- | -------------------------------------------------------------- |
| `--max <n>`       | Ceiling on spawned executors, written to `<board>/scale.json`. |
| `--reason <text>` | Why (required with `--max`).                                   |
| `--clear`         | Remove the ceiling.                                            |

Every set and clear is appended to `<board>/scale-events.jsonl` with the caller's roster name. **Tighten-only:** a `--max` above `executors.max` is refused with a message naming the config key (`AI_SDLC_EXECUTORS_MAX`, or `"executors": { "max" }` in `<board>/config.json`); the ceiling can lower the cap, never raise it. Executors may not scale.

**Cap formula.** The spawn cap is `min(executors.max, board ceiling, pacer allowance, load headroom)`, recomputed every tick, plus one while the extra repair slot is in use (pacer allowance 1, and `executors.max`, board ceiling and load headroom all at least 2; see **Extra repair slot** above). Load headroom follows measured idle CPU, not the load average (DEC-0696, AISDLC-1808):

- It is 0 when available memory is under 4 GiB.
- It is the running executors plus one when the CPU was at least 15 percent idle on average over the last 5 minutes.
- Otherwise it is the running executors: nothing new starts and nothing running is stopped.

Every `tick` stores a reading of the summed `os.cpus()` times in `<board>/cpu-readings.json`; idle percent is the idle difference divided by the total difference. Only the tick writes readings; `status`, `limits` and the watchdog read them. The window begins again at each executor start, so there is at most one start per window. With no full window (first tick, more than 10 minutes between readings, counters that went backwards after a restart, a missing or broken file) nothing new starts until 5 minutes are measured. The watchdog reports claimable tasks that wait on this limit, and names the idle percent. The `up` resource gate is separate and still reads the load average. When the cap has stayed below the running count for two ticks in a row, the tick downs the surplus, choosing only executors with no inflight task; an executor holding a task is never downed for scale. `status` prints the `EXECUTOR CAP` line with all four inputs and the one that limits.

### `tick`

One wake-up of the dispatch loop: ingest briefs, handle new verdicts (clear the finished
executor, run the unblocking playbook), and print the escalations and reports to send, as
JSON.

```bash
cli-hierarchy tick [--worker <dispatch-name>] [--report-every-ms <n>]
                   [--retry-limit <n>] [--work-dir <path>]
```

| Option                  | Meaning                                                                   |
| ----------------------- | ------------------------------------------------------------------------- |
| `--worker <name>`       | Optional; when given it must equal the calling session's own roster name. |
| `--report-every-ms <n>` | Spacing of progress reports (default 900000).                             |
| `--retry-limit <n>`     | Re-queues allowed per failed task (default 2; a larger value is refused). |
| `--work-dir <path>`     | Repository root (default the current directory).                          |

Dispatch-session command, guarded like `clear`. Effects: moves manifests into `queue/`,
requeues failed tasks within the retry limit, clears executors whose tasks reached a
verdict, flips CodeQL-clean drafts ready when `mark-ready-after-codeql` is granted (only if the head has a `refs/ai-sdlc/verdicts/<sha>` ref on origin, AISDLC-1237), and
lands eligible own-author PRs when `land-eligible-prs` is granted.
The JSON also carries the caller's `identity` (`name`, `planner`), the `handoff` file text,
`selfClear` (whether `TMUX_PANE` is set) and `nextWakeSec`/`wakeReason`: 30 when a brief or
verdict was handled, 300 when work is queued or inflight, 1800 when the board is empty and
nothing is inflight. The session sleeps that long (a new brief or verdict file wakes it
early), so an idle board costs at most two model calls an hour. A draft PR whose CodeQL
run is still pending waits up to the idle interval (1800 s) before mark-ready flips it, and
a standing failed Analyze job does not shorten the sleep. Exit `0`; `1` on a guard refusal; `2` on a malformed number or a retry limit above
the cap.

**Two cadences (AISDLC-960).** The busy 30 s tick works on the board alone: it claims, clears and
reissues from local files and makes no GitHub call. Its GitHub reads (human-attention list,
mark-ready, landing) run at most once per 5 minutes (`GITHUB_READ_INTERVAL_MS`, stamped as
`lastGithubReadAt` in `operator-dispatch.state.json`), earlier only when the webhook receiver
touched `<board>/.reconcile-wake` after the last read. The CI sweep runs on its own timer:
`cli-ci sweep` runs at most once per 15 minutes per board, whether or not `--board-dir` is named
(the default board is `<cwd>/.ai-sdlc/dispatch`; stamp `<board>/.ci-sweep.json`), and lists runs with
`--limit 500`. `--dry-run` neither reads nor writes the stamp. A run whose cancel GitHub refuses with
`Cannot cancel a workflow run that is completed` is recorded in the stamp (newest 200 ids) and is not
cancelled again; the sweep prints one `skipped` line for them. Any other cancel failure is not recorded
and is retried on the next sweep (AISDLC-1298).

**Rejected briefs (AISDLC-952).** A brief the board refuses is recorded in
`operator-dispatch.state.json` as `rejected[<file>] = { mtime, error, parentHead }` (the older
number-only value, an mtime, is still read). Every tick lists each still-rejected brief in
`ingestErrors` with its stored error, so the handoff and status line keep showing it until it
ingests. A rejected brief is retried when its mtime changes (the planner edited it) or when
the parent `HEAD` differs from the one recorded at rejection (a fast-forward that brings the
missing task file); otherwise it is not retried.

**Landing step (AISDLC-894).** With the `land-eligible-prs` operational action granted in
`.ai-sdlc/agent-role.yaml`, every tick lists the open, non-draft pull requests whose author
is on the policy's `mergeAuthors` list and passes each through `runMergeIfEligible`, the one
governed path to a landing: policy read from main, author, head commit and required checks
are all re-verified, and this step issues no raw `gh` call that lands anything. When GitHub
auto-merge is available (`autoMergeAllowed` from `gh repo view`) the PR is armed, once per
head sha; when it is unavailable or cannot be read, the PR is squashed at once, but only
when it is green and CLEAN. A landing (squashed or armed) stamps `landed` (ISO-8601) on the
task's verdict in `done/`. A refusal is written once per head sha to
`<board>/notes/land-<pr>-<sha>.refused.txt`; the attempt is repeated each tick, since a
pending check turns green later. The tick result carries `landed` (`landed`, `refused`,
`error`). Without the grant the tick makes no arm or squash call.

**Stall check (AISDLC-826).** Every tick also checks each inflight claim once. The
claim's pipeline record (`phase`, `currentStep`, `lastHeartbeat`, written by `next-step`, AISDLC-1226) is the only
input. A claim is stalled when it has no verdict in `done/` or `failed/`, no live `next-step` runs under its holder, and
its `phase` is `done` or `aborted` (DEC-0392: heartbeat age never reaps; pane death and the developer round budget are the
other two liveness signals, see [A reaped claim is never restarted from zero](#a-reaped-claim-is-never-restarted-from-zero-aisdlc-1219-dec-0392)). It moves to `failed/` with
`cause: idle-with-claim`, `lastStep` and `heartbeatAgeMs` (informational); the holder is cleared (which restarts its
executor loop with `/ai-sdlc:executor`) and the task goes back to `queue/` through `requeueFailed`. An idle executor
with a live `next-step` process (a backgrounded verification) is spared. The executor writes the verdict (Step 3 `complete`), a `done` claim is spared for `terminalGraceMs` (default 5 minutes) after the phase flip, and `complete` over an existing verdict with the same outcome is a no-op while a different outcome is refused naming both (AISDLC-1230); the diagnostic names the flip time, the reap time and the expected worker.
The tick result carries `stalled` (`taskId`, `worker`, `ageMs`, `step`, `requeue`) and a progress line
per reap. This is operational: the planner is not asked. Clearing needs
`clear-executor-context`.

**PRs needing a human (AISDLC-888).** Every tick lists each open PR whose title contains
`[needs-human-attention]`, or whose `done/` verdict is `iterate-needed` with the iteration
budget spent, as a progress line: PR number, age, draft or ready, merge state and open
finding count (read from the PR body). The tick result carries the same rows as
`humanAttention`. A flagged PR older than 24 hours adds one more line, `PR #N needs a human
for Nh`; no new notification channel is involved. The operator digest prints a
"PRs needing a human" section with the same rows and omits it when there are none. Both use
the single classifier `classifyHumanAttention` (`hierarchy/human-attention.ts`).

**Parent upkeep (AISDLC-981).** The tick owns the shared parent checkout. Once per tick it
runs the orchestrator-state recovery (`check-orchestrator-state.sh`), the merged-worktree
sweep and the untracked-file sync with stale-debris prune; the sweep reuses the wake's
open-PR snapshot, so branches with an open PR cost no `gh` call. A refusal is a progress line
(`parent upkeep refused: ...`) and the `parentUpkeep` field of the tick result. The progress line
is sent once while its text stays the same, and again when it changes or returns after a clean
upkeep; the last one is kept in the board's loop state (AISDLC-1710).

**Skipping the unchanged check (AISDLC-1738).** The tick runs `check-orchestrator-state.sh` only
when one of its inputs differs from those of its last clean run (exit 0, no `WARN` or `ERROR`
line), and at least every 10 minutes. The inputs are `HEAD` (branch and commit), `origin/main`
(fetched every tick), the index, the output of `git status` (staged, changed and untracked paths),
the repository config and the script file. The record is `.git/ai-sdlc-upkeep-clean.json`; delete
it to force the check on the next tick. `/ai-sdlc execute` always runs the check.

Untracked files never refuse the upkeep. The framework's runtime paths (`.claude/memory/`,
`artifacts/_orchestrator/`, `artifacts/_governance/`, `.ai-sdlc/usage/`, `.ai-sdlc/context/`,
`.ai-sdlc/_decisions/events/`) are ignored; any other untracked file that is not a task file is
named in a `parent upkeep notice: ...` progress line and left as it is. The tick skips
the upkeep for low quota. Executors no longer repair the parent: `initTask` (Step 0) only
asserts the parent is on `main`, has no tracked changes and is at or behind `origin/main`, and
otherwise refuses with a reason that points at the dispatch tick.

A standalone `/ai-sdlc execute` (no `AI_SDLC_HIERARCHY_SESSION` in the environment) still runs
the repairs inline. Set `AI_SDLC_PARENT_UPKEEP=inline` to force that inside a hierarchy
session, or `AI_SDLC_PARENT_UPKEEP=assert` to force the assertion outside one.

### `playbook`

```
cli-hierarchy playbook --task <task-id> --action <rebase-push|retrigger-ci|requeue> [--worker <dispatch-name>]
```

Runs one named playbook step for one task (AISDLC-918), through the same guarded runner and
grant checks as `tick`, and records an `OperatorPlaybookAction` event like a tick-driven step.
It reads the task's failure record from `failed/`; a task with no failure record exits 1, and an
`--action` outside the three steps exits 2. A step whose operational grants the role lacks
(`rebase-push` needs both `rebase-own-branch` and `lease-push-own-branch`) is refused, recorded
and escalated. Dispatch-session command: the lease-push grant is exercised only through the
playbook (`tick` or this command), never a typed push; the PreToolUse lease-push guard is unchanged.

A failure record with cause `push-non-fast-forward` (written when the pipeline's push step is
refused as non-fast-forward) is classified by `tick` as `rebase-push`.

**Fast-forward push needs no lease (AISDLC-1154).** A resumed Step 11 lease-pushes with the remote head recorded at Step 3 (a mid-run fetch must not widen a force lease, AISDLC-738). When the developer subagent pushed during the run, that lease is stale and git rejects the push. Step 11 then fetches `origin/<branch>` and, when it is an ancestor of HEAD, pushes plainly (`git push -u origin HEAD:refs/heads/<branch>`, no force flag), since a fast-forward cannot clobber anything. A remote head that is not an ancestor still aborts, naming both shas for a human to reconcile; only that shape carries the `push-non-fast-forward` cause (`PUSH_NON_FAST_FORWARD_CAUSE` in `playbook.ts`).

### `route-decision`

Record that a decision was routed to a tier (emits a `DecisionRouted` event).

```bash
cli-hierarchy route-decision --decision-id <id> --route operational|design --to <name>
                             [--task-id <id>] [--worker <name>]
```

| Option               | Meaning                                                     |
| -------------------- | ----------------------------------------------------------- |
| `--decision-id <id>` | Decision Catalog id (`DEC-0000`).                           |
| `--route <name>`     | `operational` or `design`.                                  |
| `--to <name>`        | Session name or role that now owns the decision.            |
| `--task-id <id>`     | Task the decision belongs to (optional).                    |
| `--worker <name>`    | Optional; must equal the calling session's own roster name. |

Dispatch-session command, guarded like `clear`. Prints `{ok, decisionId, route, routedTo}`.
Exit `0`, `1` on a guard refusal, `2` on a missing or invalid argument.

### `send`

Check a peer address, the planner's roster guard (AISDLC-1036). It delivers nothing (AISDLC-1464, DEC-0455 a).

```bash
cli-hierarchy send --to <name-or-from-address> --text "<message>"
```

`--to` is a session name listed in this project's roster (`<board-dir>/hierarchy.json`, the list `status` prints), the
`from="uds:/tmp/cc-socks/<pid>.sock"` address of a cross-session message this session received (the hooks module records
it in `<board-dir>/handoff/received-<session>.json` on `session.receive`), or the sender name recorded with such an
address. A stale address is re-resolved through the session registry by its sender name; a dead one is dropped from the
received log. Any other name is refused with exit 1 and a reason that names the roster source and the names it does list.

A resolved target is also exit 1: the harness publishes no socket wire format, so a raw line written to a session socket
was dropped while the CLI printed `ok`, and a pane-typed line reaches the model as operator input. `send` therefore
never writes to a socket and never types into a pane (the planner notifier used by `escalation-file`, `canary` and the
held-triage tick still writes a raw socket line and is not yet migrated); stderr names the target and its live socket, and stdout prints
`{"ok":false,"sent":false,"to":...,"address":...}`. The working delivery channels are:

- **`SendMessage`** from a model session (the planner, an executor), to the roster name or the live address.
- **`$.session.send`** from a hooks module. The dispatch module uses it for `enqueue` wakes, planner notices and
  `rotate` requests, and records each send in `<board-dir>/handoff/sent-<to>.json`.

The receiving module writes a receipt for every cross-session message in `<board-dir>/handoff/receipt-<session>.json`
(sender, first words, `consumed` with its label or `forwarded` to the model). `status` prints, per session, the last
send with its receipt state (`received`, `pending`, `missing` after two minutes, `refused` by the host) and marks a
send with no receipt `UNHEALTHY`, also when the session's socket file exists: a socket file is never health. Each
module rotation attempt appends one line to `<board-dir>/log/rotations.jsonl` (role, session, tokens, `handoffOk`,
`clearOk`, `fallback` of `none`, `compact` or `exit`, and the step's `reason`); `status` prints the last one per session as `last rotation of
<name>: ...`.

Exit `2` on a missing `--to` or `--text`. A mistake guard, not authentication.

### `demo`

Regenerate the terminal demo clip from a scenario file, with nobody at the keyboard (AISDLC-1079).
The clip shows one unit of work: the operator states a feature, the planner surfaces open
questions, the operator answers them, a brief goes to dispatch, an executor opens a PR, and the PR
lands.

```bash
cli-hierarchy demo --scenario <file> --out demo-out
cli-hierarchy demo run --scenario <file> --out <dir>
cli-hierarchy demo cut --cast <dir>/hierarchy.cast --beats <dir>/beats.json --out <dir>/hierarchy.cut.cast
cli-hierarchy demo render --cast <dir>/hierarchy.cut.cast --out <dir>
```

With no stage, `demo` runs the three stages in order and stops at the first non-zero one.

**Scenario file** (JSON): `request` (the one-sentence feature the operator states), `task` (an
existing `To Do`, dispatchable backlog task that implements it), `author` (optional, passed as
`--by`; default `operator`), `decisions` (at least two of `{ summary, options: [{ id, description }],
answer, rationale }`, `answer` being one of the option ids), `brief` (`{ tasks: [ids] }`),
`timeoutMinutes` and `pollSeconds`. A scenario missing a field is rejected with the field name.

**Scenario tasks are reserved.** The task a scenario names is held out of every brief until the
demo run consumes it (the run is what lands it). When a scenario's task has landed by another path,
retire the scenario in the same PR; the loader test fails until you do. No scenario ships at present: `home-page.json` was retired because no open `To Do` task was
free of every brief and queue. Add one under `pipeline-cli/demo/scenarios/` when a reservable task
exists; the loader test checks every file there. The test fixture is
`pipeline-cli/src/hierarchy/fixtures/demo-scenario.json`.

**Stages.**

- `run` checks that `asciinema`, `agg` and `ffmpeg` are on PATH (one line per missing tool), that
  the roster has an idle executor, that the task is `To Do` and dispatchable, and that the checkout
  is clean. It then re-executes itself (`demo run --inner`) under `asciinema rec --overwrite
--idle-time-limit 2 --cols 120 --rows 30`, writing `<out>/hierarchy.cast`. The inner run adds each
  decision (`cli-decisions add`, scope `issue:<task>`, source `ad-hoc`), lists them, answers them,
  runs `cli-hierarchy brief --tasks <ids> --notify`, then polls `cli-dispatch board --json`,
  `gh pr list --search <task>` and `gh pr view` once per `pollSeconds`, printing one line per
  transition, until the PR is `MERGED` or `timeoutMinutes` elapse. Each beat (`request`,
  `questions`, `answers`, `brief`, `pr-opened`, `pr-landed`) is written to `<out>/beats.json` with
  its elapsed seconds on the recorded clock (idle gaps capped at 2 seconds, like the recording), so
  the cut never parses terminal text.
- `cut` keeps at most 8 seconds of events around each beat (2 before, 6 after), drops the rest,
  rescales any gap over 1.5 seconds down to 1.5 seconds, and writes a cast of 30 to 60 seconds.
  It reads asciicast v2 or v3.
- `render` runs `agg` (dark theme, font size 22, 120 by 30 cells) to a GIF, then `ffmpeg` to
  `hierarchy.mp4` (libx264, crf 18, yuv420p, faststart) and `hierarchy.webm` (libvpx-vp9, crf 32),
  both without audio, extracts `hierarchy-poster.png`, and writes `manifest.json` (task id, PR
  number, merge sha, cast and cut durations, asciinema, agg and ffmpeg versions).

**Honesty rule.** Only the operator's request and the scenario's answers are typed by the command;
every other line in the clip is the real output of a real command. Nothing is replayed from a
canned transcript, so the clip doubles as an end-to-end smoke test of the hierarchy.

**Exit codes.** 0 on success; 2 for missing flags, an invalid scenario or an unknown stage; 1 for a
failed preflight, a failed command, a run that times out (the cast is kept for inspection and
nothing is rendered), a beat missing from the beats file, a cut outside 30 to 60 seconds, a failed
render step, or a video over 4 MB.

### `auto-update`

The watchdog job starts this; it is not for hand use. It updates the plugin and restarts the
sessions between tasks, as described under
[Restarting after a plugin upgrade](#restarting-after-a-plugin-upgrade).

```bash
cli-hierarchy auto-update run --board-dir /absolute/path/to/.ai-sdlc/dispatch
```

### `watchdog`

The gap watchdog (RFC-0064, AISDLC-1523; operator runbook: [`gap-watchdog-runbook.md`](gap-watchdog-runbook.md)). It checks the hand-offs of the dispatch workflow against a declared table and writes what is pending. It makes only the repairs of the closed catalogue under 'The repair catalogue' below and restarts nothing; its one message is the planner report described under 'The planner report' below. The operating-system job that runs it is described under 'The watchdog job' below.

```bash
cli-hierarchy watchdog run --board-dir /absolute/path/to/.ai-sdlc/dispatch
```

`--board-dir` is required and must be absolute: a missing or relative value exits 2 and the command never resolves a board from the working directory. A run writes `<board>/watchdog-report.json` (the latest report, replaced atomically) and appends one line to `<board>/watchdog.jsonl`; it changes nothing else on the board.

**The hand-off table** is `pipeline-cli/src/hierarchy/handoff-table.ts`, in code. Each row has an id, a marker reader, an owner, a limit, an outcome (`repair`, `report` or `escalation`) and a repair id (unused until the repair tasks of the RFC land). The rows: `brief-to-queue`, `queue-to-claim`, `claim-to-verdict`, `verdict-to-dispatch`, `failed-verdict`, `pr-to-merge`, `pr-held-for-planner`, `merge-to-landed`, `control-line`, `escalation-to-answer`, `decision-at-operator`, `decision-to-research`, `worktree-to-removal`, `component-liveness`, `disk-growth`, `host-warning`, `staged-trial` and `unfiled-task`.

#### Decisions waiting for research (AISDLC-1754)

The `decision-to-research` row reminds the planner of work waiting at its tier. An item is an open decision routed to the planner tier (`design`), or with no tier and a `task:<id>` scope, for which no research request is `running` and no evidence ledger is at `.ai-sdlc/decision-evidence/<DEC>.json` in the checkout the board belongs to. A request that is `requested` or `failed` does not count as started. A class (c) decision (a `dependency-limit:`, `legal`, `money`, `credentials` or `operator` scope, or one at the operator tier) is not in this row: it waits on a person, and `decision-at-operator` counts it once it is at that tier. The item names the decision, its scope and the task it blocks, and its age is counted from the time it reached the tier. The limit is 30 minutes. The row is a `report` row, so it goes to the planner in the planner report and repeats every 60 minutes while open.

#### Host warnings (AISDLC-1739)

The control service checks each resource sample (every 10 seconds) and raises a warning when a condition below holds. It raises them itself because it keeps running when launchd jobs do not.

| Warning       | Condition                                                                                                                                                       | For                     | Closes when              | Next step in the text                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------ | ------------------------------------------------------------------------------- |
| `disk`        | free disk under 10% on the volume of a served project                                                                                                           | 5 min                   | free disk is 10% or more | free space (`sweep-worktrees`, `ai-sdlc doctor`)                                |
| `memory`      | swap in use and available memory under the 4 GiB floor                                                                                                          | 5 min                   | one sample without it    | stop executors or close programs                                                |
| `load`        | one-minute load over twice the core count                                                                                                                       | 15 min                  | one sample without it    | check the busiest processes, lower the executor count                           |
| `launches`    | estimated process launches since the last restart over 1.5 billion                                                                                              | at once                 | the host restarted       | restart when convenient; the limit is suspected, not proven                     |
| `launchd`     | a `com.ai-sdlc.*` launchd job has last exit code 78, or the watchdog job of a served project has not completed for 5 minutes (macOS)                            | 78: at once; else 5 min | neither holds            | new processes may be failing on the whole host: try a command, restart the host |
| `transcripts` | agent transcripts at 80% of their size limit, or expected to pass it ([runbook](control-service-runbook.md#15-transcript-retention-and-disk-use-contract-1200)) | at once                 | neither holds            | keep fewer days or raise the limit; nothing is deleted                          |

Only the watchdog job records its completed runs, so the 5-minute check covers that job; exit code 78 is checked for every loaded job. A pause of more than 2 minutes between samples (a sleeping host) starts a duration again. A reading that fails changes nothing. The thresholds are `HOST_WARNING_THRESHOLDS` in `pipeline-cli/src/hierarchy/host-warnings.ts` and appear as the `warning.*` rows of `resources.limits`.

Each warning says what is wrong, for how long, the value, the limit and the next step. It is raised once and closed when the condition ends. It is kept in `host-warnings.json` in the control service's configuration directory, returned by `resources.warnings`, listed first on the desktop app's "Waiting for you" pane, and is one item of the `host-warning` watchdog row, which is sent to the planner once (no hourly repeat). When the watchdog job itself cannot run, the planner gets no report, and the desktop app and the service log (`host warning raised`) still show it. A warning never stops a session, holds the drain or restarts the host.

**Staged review trial** (AISDLC-1787): the `staged-trial` row is a `report` row, sent to the planner. It opens when `.ai-sdlc/review-config.yaml` selects `reviewerSet: staged` and the 10 most recent ended staged runs (`STAGED_TRIAL_STALL_RUNS` in `handoff-readers.ts`) all lack a finalized verdict. A run has ended when it is `finalized` or `fallback`, or when its record is over 2 hours old. The item counts the runs per reason and closes when a run is finalized. It stays silent when the trial is off. See [why a staged run stopped](reviewer-dispatch-defaults.md#why-a-staged-run-stopped).

**Disk growth** (AISDLC-1646): the dispatch tick writes `disk-report.json` at most hourly and the `disk-growth` row raises one item per crossed limit, with the path and size; `ai-sdlc doctor` measures live (`--only disk-board`, `--only disk-machine`). Limits (`DISK_LIMITS` in `pipeline-cli/src/hierarchy/disk-report.ts`): worktrees 40, 10 GiB without `node_modules`, oldest 14 days; board logs 500 MiB; board backups 2 GiB; pipeline builds 1 GiB; usage ledger 1 GiB; 3 plugin cache versions; no process on an older plugin version; agent transcripts (`~/.claude/projects`) 60 GB unless [set in the app](control-service-runbook.md#15-transcript-retention-and-disk-use-contract-1200). A kept worktree of a delivered or landed task loses `node_modules` and ignored build output on the next sweep; a pipeline resume, `/ai-sdlc rebase`, `resolve-conflicts` and a playbook repair reinstall them (`ai-sdlc-pipeline reuse-worktree <task-id>`). Filing, update and close PRs do not count as delivering a task. A process is old when it has run for 10 minutes or more, was started before the newer version was installed, and runs a version below the one installed for its own project (the project or local install whose path holds its board, else the user install). The row has one item per project, which starts with the project folder; a process of another project whose own board measured its disk in the last day is left to that board. The plugin cache item marks each version installed, in use or removable. Old processes and cache versions are information: they stay on the board and go to the planner with the next notice that needs action (AISDLC-1891). Worktree installs use `package-import-method` `clone` where the filesystem can clone, `hardlink` otherwise.

**What two rows count (AISDLC-1551).** `merge-to-landed` counts a merged task PR whose task file is not under `backlog/completed/` on main. The file name is compared without case (`aisdlc-940 - x.md` completes `AISDLC-940`). A PR whose id is a decision or RFC id (`DEC-`, `RFC-`), and a filing, update or close PR of a task (kind other than `task`, or an `ai-sdlc/file-`, `update-`, `close-` or `docs/` branch), is not counted: it does not land a task. `escalation-to-answer` counts a file in `escalations/` with no `answeredAt` and no `.answered` marker, whose task is not completed on main. A file whose task is completed is not counted, and the row writes the `.answered` marker beside it with the reason. `writeEscalationFile` adds no second file for a task, message and failure record that already has an open file, of any age.

**The report** carries, per row, the limit in force and its source, the pending items with their age, and whether each is past its limit (a gap). A reader that throws marks its row `unreadable` and the run goes on. The report also carries the run's start time and duration, the executor cap with the input that limits it (`limitedBy`, as `status` names it), the machine load, the account usage state, and every held PR with a `holdDate` (null until AISDLC-1529). An item whose marker records no time takes its first-seen time from the previous report.

**Limits** follow one rule. A row with a limit today keeps it and the place it is read from: queue to claim 30 minutes (`stallAfterMinutes`) and PR held for planner 60 minutes (`stuckAfterMinutes`), both from the board's `config.json` when set, else the code default; PR to merge and merge to landed 6 hours (`AGING_WINDOW_MS`); component liveness 90 seconds (three host ticks); worktree to removal 6 hours (`hierarchy.worktrees.noPrGraceMs` in `.ai-sdlc/pr-lifecycle.yaml`, code default). A machine-owned row with no limit today (brief to queue, claim to verdict, verdict to dispatch, control line) gets three missed ticks, 90 seconds. A row that waits on a person (escalation to answer, failed verdict) gets 60 minutes; decision to research gets 30 minutes. A row with no limit today reads an optional override from the `watchdog` block of `.ai-sdlc/pr-lifecycle.yaml`:

```yaml
spec:
  watchdog:
    limitSeconds:
      escalation-to-answer: 7200
```

The block is optional; the committed file does not carry it yet. Overrides are read from the working-tree copy, since the watchdog runs outside any pull request.

`status` prints `watchdog: report <age>s old, <n> open gap(s)` and one line per open gap when a report exists, and `status --check` exits non-zero while the report has an open gap.

#### The planner report (AISDLC-1525)

The planner loop is driven by the report. The watchdog has no model and `cli-hierarchy send` delivers nothing, so it queues a message request for the running planner (`message-requests/<id>.json`); the dispatch hooks module sends it with `$.session.send`.

- **What is sent.** At most one message per run for all the gaps that go to the planner: every gap of a row with outcome `report`, a PR held for the planner past its limit (a hold whose `holdUntil` is in the future is not pending; one with no date or a past date is), and the component liveness items `judgment` (down), `executor-cap` (cap 0 with queued work), `scheduler` (stalled) and `planner-session` (the roster's planner pid is dead while another session holds the name, or decision notices wait unread; AISDLC-1753). The line starts `[watchdog-report <id>]` and gives the count, limit and source per row, names at most 10 gaps (new ones first) and ends with the command that lists all of them, `cli-hierarchy status --board-dir <path>`; with `executor-cap` it also names the limiting input, the load and the usage state. A new gap is reported in the next run; that message covers the new gaps and those whose earlier message is still undelivered. Once a gap was last sent 60 minutes ago, one repeat covers every open gap. A repeat whose gaps the planner has all received before is information (AISDLC-1969): it waits for a notice that needs action, and those deliveries stay `confirmed`. A gap that closes and reopens is sent at once. Pane text and `status` lines are not reports.
- **Dropping.** An undelivered watchdog request whose gaps have all closed, or are covered by a newer report, is removed, and a report the dispatch module still holds in `handoff/notices.json` is not sent. Messages from other senders are never removed.
- **Receipt.** When the planner's hooks module forwards a message carrying `[watchdog-report <id>]` to the model, it writes `handoff/watchdog-receipts/<id>.json`. The watchdog reads it on its next run and marks the delivery of every gap the message covered `confirmed`. The per-gap send record is `<board>/watchdog-notices.json`.
- **Unconfirmed.** A delivery with no receipt after its row's limit is `unconfirmed` in `watchdog-report.json` (`deliveries[]`, with `pending`, `confirmed`, `unconfirmed` and `unsent` for a message that could not be queued, for example with no running planner). `status` prints `watchdog delivery unconfirmed: ...` for each. The state stays until a receipt arrives, even across the 60-minute repeat.
- **Nothing to send.** A report with no pushed gap sends nothing.

#### The repair catalogue (AISDLC-1526)

The watchdog may repair without a person from a closed list of four actions (RFC-0064 OQ-2). Each is idempotent, stops no running work and discards no unrecorded state. The list is `REPAIR_IDS` in `pipeline-cli/src/hierarchy/watchdog-repairs.ts`; a test pins it.

| Repair id            | Row                                               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fallback-tick`      | brief to queue (and the other rows the tick owns) | The scheduler's fallback tick fires on any pending hand-off, not only a non-empty queue (`host-liveness.ts`). A brief enters the queue only inside a tick, so a brief with an empty queue was never picked up.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `requeue-claim`      | claim to verdict                                  | Moves a claim whose executor is gone (dead pid; or a stale heartbeat with no recorded pid and no roster session of the worker's name, or a roster session whose pid is dead) back to the queue with `requeueInflight`, within the reaper's retry limit. Once requeued the claim is no longer inflight, so a second run does nothing. A claim whose branch already has an open or merged PR is not requeued: a success verdict with the PR number is written instead. The PR comes from the landing records or the PR snapshot, else from one cached `gh pr list --head` read; if that read fails, nothing is requeued and the attempt is recorded as `skipped`, which does not count toward the failure limit, so a later run asks again. A PR open before the claim (`resume.prNumber`, `fixesPr`) does not count unless it has merged. A claim whose task has a `done/` completion marker or success verdict is dropped and nothing is queued. A stale heartbeat from a live executor (for example during a long verify run) is only reported, as `no heartbeat, executor alive`. |
| `rebuild-forwarder`  | component liveness (`webhook`)                    | Runs the existing webhook repair (kickstart or reinstall of the forwarder agent) when the row is bad.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `retry-control-line` | control line                                      | Sends a `reenter` control line again, as a new message request, once the reconcile lock is free; the old request is marked `<id>.retried`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

**The hold rule.** `requeue-claim` does not run while the board is held, whoever set the hold: `cli-hierarchy hold`, the canary or the budget pacer (all write `<board>/.hold`). The other three still run under a hold, and the watchdog still detects and reports. The fallback tick needs no check of its own: a held tick skips claims, relaunches, re-queues, stall reaping and session restarts, and keeps ingesting and reporting. A requeue skipped for a hold is recorded as a `skipped` attempt with `holdReason` in `watchdog-report.json` (`repairs`) and `watchdog.jsonl`.

**Record and limit.** Every attempt is appended to `watchdog.jsonl` as `{"repairAttempt": {at, repair, row, item, action, result, detail}}`, and the attempts of a run are listed in the report's `repairs`. A repair that fails is retried on the next run at most three times in a row; then the item carries `repairReport` and the open-gap line says it needs a person. Reporting to the planner goes through the delivery of AISDLC-1525 when that has landed; the report file carries it either way.

#### Liveness restarts (AISDLC-1527)

Besides the four repairs, the watchdog restarts one component whose liveness row is bad, on evidence (RFC-0064 OQ-2). `cli-hierarchy watchdog run` makes these restarts before it evaluates the table, and `pipeline-cli/src/hierarchy/watchdog-restarts.ts` holds the rules.

| Component                 | Evidence                                                                                                                 | Restart                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `host` (dispatch session) | last tick older than three intervals or made by the scheduler; or the registry working directory is not the project root | `restart <dispatch session>`                   |
| `scheduler`               | dead pid; or its recorded build differs from the build on disk, the same at the last two runs                            | scheduler stop and start                       |
| `webhook`                 | PRs changed, no event arrived, and the receiver and the forwarder are alive                                              | receiver stop and start, keeping port and feed |

`judgment` DOWN is not a process: it is reported (`componentRestarts` in `watchdog-report.json`) and never restarted. Executors and the planner are never restarted on evidence.

**Limits.** A restart goes through the `restart` code path for that one component, never `down`, and never passes `force`; inflight claims are kept. A busy session is never restarted: the gap is reported (`watchdog component busy`) and the session left. One restart per component per 30 minutes. A component still bad after two restarts is an escalation, and so is one restarted twice within 24 hours for the same evidence even when the row read good in between (the repeat-restart limit; it is escalated once and not restarted again for that evidence): the open-gap line says it needs a person and it counts in `openGaps`, until the row is good again, which resets the count. These restarts run while the board is held. Every restart, failure, escalation and recovery is appended to `watchdog.jsonl` as `{"componentRestart": {at, component, evidence, result, detail}}`. The daily `scheduled-restart` job stays until a planner or operator decision removes it.

**Adding an entry** needs a decision record. Add the id to `REPAIR_IDS`, its actuator to `watchdog-actuators.ts` and the row's `repairId` in `handoff-table.ts`, and update the pinned list in `watchdog-repairs.test.ts` in the same change. Restarting a session or component is not in the catalogue (AISDLC-1527).

#### The watchdog job (AISDLC-1524)

The watchdog runs as a launchd job of its own, one per repository, every 30 seconds (the host tick interval). The host, the tick and the reconcile scheduler never start it, because each of them is something it watches.

- **Label:** `com.ai-sdlc.watchdog.<board dir name>-<hash of its absolute path>`, so two repositories on one machine never collide. The plist is `~/Library/LaunchAgents/<label>.plist` and runs `cli-hierarchy watchdog run --board-dir <absolute path>` with `StartInterval` 30.
- **Log:** `<board>/watchdog-job.log` (the job's output); each run also appends to `<board>/watchdog.jsonl`.
- **Lifecycle:** `up` installs and loads it (a second `up` changes nothing; a changed board directory or CLI path rewrites the plist and reloads it). A bare `down` unloads and removes it. `down <name>`, `restart <name>` and `restart --all` leave it loaded. No machine-level list of boards is kept.
- **Git environment:** launchd spawns the job, never a git hook. The installer may run from a hook-spawned process, so the plist environment carries `PATH` only: none of `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` or `GIT_PREFIX` reaches it (AISDLC-1129).
- **Run lock:** a run takes `<board>/watchdog.lock`. A run that finds it held by a live process exits at once, evaluates nothing and logs `overlap` to `watchdog.jsonl`; a lock left by a dead process is taken over. A run over 5 seconds, or any overlap, falsifies the assumption that a 30-second run is cheap enough to leave on.
- **Each watches the other:** a job that is never installed is silent. When the plist is installed, `status` and the dispatch tick report `watchdog stale` if `watchdog-report.json` is missing or its last run is older than 90 seconds (three intervals). `doctor` (check `watchdog-job`) warns when a repository with a hierarchy has no installed or no loaded job.
- **Without launchd:** `up` prints the line to schedule and exits 0, for example `<node> <cli-hierarchy.mjs> watchdog run --board-dir /absolute/path/to/.ai-sdlc/dispatch`; run it every 30 seconds from systemd, cron or a loop.

#### The channel above the planner (AISDLC-1528)

When the planner itself has not dealt with a gap, the watchdog process (not a session, so no subscription quota) raises it on a channel of its own: a desktop notification always, plus a chat webhook post when `AI_SDLC_WATCHDOG_WEBHOOK_URL` is set. Both carry the same one-line message; there are no severity levels, no per-person routing, and nothing is posted to GitHub.

- **What it carries.** An escalation-outcome row whose holder is the planner (PR held for planner), whose planner is not running, or that is past the row's limit (the planner has not acted); and a watchdog-to-planner delivery that stayed `unconfirmed`. Not every report: a gap whose row outcome is `report` or `repair` is never sent here.
- **Repeat.** An open item is sent again every 60 minutes until it closes. An escalation file in `escalations/` unanswered past 60 minutes is also raised again to the planner each hour (the `escalation-to-answer` row is pushed), and goes to this channel once past the limit. The send record is `<board>/watchdog-channel.json`.
- **Webhook.** One destination per repository. HTTPS only (anything else is refused), 10 second timeout, redirects are not followed, JSON body `{"text": ..., "content": ...}` built from the gap's fields with no shell. The URL is a secret: it is read from the environment, and is never written to `watchdog.jsonl`, the report, the state file, a log or an error text (the host name at most).
- **How the job receives it.** `cli-hierarchy up` reads `AI_SDLC_WATCHDOG_WEBHOOK_URL` from its own environment and writes it into the `EnvironmentVariables` of the user-local plist (`~/Library/LaunchAgents/<label>.plist`, mode 0600, outside any repository), so no committed file holds it. Set it when running `up`; a later `up` without it rewrites the plist without the webhook, and a non-HTTPS value is dropped with a line that does not echo it.
- **A failed send is not silent.** Each send result is appended to `watchdog.jsonl` (`channel: [{key, desktop, webhook, error?}]`); the desktop notification fires whether or not the post succeeded; `status` prints `watchdog channel: last failed send <time> (<item>): <error>`. A send that reached neither channel is retried on the next run.

### `service` (AISDLC-1561, RFC-0066 phase 3)

The local control service as an operating-system job: one service per machine, installed by an explicit command, serving every registered project.

```bash
cli-hierarchy service install   # write the job and start it
cli-hierarchy service remove    # stop and remove the job; the registry stays
cli-hierarchy service status    # installed or not, answering or not, versions, projects
```

- **`install`** resolves `@ai-sdlc/control-service`. When the package is not installed it exits non-zero, names the package and writes nothing; `pipeline-cli` has no dependency on it. On macOS it writes the launchd agent `com.ai-sdlc.control-service` (`~/Library/LaunchAgents/com.ai-sdlc.control-service.plist`, mode 0600, `RunAtLoad` and `KeepAlive`) and loads it. The job's `WorkingDirectory` is the user's home directory and nothing uses it to find a project; its environment carries `HOME` and `PATH`. On Linux, where a systemd user manager answers, it writes the user unit `~/.config/systemd/user/com.ai-sdlc.control-service.service` (under `$XDG_CONFIG_HOME` when set), enables it and starts it. When a unit was already there and `daemon-reload`, `enable` or `restart` fails, it puts the earlier unit back, tries those three again and says whether the earlier service was started again; a failed first install leaves no unit. On Linux without a user manager, and on other platforms without launchd or Task Scheduler, it prints the command to run under your own supervisor and writes no job. A second `install` of a loaded or running, unchanged job does nothing. The [runbook](control-service-runbook.md#2-install-remove-status) has the unit's settings.
- **From a release archive** (AISDLC-1848, `ai-sdlc-service install`; see the [runbook](control-service-runbook.md#2-install-remove-status)) `install` first copies the archive to `$XDG_DATA_HOME/ai-sdlc/service/<version>` (else `~/.local/share/...`) and the job runs that copy with the archive's own Node, which also comes last on the job's `PATH`.
- **On Windows** (AISDLC-1849) `service install` registers a Task Scheduler task of the current user instead of a launchd job; see the [runbook](control-service-runbook.md#2-install-remove-status).
- **`remove`** unloads the job and deletes its plist (macOS), task (Windows) or unit (Linux). It calls `systemctl` only on Linux. It leaves the registry.
- **`status`** prints `job: installed|not installed`, `service: answering|not answering`, the service and contract versions (when it answers) and the registered projects, marking a root that no longer exists `(unavailable)`. Exit `0`.
- **`up`** registers the project with the service when the job is installed, and never installs the job; without the job it writes no registry entry. **`down`** leaves the job and the registration alone.

#### The project registry

`projects.json` in the user's configuration directory (`$XDG_CONFIG_HOME/ai-sdlc`, else `~/.config/ai-sdlc`; mode 0600): `{"schemaVersion":"v1","projects":[{"root":"/abs/path"}]}`. Registering is explicit (`up` with the job installed); the service never scans the disk. The service reads the file at every request, so a project registered while it runs is served from its next call. Every call and every event names its project (the directory name of its root, with a hash suffix when two roots share a name); a project's events carry that project's own sequence. A registered root that no longer exists is listed by `projects.list` as unavailable, a call naming it answers `project-unavailable`, and the service and the other projects carry on. The service runs no tick, sweep or reconcile.

While it runs the service also writes `control-service.json` (pid, port, versions) beside its token and removes it on a clean stop.

#### The liveness item

When the job is installed, `readComponentLiveness` (the `component-liveness` row of the hand-off table) adds a `control-service` item whenever the service is not answering: no `control-service.json`, or its pid is dead. With no job installed there is no item. The watchdog reads files and a pid only; it never connects to the service, so it does not depend on it (RFC-0064).

#### The executor hook rule (AISDLC-1565, RFC-0066 phase 5)

The service's write calls (see "Write calls" below) are guarded by one credential, the token in `control-service.token`, so what keeps an executor out is the hook rule `control-service-access` in `DEFAULT_ROLE_BLOCKED_TOOLS.executor` (`ai-sdlc-plugin/hooks/lib/role-tool-policy.js`, enforced by `enforce-role-tools.js`). It ships before any write call exists in the contract.

- **Refused for an executor session** (tools `Bash`, `Read`, `Grep`, `Glob`): a call whose command, path or pattern names the token file (`control-service.token`, or a glob that could complete the name), names the state file `control-service.json` (it holds the live port), names the service's default port `47821` after a loopback host or a `/dev/tcp` path, opens a `ws://` or `wss://` loopback address, or names the `ai-sdlc-control` subprotocol. The check reads the command lower-cased with quotes and `$` removed, like the other Bash rules.
- **Not refused**: the planner and dispatch roles (the rule is an executor default), and any executor command that does not name those things. The body of a heredoc that only stores text (`cat > file <<EOF`, `git commit -F - <<EOF`) is not scanned, so a test or a document that mentions the service is not refused; the body of a heredoc an interpreter runs (`python3 - <<EOF`) is.
- **What the rule does not cover.** It is a static matcher over the text of a call, like the other Bash rules: a command assembled at run time (`eval`, base64, string concatenation in a script the executor wrote), a program that finds the port without naming it, or a session whose role cannot be resolved is not caught. An executor can also start its own service on another port with its own token; that service serves only the project it is given and is not the operator's. The rule is a guard against a session's own mistakes and casual workarounds, not a sandbox.
- **Second line, in the service.** The token is the service's only credential, so a caller that holds it is the local operator. For every write the service records who made it: the same records the CLI writes (the decision event with its `--by`, the hold flag with its `by` and the hold log, the roster and board files `up`, `down` and `restart` touch), made through the same functions. The service adds no write path the CLI lacks.

#### Write calls (AISDLC-1565, RFC-0066 phase 5)

The contract (1.6.0) marks thirteen calls `write: true`: the nine of AISDLC-1565 and 1568 and the four terminal calls of AISDLC-1566 (see "The in-app terminal" below). The set is closed (DEC-0482) and a test compares it with a fixed list. Each call runs the function the CLI runs and adds no path the CLI lacks.

- `decisions.answer` runs `answerDecision`, the function behind the CLI answer subcommand. It is refused with the CLI's reasons: no rationale, no passing evidence ledger, a record the catalog refuses, an undeclared option.
- `hierarchy.up`, `hierarchy.down`, `hierarchy.restart`, `hierarchy.hold` and `hierarchy.resume` run `up`, `down`, `restart`, `hold` and `resume` of the `./hierarchy` seam. `cli-hierarchy` calls the same functions. A hold reason is required and at most 1000 characters. `restart` takes a session or `all`.
- `worktrees.openInEditor` and `hierarchy.openTerminal` change no state. Each takes an entry of the worktree list or the roster, never a path or a command from the client, and starts a fixed program with a fixed argument list and no shell. The only client-chosen text in the arguments is that entry's own path or name. On macOS the terminal script is fixed text; the name, and the tmux socket when the roster runs on a private one, are its arguments. The attach is `tmux attach-session -t '=<name>'` with the `=` inside the one quoted word, because zsh expands an unquoted word that starts with `=` as a command lookup (`zsh: <name> not found`). When the service was started inside a tmux client (`TMUX`) or with `TMUX_TMPDIR`, the command names that server's socket (`tmux -S <socket> ...`), because a new Terminal window does not inherit the service's environment. Windows has no launch.
- **Who made a write.** `meta` reports the `operator` the service records (`$AI_SDLC_OPERATOR`, else `operator:<account name>`). `decisions.answer` carries that identity as `by` and is refused when it differs. `hold` and `resume` record it in the hold flag and `hold-events.jsonl`. `up`, `down` and `restart` write the roster and board files the CLI writes. The service does not check the caller's process tree the way the CLI's claim check does. Its authority is the token, which is why the hook rule above matters.
- **The app** is the only client. Options are buttons, the recommended one first. Each option is answered in one click, and no reason is required (AISDLC-1733). The field `Add a note (optional)` is filled in before answering, and its text is sent as the rationale. With an empty note, Accept sends `Accepted the recommendation: <reason of the record>` when the record has a reason, and every other answer sends `No reason given.`; the record names the operator either way. The command line still refuses an answer without a rationale. A ledger that did not pass disables every option. The "something else" card sends the operator's words with `decisions.requestProposal`; `decisions.acceptProposal` or `decisions.discardProposal` confirms or rejects what the planner proposed (AISDLC-1663). `down` and `restart` ask first and say how many sessions and tasks are in flight. The app shows no CLI command to copy.
- **Not built.** Sending a PR back for another round, editing settings, creating or editing a task, closing or merging anything, and an undo after Accept. The contract has no call for them.

#### The in-app terminal (AISDLC-1566, RFC-0066 phase 6, DEC-0494)

- **Calls.** `terminal.open` (a roster session name, a size), `terminal.input`, `terminal.resize` and `terminal.close`, all `write: true`. Output arrives as `terminal` frames on the connection that opened the terminal and on no other; it is never an event and never written to the service's log. Closing the connection ends its terminals; the tmux sessions keep running.
- **What starts.** The service runs `tmux attach-session -t =<tmuxSession>` in a pseudo-terminal through `node-pty`, with exactly that argument list and never a shell. The session is an entry of the project's roster; any other name is refused and starts nothing. `node-pty` is an optional dependency of `control-service/` only (never of `pipeline-cli`); when it cannot be loaded, `terminal.open` answers `unavailable` with the reason and every other call works.
- **RFC-0058 and typing.** A person typing in the attached terminal acts as a person in a tmux client: that is outside the RFC-0058 rule on control paths, which governs what the service and the pipeline send to a session. The service originates no keys: the only bytes it writes to the pseudo-terminal are those the opening connection sent with `terminal.input`. Terminal input joins the closed write set, so the `control-service-access` hook rule (above) covers it: an executor cannot open the connection that carries it.
- **Size rule.** While a terminal of the app is attached to a session, the session's window takes the size of the most recently resized app terminal: on `terminal.open` and `terminal.resize` the service runs `tmux resize-window` (rows less the status line), which works with the agent's own client still attached. After the last terminal on the session ends (Close, Open in Terminal, a closed view, a dropped connection) the service detaches its client, restores the size the window had before, and unsets the window option `window-size`, so tmux sizes the window from the remaining clients again. With several app terminals on one session the last one resized wins; the others show tmux's dotted fill. These are tmux commands, not keys. If the service is killed while attached, clear it by hand with `tmux set-option -w -u -t =<session>: window-size`.
- **Close and Open in Terminal.** The app's Close button (also Escape on the pane header, or Attach on the shown session) closes the in-app attachment and removes the pane. Open in Terminal opens the session in the Terminal app (`hierarchy.openTerminal`) and, when that succeeded, closes the in-app attachment. The session keeps running either way.

### `check-repo`

Exit 0 only when the working directory is in the repository that owns this roster's board.

```bash
cli-hierarchy check-repo
```

Prints `{"ok":true,"project":"<project>"}` on success; otherwise the reason on stderr and
exit 1 (including a roster that mixes projects). Read-only.

## Operating cycle

The cycle is **brief, tick, clear**:

1. **brief.** The planner writes a brief with `cli-hierarchy brief --tasks ... --notify`
   (or `--rfc`). The brief lists waves and sequence groups; `--notify` tells the dispatch
   session it is ready.
2. **tick.** The dispatch session runs `cli-hierarchy tick` on a schedule. Each tick ingests
   briefs into `queue/`, handles new verdicts, and returns the reports and escalations to
   send. Executors claim from `queue/` on their own.
3. **clear.** When an executor's task reaches a verdict, the dispatch tick asks its hooks module to
   rotate (AISDLC-1465); `clear <executor>` is the manual form of the same step.

Self-clear rule: **one task per executor context**, and **the dispatch session does not clear
itself between ticks** (the dispatch host runs the tick on a timer, see [the dispatch role](#the-hierarchy-hooks-module-dispatch-role)).
It rotates through its hooks module at 120k tokens. Every role, the
planner included, also clears itself automatically when its context passes its [threshold](#context-thresholds-aisdlc-815-aisdlc-1036);
handoff files are regenerated by the CLI, so a session can be cleared at any moment.

How `clear` interacts with an executor's loop: the executor's loop ends after it reports a
verdict (step "Stop" in [The executor loop](#the-executor-loop)); the rotation
then empties the context and runs the resume command, starting a fresh pass. An executor
that still holds an inflight task is never cleared, so work in progress is never destroyed.

## PR reconciler

The PR lifecycle is one state machine owned by code, not by the dispatch model (RFC-0054,
AISDLC-829). Five steps: the requirement "the model must look at PRs" is questioned, because
the facts are REST JSON and the decision is a table; Step 2b of `operator-dispatch.md`, the
`.pr-facts.json` file and the model-paced cadence are deleted; one reconciler, one record per
PR and one table remain; reaction time drops from the tick interval to the reconciler's run
time after an event; the reconciler runs itself, automated last. The tick runs one line,
`cli-dispatch reconcile --board-dir "$BOARD_DIR"`.

`cli-dispatch reconcile [--pr <n>] [--facts <facts.json>] [--watch]` lists open PRs (`gh pr
list` and `gh pr view` for checks), classifies each with `pipeline-cli/src/hierarchy/pr-state.ts`
(`classifyPr`, unchanged), writes `landing/<pr>.json` under the board and runs the one action
the table names. `--facts` reads a JSON array of PR facts instead of GitHub. It is idempotent:
facts that match the stored state, action, head SHA and owner change no file and run no
action. A PR that merged is detected through its record and marked `landed`. When the merged
PR's task is inflight with an `iterate-needed` verdict, the reconciler completes it as `success`
(inflight worker, PR number, `landed` stamp), which frees the executor's slot; the pass names
the task in `acted` (`auto-complete`). The landing step does the same for a PR it squashes now
(`autoCompleted` in the tick's `landed` report). A task already in `done/` only gets the stamp
(AISDLC-1030).

**Kinds.** A PR on a docs branch (`ai-sdlc/file-*`, `docs/*`) or with
no task id is a docs PR; the PR on branch `ai-sdlc/decisions-sync` is its own `decisions-sync` kind
(AISDLC-935): it follows the docs action set, but `arm` runs
`cli-merge-if-eligible <pr> --source-kind decisions-sync --arm`, and a head change re-arms it on the next tick; one with a task id (branch or title) is a task PR; the release-please
PR (`chore: release`, `release-please--*`) is reported and never acted on.

**One PR snapshot per wake (AISDLC-959).** The four PR consumers of a wake (human-attention,
mark-ready, land-eligible, reconcile) share one open-PR list call that asks for the union of
their fields, including `statusCheckRollup`; the per-PR check-rollup reads are answered from the
same snapshot (`pipeline-cli/src/hierarchy/pr-snapshot.ts`). The snapshot is stored as
`<board>/pr-snapshot.json`. When the webhook receiver is up (its `events/` directory exists), a
later wake reuses the stored snapshot, with no GitHub call, as long as no event record is newer
than it; a recorded event, or a snapshot older than the 15 minute refresh interval, makes the
next wake list once. A lost delivery therefore costs latency, not correctness. Without a
receiver every wake lists once. A command that changes a PR (marking it ready, arming it)
drops the stored snapshot.

**Fingerprint.** Each PR has a fingerprint: head sha, newest event id for the PR, and a digest of
its check rollup. land-eligible records a refused PR's fingerprint in
`<board>/pr-fingerprints.json` and does not re-read that PR until the fingerprint changes or 15
minutes pass. A landing record whose PR was closed without landing is marked `closedUnlanded`
after one confirmation and is not checked again.

**Trust filter.** Facts gathering skips cross-repository (fork) PRs and PRs whose author is not
in the allow-list (`AI_SDLC_RECONCILE_AUTHORS`, comma separated, else the authenticated `gh`
user; unknown means no facts). A task PR is acted on only when the task's own board record
names its number (a verdict `prNumber` or `prUrl`, a resume signal, or the inflight manifest
branch); a PR that only names a task id in its branch or title is ignored.

**Record** (`landing/<pr>.json`): `pr`, `kind`, `taskId`, `owner`, `state`, `action`,
`headSha`, `failingLine`, `delivered`, `landed`, and `history` (one `{ts, state, action,
headSha}` per change). `owner` is `executor:<name>` until `delivered` (the PR flipped ready),
then `machine`; docs PRs are `machine` from creation, so no PR is ever unowned. `cli-dispatch
peek` and the brief-progress loop read `done/` only.

**Definition of done (AISDLC-816).** `delivered` means the PR is non-draft and armed; that is the
executor's hand-back and frees its slot, and a PR that is not ready and armed at hand-back is
`iterate-needed`, naming the unmet condition. `landed` means merged, and only the state machine
writes `done/` for it, from `landing/<pr>.json`. `cli-dispatch claim` refuses a fresh task for an
executor whose own record (`owner: executor:<name>`) has no `delivered` timestamp, naming the PR,
unless the fresh manifest carries `fixesPr` (or is a resume); a delivered-but-unlanded PR does not
block. `cli-hierarchy status` shows the PR each executor is landing in the `LANDING` column.

**Fix-on-PR flow (AISDLC-1054).** A red PR that needs code is fixed by one task that lands on the
same PR. File it with `cli-file task <path> --pr --fixes-pr <n>`: the brief entry carries `fixesPr`
and `prHeadRef` (the PR's head branch, read with `gh pr view`), and `cli-dispatch enqueue
--from-brief` copies both into the manifest, with `branch` set to `prHeadRef`, so no manifest is
rewritten by hand. For a manifest with `fixesPr`, Step 2 uses `prHeadRef` (else `gh pr view <n>
--json headRefName`) as the branch, Step 3 checks that branch out, and Step 11 lease-pushes to it
(DEC-0264), appends `Fixed by <task id>` to the existing PR body and creates no PR; the task file
moves to `backlog/completed/` in that push and the verdict's PR is the fixed PR. A manifest without
`fixesPr` behaves as before. A fork PR head is not supported. One resolver
(`findTaskFile` in `dor/dispatch-readiness.ts`) finds the task file for enqueue: it scans `backlog/tasks/`
then `backlog/completed/` and accepts `<id> - <title>.md` and `<id>-<slug>.md`, any case. A task that
resolves to `backlog/completed/` enqueues only with `fixesPr` (so a bot PR on a finished task is
repairable); without it the enqueue fails with `task <id> is completed; fix-on-PR entries need fixesPr`.

**One task file (AISDLC-1821).** A target branch older than the commit that added the task file to
main lands with the file in both `backlog/tasks` and `backlog/completed`. The reconcile pass finds
this once PR `fixesPr` has landed, and files a pull request from `ai-sdlc/close-<id>-leftover` that
removes the `backlog/tasks` copy. Nothing is removed unless the completed copy names the same id.

In the `next-step` engine (`/ai-sdlc execute`, AISDLC-1717) a `fixesPr` task starts from the current
head of the target branch, always asks `gh pr view` about it, and pushes to it. It never runs
`gh pr create` or `gh pr ready`, so a draft target stays a draft. It never rebases that branch and
never lease-pushes it: if the target gained commits during the run, the push is refused and the run
stops with cause `fix-target-moved`, overwriting nothing. A retained worktree that is only behind the
target is fast-forwarded. A fork head, a protected head (built in or
`spec.governance.protectedBranches`), an unreadable PR, a diverged local branch, or (on a fresh task)
a local branch holding commits that origin lacks stops the run with that reason; there is no
fallback to a new branch. A
retained worktree of an earlier task on the branch is detached (not removed) when it is clean and has
no `.active-task`; otherwise the run stops. An open task PR whose base is not the target branch is
routed to the planner with the reason.

**Chain rule.** A queued task with `after: [X]` normally waits until `X` has landed. When the queued
task and `X` carry the same `fixesPr`, a success verdict for `X` is enough: the two share one open
PR, which may be waiting for the second task. `cli-deps preflight` applies the same rule to the
claimed task. An `X` with another `fixesPr`, or none, holds the task as before.

**Backfill for older verdicts (AISDLC-1761).** A success verdict written by an older version has no
`fixesPr`, so its followers would wait for the target PR to merge. Each reconcile pass adds the
field to an unlanded verdict in `done/` when the manifest kept beside it has `fixesPr` and either:

- the verdict's `prNumber` equals that `fixesPr`; or
- `gh pr view <prNumber>` reports the PR merged into the manifest's `prHeadRef` (a stacked PR).

A stacked PR that is open, closed without a merge or merged into another branch leaves the verdict
as it is, because the target branch lacks the work. So do a missing `prNumber`, a missing or
unreadable manifest and a failed GitHub read. The backfill writes only `fixesPr`: it sets no
`landed` value and completes no task.

**Scheduler** (`pipeline-cli/src/hierarchy/scheduler.ts`, `reconcile --watch`): a reconcile
runs at start (session start or machine wake), within a 2 s debounce after the webhook
receiver touches `<board>/.reconcile-wake`, and on a timer of 60 s (`BUSY_INTERVAL_MS`, `scheduler.ts:10`) while any task or docs PR
is open, else 15 min (`IDLE_INTERVAL_MS`, `scheduler.ts:11`). It runs as code, not a model turn, and does not pace PR handling. The tick's progress line lists open PRs as
`#<n> <kind> <state>`.

**Task action set** (acted on from `ready` on; before delivery the executor owns the PR, so
the action is `none`, except stale claims and takeover after executor death post-sign):

| Classifier state           | Action                      | What runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `merged`                   | `mark-landed`               | record `landed`; done verdict, parent sync and dependants stay with the tick playbook                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `manifest-branch-mismatch` | `rewrite-manifest`          | left to a session (`write-manifest` with the PR head ref) Never for a filing head (`ai-sdlc/file-*`, `ai-sdlc/update-*`, `docs/*`): `classifyPr` skips it and `write-manifest` refuses (AISDLC-1248).                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `behind-or-dirty`          | `land-prep`                 | `land-prep` (AISDLC-881) is not built yet and is served by `reenter` (`reconcile.ts` `TASK_ACTIONS`): `reenter` rebases a BEHIND PR; a DIRTY one goes to an executor) ([hand-review-path.md](hand-review-path.md))                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `needs-re-review`          | `review-resume`             | `reenter` (resume: carried forward by clean replay, else review; RFC-0061)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `rate-limited`             | `wait-and-rerun`            | recorded as `wait-and-rerun`, executed as `rerun-rate-limited`: every failing job (the `pr-ready` rollup aside) ran under 30 s and its annotation or log says `API rate limit exceeded for installation` (AISDLC-949), or, with no summary at all, the only failed gate jobs are `Detect Changes` (optionally plus `ai-sdlc/issue-link`) and every other gate job was skipped (AISDLC-953; no test ran); `gh run list --commit <sha> --workflow ai-sdlc-gate.yml` for the run id, then `gh run rerun <id> --failed` (no gate run for the head: no-op with a note) once per head SHA, at or after the next full hour; never `reenter` |
| `stale-verdict-check`      | `rerun-stale-verdict-check` | `pr-ready` red, the `Review verdict (code PRs)` job red with no other failed check but the rollup and its status, and the record in `refs/ai-sdlc/verdicts/<sha>` valid now, whatever its commit date (AISDLC-1232, AISDLC-1832): `gh run rerun <gate run id> --failed` once per head SHA, recorded as `rerun` in `landing/<pr>/reentered.json`; a second stale classification on the head routes to the planner with reason `stale-verdict-check@2`                                                                                                                                                                                 |
| `real-failure`             | `reenter`                   | `cli-dispatch reenter <pr>` (manifest with the failing line and head SHA); when the failing line names low patch coverage or a failing suite, the reconciler adds `--developer-round --note <failing line>` so an unchanged patch id still runs the developer (AISDLC-1093)                                                                                                                                                                                                                                                                                                                                                          |
| `cancelled-or-infra`       | `retrigger-once`            | `gh run list --commit <sha> --workflow ai-sdlc-gate.yml` for the run id, then `gh run rerun <id> --failed` (no gate run for the head: no-op with a note); once per head SHA                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `ready-to-flip`            | `flip-ready-takeover`       | `gh pr ready <n>`, only after executor death post-sign                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `armed-clean`, `pending`   | `none`                      | nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `no-match`                 | `route-to-planner`          | the only state routed to the planner                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

**Reclaimed draft (AISDLC-1139).** A draft task PR with no live manifest used to be `unowned` and go to the planner. When `failed/<id>.verdict.json` records a signed attestation (`signedAt`, which only follows an all-approved review round), the PR is owned by the machine instead: the first pass decides `rewrite-manifest` (`write-manifest --from-pr`), the next decides `push-only-reenter` (`cli-dispatch reenter <pr> --push-only`, resume mode `push-only`, AISDLC-821). A failed verdict without `signedAt`, or no verdict, keeps the `unowned` route to the planner. The same-head loop guard applies: a push-only reenter that returns to the same head routes to the planner with the note `push-only-reenter@<sha> x2`.

Design note (AISDLC-953): `cli-hierarchy` has no dequeue for a wrong `reenter` manifest, so a misclassified red costs a full review round. Any such command needs a governance review before it is built; none exists today.

**PR follow-up loop guard (AISDLC-883).** The reconciler (`pipeline-cli/src/hierarchy/reconcile.ts`) is the only PR poller, and a stalled claim has one owner, the stall check (`stall.ts`). Unlike failures must not add up, so a PR follow-up is bounded by what the action did, not by a retry count. Before any machine action on a PR, the reconciler reads `landing/<pr>.json` history; if the same `(action, headSha)` was already taken and the PR returned to it on the same head, the action is not run again and the record becomes `route-to-planner` with a note such as `rebase@<sha> x2`. A push that moves the head resets the guard. The limit is `loopGuard.maxSameHeadActions` in `.ai-sdlc/pr-lifecycle.yaml`. A task with no PR keeps the retry cap in `requeue.ts`.

**Automatic CI round (AISDLC-1231).** A delivered task PR whose `ai-sdlc/pr-ready` check fails is not sent to the planner: the reconciler orders a developer round itself, running `cli-dispatch reenter <pr> --developer-round --note-file <path>`, where the note names the failed step, the tail of the failing log (capped at 60 lines and 2500 bytes, ANSI stripped) and the head sha; a log that cannot be fetched is read up to three times, then stated in the note with the failed job named from the pull request's check runs, and the round still runs. Rounds are bounded by `loopGuard.maxCiRounds` in `.ai-sdlc/pr-lifecycle.yaml` (default 3) and counted from the landing history until the PR is green. The planner is reached only when a fourth round would start, or a round starts on the head the previous round started from (the executor pushed nothing); the record becomes `route-to-planner` with the note `ci-rounds@<n>`. Docs PRs and non-check failures (DIRTY, BEHIND, review) keep their actions, and `cli-hierarchy status` shows `ci-round n/3` on a PR in a CI round. When a planner ruling comment (first line `Planner ruling` or `PLANNER REPAIR ORDER`) newer than the last round is on the PR, that comment is the round's note, followed by the failing step, with the log tail filling the remaining room (AISDLC-1238). A red head whose diff from the previous round's head touches only `backlog/**` and `.ai-sdlc/reviews/**` is a no-content round: it goes to the planner as `no content change since <short sha>` and does not count toward `maxCiRounds`.

**Stale-base Backlog Drift (AISDLC-1140).** When the only failed job (the `pr-ready` rollup aside) is `Backlog Drift` and every `<TASK-ID> ✗` error line names a task whose file is not among the PR's changed files, the classifier returns `behind-or-dirty` instead of `real-failure`: the gate checks out the PR head, so a base that predates a drift-affecting landing on main is fixed by a rebase (`rebase-in-place` for docs, `land-prep` for tasks). An error naming a task the PR adds or edits stays `real-failure`.

**The automatic conflict round (AISDLC-1595, AISDLC-1998).** A task PR that GitHub reports as `DIRTY` gets one executor round from the reconciler (`cli-dispatch reenter <pr> --executor-round`), with no planner step. While a run still holds the task's claim, nothing is started and the loop guard records nothing: `execute` never resolves a rebase conflict, so the round starts on the first tick after that run ends. A run that stops at Step 10.5 on a conflict reports `cause: rebase-conflict`, which the executor writes on the failure record. With an open PR the playbook does not escalate that record, and the draft is not reported as `unowned` while GitHub shows the conflict. The limit is one automatic round per head: a second `rebase-conflict` stop on the same head is routed to the planner once. A new head resets the limit. A failure with another cause, a conflict stop with no open PR, and a draft PR with no verdict keep their routes (playbook escalation, `unowned`).

**A conflicted PR routed to the planner (AISDLC-1454).** When `land-prep` fails twice on a `behind-or-dirty` task PR and no live executor holds the task's claim, the reconciler queues ONE executor re-entry (`cli-dispatch reenter <pr> --executor-round`, a resume manifest that sorts at resume priority) besides routing the PR to the planner. The landing record carries `reentry: { headSha, status }` and the routed line says how the PR will be pushed: `re-entry queued for an executor`, or, when the manifest could not be written, `re-entry could not be queued (<reason>); planner decision needed, then re-entry`. A queued manifest that already exists is named, not duplicated; a live claim is left with its executor. What the planner does with the routed PR depends on `allowForcePush` in `.ai-sdlc/agent-role.yaml`:

| `allowForcePush`                     | Planner action on a routed conflicted PR                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `leaseOnOwnBranch` (adopter default) | Never push the task branch: the hook refuses a planner lease push (`not-task-worktree`, hierarchy-env expects `executor`). A mechanical conflict needs nothing: the queued executor rebases in its own worktree and pushes. For a semantic conflict, decide it and hand the resolution over with `cli-dispatch reentry-note <task> --note <text>` (or `--note-file`); the note rides on the queued manifest, orders a developer round, and the executor applies it before it pushes. If the re-entry could not be queued, fix the cause, then run `cli-dispatch reenter <pr> --executor-round`. |
| `lease` (this repository)            | Same as `leaseOnOwnBranch`: hand the resolution to the queued re-entry. The planner may lease-push a branch here, but the executor's push keeps one writer per task branch.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `never`                              | No session lease-pushes. The re-entry still rebases in the executor worktree; when the rebased branch cannot be pushed, the executor reports the hook message and the PR needs an operator push. Escalate with `cli-decisions escalate`.                                                                                                                                                                                                                                                                                                                                                        |

The planner's role here is to decide a semantic conflict, not to push. `reentry-note` is refused once an executor has claimed the round (the note could no longer reach it), and it accepts prose only.

**The conflict-round flag (AISDLC-1788).** A note attached with `reentry-note`, or sent with `cli-dispatch reenter --note` / `--note-file`, to a task whose pull request GitHub reports as conflicting (`DIRTY` or `CONFLICTING`) also sets `resume.resolveConflict` on the manifest. Note text never sets it, and neither does a round without a note, a note the reconciler composes, a push-only round or a `fixesPr` task. In a flagged round:

- the developer rebases onto `origin/main` and resolves the conflicts, semantic ones included, as the note decides; a conflict the note does not decide ends in `git rebase --abort`;
- the developer still pushes nothing and opens no pull request (the push guard of AISDLC-1227 applies);
- Step 3 records the remote branch head, and Step 11 pushes the rebased branch with a lease pinned to it, so a head that moved since is refused. Step 3 refuses up front when that head holds work the worktree never had;
- a resolution that changes content has no verdict record to carry forward, so the reviewers run again before the push;
- the flag is cleared once the developer round has run.

If `reentry-note` cannot read the pull request, it attaches the note, says on stderr that the round is not ordered to rebase, and can be run again. Under `allowForcePush: never` the rebased branch cannot be pushed, as in the table above.

**Docs action set** (machine-owned from birth):

| Situation                            | Action             | What runs                                                                                                                                                |
| ------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `behind-or-dirty`                    | `rebase-in-place`  | `cli-file rebase <id> --pr` (same branch, same PR number; lease push, then re-armed)                                                                     |
| failing DoR check                    | `rerun-dor`        | `gh run list --commit <sha> --workflow ai-sdlc-gate.yml` for the run id, then `gh run rerun <id> --failed` (no gate run for the head: no-op with a note) |
| `rate-limited`                       | `wait-and-rerun`   | same as the task set: one rerun per head SHA after the recorded reset time                                                                               |
| green, CLEAN, not armed              | `arm`              | `cli-merge-if-eligible <pr> --source-kind docs` with the arm flag                                                                                        |
| other real check failure, `no-match` | `route-to-planner` | planner                                                                                                                                                  |
| `cancelled-or-infra`                 | `retrigger-once`   | rerun once per head SHA                                                                                                                                  |
| `merged`                             | `mark-landed`      | record `landed`                                                                                                                                          |
| remaining states                     | `none`             | nothing                                                                                                                                                  |

**Docs lane (AISDLC-878).** Filing PRs made by `cli-file` (head branch `ai-sdlc/file-*`) travel a
lane of their own:

- `cli-file` never opens a draft: its `gh pr create` argv carries no `--draft`, so the PR is
  armable the moment it exists.
- `cli-file rebase <id> --pr` rebuilds the branch from current `origin/main` and lease-pushes the
  SAME branch (DEC-0088: `--force-with-lease` pinned to the SHA it read). The PR number is kept,
  no replacement PR is opened and nothing is closed; the PR is then re-armed.
  It is the one repair command for a conflicting filing PR (`ai-sdlc/file-<id>`) and for a
  conflicting `--update` PR (`ai-sdlc/update-<id>[-n]`): with no filing branch it picks the task's
  open update branch, highest suffix first (AISDLC-1601). Add `--source <file>` to replace the task
  file. The rebuild uses a detached worktree, so no local branch is created or deleted, and a new
  `--update` picks a branch name that is free both locally and on origin.
- `cli-merge-if-eligible <pr> --source-kind docs` with the arm flag arms such a PR. It keeps the
  fork, base, author and head-commit checks, requires the head branch to start with
  `ai-sdlc/file-`, and refuses any PR whose diff touches a path outside the docs-only list,
  naming each offending path.
- The docs-only list has one definition, `pipeline-cli/attestation-core/docs-only-paths.mjs`
  (`DOCS_ONLY_PATTERN`). It covers the RFC, docs and backlog directories, attestation envelopes,
  `.ai-sdlc/_decisions/`, `.ai-sdlc/dispatch/briefs/`,
  `.github/dependabot.yml`, `.github/*.md` and root-level `*.md`.
  `scripts/is-docs-only-changeset.mjs` and the reviewer-scope code re-export it.

Rows are checked in this precedence: landed, manifest mismatch, stale claim, BEHIND/DIRTY,
attestation, pr-ready, cancelled/infra, then the green and pending rows.
`cli-dispatch classify-prs` gathers the facts itself (AISDLC-913) and writes one
`DispatchPrClassified` event per PR; `--input <facts.json>` still classifies a fixture.
`cli-dispatch pr-facts [--out <path>]` writes the gathered facts, with `mergeStateStatus` in
the GraphQL vocabulary (REST `mergeable_state` is mapped when the list omits it) and, for a
failed `ai-sdlc/pr-ready`, the first failing line of the job log as `failingLine`. Nobody
assembles REST payloads by hand.

## Planner rulings (`cli-dispatch rule`)

A ruling the planner sends by message would die with the dispatch session's next clear, so the
session records it: `cli-dispatch rule <task-id> --text "<ruling>" [--until <task-id>] [--by <name>]`
writes a `ruling` object (`text`, `until`, `by`, `at`) onto the task's manifest in `queue/`,
`failed/` or `done/` and refuses on `inflight/`; `cli-dispatch rule <task-id> --clear` removes it.
The reconciler then classifies a red or no-match PR of that task as `held` with the ruling text,
not `route-to-planner` or `reenter`. When `until` is set and that task's PR has merged, the next
pass clears the ruling and reports `ready-to-requeue`. `handoff write --role operator-dispatch`
lists every ruling under "Rulings in force". Dispatch drains its inbox (and applies each ruling)
before the tick, and its digest never repeats an item that carries a ruling.

**A rule gates the claim (AISDLC-1025).** A manifest whose ruling names an `--until` task without a
success verdict in `done/` is skipped by `claim` (and listed as ineligible, with the reason), so no
executor spends a run on it; the hold lifts by itself once that task is done.

**Start token (AISDLC-1028), removed (AISDLC-1034).** `clear` no longer writes `<boardDir>/starts/<executor>.json` and `executor-start` no longer verifies one.

## Worktree sweep (AISDLC-1108)

The dispatch tick removes every `.worktrees/<task>` directory that one function,
`worktreeDisposition` (`pipeline-cli/src/steps/00-worktree-disposition.ts`), classes as
removable. The board supplies the inflight tasks, `gh pr list --head <branch> --state all`
supplies the PR state per branch (never a recent-200 list, which lost every older PR), and
directory ages supply the grace and stale rules.

| Disposition     | When                                                                                                                                             | Action  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `keep-inflight` | Task id inflight on the board, or a `.active-task` sentinel under 24 h old; also a branch with no PR whose directory is inside the grace window  | kept    |
| `keep-open-pr`  | The branch has an OPEN PR whose head moved within the stale window                                                                               | kept    |
| `remove-merged` | PR MERGED                                                                                                                                        | removed |
| `remove-closed` | PR CLOSED, not merged                                                                                                                            | removed |
| `remove-no-pr`  | No PR and the directory mtime is older than the grace window                                                                                     | removed |
| `remove-stale`  | OPEN PR whose branch head commit is older than the stale window                                                                                  | removed |
| `keep-unsaved`  | Any removal above except `remove-merged`, when the tree has uncommitted or untracked files or the branch has commits not on origin (AISDLC-1519) | kept    |

A worktree is removed only when nothing is lost (AISDLC-1519). `remove-merged` removes even a
dirty tree, because the work is on `main`. Every other removal (`remove-no-pr`, `remove-closed`,
`remove-stale` and the cap's `remove-cap`) of a worktree with unsaved work, meaning uncommitted
or untracked files or commits not reachable from `origin`, is `keep-unsaved` instead; when git
cannot say, the tree counts as unsaved. The sweep never deletes a `keep-unsaved` worktree by age
or cap; `cli-hierarchy status` lists them by task id, triage (below) handles them, and
`/ai-sdlc:cleanup <task-id>` still removes one on request. Removal runs
`git worktree remove --force` and checks its exit code; when git refuses, the sweep falls back
to `rm -rf` plus `git worktree prune` and reports it; a removal that fails both ways is reported
and never counted as swept. A failed PR lookup keeps the worktree. Branches (local and on
origin) are never deleted, so a resume recreates the directory from the branch. Review ledgers
stranded in a worktree are made recoverable before any sweep (AISDLC-966).

**When the sweep skips a worktree (AISDLC-1796).** A kept worktree of delivered, merged or
completed work loses `node_modules` and ignored build output only when it is idle. The sweep
leaves them when any of these holds, and tries again on the next sweep:

- the task is inflight on the board, or its `.active-task` sentinel is under `sentinelMs` old;
- the worktree has a detached HEAD, as during a rebase (such a worktree is skipped altogether);
- a rebase or merge is in progress;
- it has uncommitted or untracked files, or commits not reachable from `origin`;
- a process has its working directory inside it (`lsof -d cwd`);
- git or `lsof` cannot answer. A host without `lsof` therefore prunes nothing.

These checks guard the output of kept worktrees. Removals follow the table above.

**Removal log.** Every removal attempt appends one JSON line to `<board-dir>/worktree-sweep.jsonl`
(`at`, `path`, `taskId`, `branch`, `disposition`, `unsaved`, `result`). The file is append-only
and later sweeps never rewrite it.

Windows, under `spec.hierarchy.worktrees` in `.ai-sdlc/pr-lifecycle.yaml` (base branch):

| Key               | Default             | Meaning                                                        |
| ----------------- | ------------------- | -------------------------------------------------------------- |
| `sweepEveryTicks` | `1`                 | Run the sweep every N ticks                                    |
| `ceiling`         | `40`                | `status` alarms above this many worktree directories           |
| `noPrGraceMs`     | `21600000` (6 h)    | Grace for a branch with no PR                                  |
| `staleMs`         | `1209600000` (14 d) | Open-PR worktree with no head change this long is removed      |
| `sentinelMs`      | `86400000` (24 h)   | A `.active-task` sentinel younger than this keeps the worktree |
| `triageThreshold` | `3`                 | Kept-unsaved worktrees that dispatch one triage run            |

### Triage of kept worktrees (AISDLC-1645)

After each sweep the dispatch tick starts one detached `cli-hierarchy triage-worktrees` run when
the kept-unsaved count reaches `triageThreshold`, or when a worktree whose PR closed or whose
task is in `backlog/completed/` is still kept one sweep later. A worktree already dispatched is
not dispatched again for an hour. One already routed is not re-reported while the worktree exists
on the same branch, including after a sweep that could not evaluate it. The run is
rule-based code, not a model session. Output goes to `<board-dir>/worktree-triage/run.log`.

- **Residue only** (every change is an untracked ai-sdlc runtime file, dependency directory or
  build output, and every commit is on origin): the files are archived to
  `~/.ai-sdlc/worktree-residue/<repo>/<worktree>.tar.gz` and the worktree is removed. The branch
  is kept. Files inside a real dependency directory are listed in `<archive>.files.txt` and not
  archived.
- **Gitignore gap** (residue the main checkout does not ignore): one `cli-file task --pr` filing
  names the missing patterns across all worktrees; a pattern is filed once. The committed
  ledgers (`.ai-sdlc/reviews/`, `.ai-sdlc/transcript-leaves/`) are never proposed (AISDLC-967). A
  filing that fails stays in `<board-dir>/worktree-triage/gitignore-pending.json` and is retried
  hourly, also after the worktrees that showed the gap are gone.
- **Real work** (a tracked change, any other untracked file, or a commit not on origin): the
  worktree is never removed. The planner gets one line with the files, branch, PR state and age.

## VS Code users

The private workspace package `vscode-hierarchy/` is an extension that opens one integrated
terminal per roster agent as `.ai-sdlc/dispatch/hierarchy.json` changes (in the opened folder or
one level below), each running `node <cli-hierarchy.mjs> attach <name>`. Terminals are transient,
are disposed when the agent leaves the roster, and a terminal you close is not reopened until
the next roster write. `.vscode/extensions.json` recommends it.

`node` is run by absolute path: `aiSdlc.hierarchy.nodePath` when set, else the node your
interactive login shell (`$SHELL -ilc`) finds, whose `PATH` the terminals also get. So node
installed only through nvm, asdf or volta works when VS Code is launched from the Dock. When
neither yields a node, the extension shows one error naming the setting and opens nothing;
`AI-SDLC: Open all hierarchy agents` retries.

`.vscode/settings.json` (AISDLC-1108) excludes `.worktrees/**`, `**/node_modules/**`,
`**/dist/**` and `**/coverage/**` from `files.watcherExclude`, `search.exclude` and
`files.exclude`, so VS Code does not watch or index every worktree. To get the same in every
project, mirror those three keys in your VS Code user settings.

**Install.**

```
pnpm --filter vscode-hierarchy package
code --install-extension vscode-hierarchy/dist/ai-sdlc-vscode-hierarchy.vsix
```

Then run `Developer: Reload Window`. Without the extension, use Terminal > Run Task >
`hierarchy: open all agents` (the tasks file `up` writes).

**Verify.** Run `/ai-sdlc doctor` in a VS Code terminal: the `vscode-hierarchy-terminals` check
must read `pass`. Each activated window records itself in
`.ai-sdlc/dispatch/vscode-hierarchy-windows/<pid>.json`, which is what the check reads.

**After an update.** A reinstalled extension does not take effect until the window reloads.
Run `doctor --fix` (reinstalls a stale vsix; it never reloads the window), then
`Developer: Reload Window` in every window that has the repo open.

**Settings.** `aiSdlc.hierarchy.enabled` (default `true`; `false` stops a window opening
terminals), `aiSdlc.hierarchy.autoOpen` (`true`), `aiSdlc.hierarchy.focusNew` (`false`),
`aiSdlc.hierarchy.pipelineCliBin` (absolute `cli-hierarchy.mjs`, used only when it is not under
the repository's `pipeline-cli/bin` or the Claude plugin cache), `aiSdlc.hierarchy.nodePath`
(empty; absolute node executable). Commands: `AI-SDLC: Open all
hierarchy agents` and `AI-SDLC: Close all hierarchy agents`.

**Troubleshooting.**

| Symptom (`doctor` finding)                            | Cause                                                                                     | Fix                                                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| extension: missing                                    | Not installed                                                                             | Install command above, then reload the window                                       |
| installed but not active in this window               | Reinstalled (or installed) after the window last activated                                | `Developer: Reload Window`                                                          |
| active in 2 windows covering this repo                | The repo folder and a parent folder are both open; terminals may open in the other window | Set `aiSdlc.hierarchy.enabled: false` in the parent window's settings and reload it |
| `status` lists agents but no terminals, doctor passes | Roster not yet written, or you closed the terminals                                       | Run `AI-SDLC: Open all hierarchy agents`                                            |

## Restarting after a plugin upgrade

Sessions load the plugin once, when they start. A new plugin version (commands, hooks,
role text) is picked up only after `cli-hierarchy down` followed by `cli-hierarchy up`, or,
for any session, `cli-hierarchy restart <name>` (or `restart --all`) from the dispatch or
planner session, which keeps inflight manifests on the board;
`clear` does not reload the plugin. `down` returns inflight manifests to `queue/`, so the
restart loses no queued work, but finish or accept the loss of any task in flight first.

### A running hierarchy updates itself (AISDLC-1996)

The watchdog job checks every 5 minutes and starts `cli-hierarchy auto-update run` as a separate
process. No model takes part. An update is due when the marketplace offers a newer version than the
project's install, or when a running session started before that install was last written (another
project may have updated a shared user install). The steps are:

1. Install the new version and prove it while the old sessions still run. A version that fails stops
   here: no session is stopped and no hold is set.
2. Set a hold `by: auto-update` that names both versions.
3. Wait until no task is in flight. No executor is stopped while it holds a task.
4. Restart dispatch, the executors, the reconcile scheduler and the webhook receiver, reload the
   watchdog job, and restart the planner last.
5. Check that the dispatch module reported loaded after the restart.
6. Release the hold.

- **Holds.** A hold of the operator, the planner or a canary stays as it is; the update runs under
  it. A budget hold is replaced, because the pacer sets it again. Only a hold `by: auto-update` is
  released. Running `cli-hierarchy resume` on that hold stops the update.
- **Long tasks.** After 3 hours with a task in flight the hold is released. The update then runs when
  nothing is in flight, and no new hold is set for 24 hours.
- **Planner.** The restart rules of `restart <planner>` apply (busy, an open operator question, no
  proven handoff). A refused planner keeps running and is tried again at each check; the hold does
  not wait for it. A planner with no rotation request counts as unproven.
- **Failures.** The hold is released, the planner gets one notice, and that version is not tried
  again for 24 hours. A success is one line of information. `status` shows the step or the last
  result, `<board>/auto-update.json` holds the state and `<board>/auto-update.log` the log. A run
  that was cut off is finished or ended by a later run.
- **Turn it off** with `hierarchy.autoUpdate: false` in `.ai-sdlc/pr-lifecycle.yaml`, committed on
  `origin/main` (the setting is on when absent, and an invalid file or value updates nothing). The
  watchdog job must be installed: without launchd nothing starts the check unless you schedule the
  watchdog yourself.

## Troubleshooting

**Module absent (AISDLC-1061).** Look in `hierarchy/<project>/log` for `tick registration failed <reason>` and `refreshPane failed <reason>`; since AISDLC-1082 every failure `safe()` swallows is also logged there as `swallowed <primitive>: <error text>`. `status` shows `MODULE absent`, `refused: <reason>` or `stale` for the
dispatch host, or `up` exits 1 with `the hierarchy hooks module is not loaded on the dispatch host`. With
no module the hierarchy is inert: no ticks, no executor wakes, no rotations, while `STATE` still reads
`busy`/`idle`. A refusal from the host validator or a hook that threw (for example `on() ... a hook may not
register hooks`) is visible only in two places, not the pane: the Claude Code debug log and the plugin store log
(`hierarchy/<project>/log`, which ending at the `role=... identity=...` line means the gate threw after it). Probe with
`AI_SDLC_HIERARCHY_ROLE=executor AI_SDLC_HIERARCHY_SESSION=probe claude -p "ok" --max-turns 1 --debug`: it must
write `.ai-sdlc/dispatch/handoff/module-probe.json` with `state: loaded` and print no
`session.start hook skipped` line for `ai-sdlc`. All `on()` calls live in `register()`; the host refuses one
made later. Fix
`ai-sdlc-plugin/hooks/hierarchy/`, rebuild, then `cli-hierarchy down --role operator-dispatch` and
`cli-hierarchy up`. `absent` on a planner or executor launched without a hierarchy role is expected.

**`up` refuses over a stale roster.** The message `the roster uses the old single-session
layout` means `hierarchy.json` came from before one-session-per-agent; run `down`, then `up`.
Entries whose tmux session is gone are dropped with a warning and restarted if planned. A
roster that does not match the schema fails every command with the schema error; fix or
remove `.ai-sdlc/dispatch/hierarchy.json` after running `down`.

**`up` says sessions with the same role names already run for another project.** Another
hierarchy on this machine uses the bare names (`planner`, `executor-alpha`); their names
could receive this hierarchy's messages. Run `up --project <distinct-name>`, or stop those
sessions.

**`attach` reports `no agent named '<name>' in the roster`.** The error lists the valid
names. Run `status` to see the roster; an agent absent from it needs `up`. A roster entry
with a `gone` state needs `up` to restart it.

**`attach` says the tmux session is not running.** The session ended outside
`down`. Run `up`: it drops the dead entry and starts a replacement.

**`down` refuses a session.** It lacks the `@ai-sdlc-hierarchy` ownership option
(a personal tmux session sharing the name) or its pane id no longer matches the roster. The
session is left alone; stop it by hand if it is yours.

**`clear <name>`, `tick`, `register` or `route-decision` exits 1 with a caller message.** Only the running
dispatch session may run them (`restart` is open to any roster session, see the restart lock). Run them from that session.

**`status` shows `ENV missing`, or `doctor` reports `hierarchy-launch-env`.** The session was
started without the launch env, so its lease push is refused. Run `cli-hierarchy down --role
<role>` then `up` from the main checkout's build (`pnpm --filter @ai-sdlc/pipeline-cli build`
there first when `resolve-pipeline-cli.sh` refuses as stale). `clear` does not fix it.

**A dispatch-side problem, not a `clear` one:** `clear` no longer needs any hooks module. If the dispatch session's hooks module is not loaded or has refused to register, ticks and wakes stop. Open its pane; the module logs one line naming
the missing primitive and the version floor (`hierarchy/<project>/log` in `$.store`, and the plugin store log). The line
`[hierarchy] not registering: Claude Code <version> is below the floor 2.1.307 (session.version)` means the host's
`$.session.version()` was read as older than the floor; since AISDLC-1062 the guard reads both the string form and the
2.1.309 object form `{ version: { VERSION } }`, and prints the object's keys when it finds no version, so a line showing
a current version or `{...}` keys points at a new host shape to add to `versionString` in `hooks/hierarchy/executor.ts`. Fix the host (Claude Code at or above the floor,
the plugin installed with its `modules` entry), then run `clear` again; the stale request is consumed by the first tick that
runs. The old entries about an unsubmitted resume command and an `unknown` state after a degraded clear no longer exist:
no command is typed, so none can be left unsubmitted in an input line.

Since AISDLC-1064 the dispatch registration logs one line per step to the plugin store log (and `hierarchy/<project>/log`), in
this order after the `role=... identity=...` line: `tick registered every <ms>`, `ui.open ok|failed <reason>`,
`first tick ran at <iso>`, `refreshPane ok|failed <reason>`. The planner and executor branches end with
`registered role=<role>`. Reading what is missing: no `tick registered` means `$.clock.every` rejected or never
returned (a `tick registration failed <reason>` line names it) and no tick or wake runs; `tick registered`
without `first tick ran` means the host never called the timer; no `ui.open` line means the pane open is still pending
(harmless, the tick runs regardless); `refreshPane failed timed out` means `cli-hierarchy status` hung and the board key
was not written. The first tick runs at registration, so the board is read within seconds of `up`.

**An executor's heartbeat.** `executor-start` writes `inflight/<task>.state.json` naming the
worker right after the claim, before any model call, because the hook's second condition is
that file; it exits non-zero when the write fails, leaving the claim for the reaper.

**Reading `status --json`.** `state` `busy` or `idle` come from the harness registry; `gone`
means the tmux window is closed; `starting` means the harness has not registered the
session; `unknown` means it is open but absent from the registry. `inflightTask` names the
task the session's heartbeat holds; an executor with `idle` and no `inflightTask` is ready
to claim. `board.queued` of 0 with all executors idle means the queue is drained.

## Land and repair before new tasks (AISDLC-1189)

Each dispatch tick, on a fresh GitHub read, starts the detached `land` job: landing
(`landEligible`), then one `cli-dispatch reconcile` pass that queues repairs (AISDLC-1681.1). The
tick does not wait, so a repair queued by that pass is spawned by a later tick. The job's pass and
`reconcile --watch` never run a pass at once: both take `<board>/reconcile.lock` (stale after 10
minutes), and the watch skips a pass while the job holds it.

No open-PR limit applies (DEC-0467): a tick claims a queued task whatever the number of open task
PRs. `executors.max`, the budget pacer, load headroom and the scale ceiling bound the executors.

## Claim order and reprioritize (AISDLC-904)

The default order is `effective-priority` ([Claim order and `ranking`](#claim-order-and-ranking-aisdlc-1208-rfc-0062)). `reprioritize` moves a task under both orders.

With `ranking: legacy` a worker claims the eligible queue entry that sorts first by: an open pull request before none
(AISDLC-1846), then `wave` ascending (absent is 0),
then `priority` ascending (any finite number; an absent priority sorts last), then enqueue time
(file mtime, oldest first). Inside one priority band the order is first-in-first-out, so a late
critical task waits behind everything filed before it unless its priority is lowered. A resume
(repair) manifest of a pull request sorts ahead of new tasks; one with no pull request has no special
rank beyond its cleared `wave`. `peek --order` prints the eligible entries in exactly this order,
each with `wave`, `priority` and `dispatchedAt`:

```bash
node "$PIPELINE_CLI_BIN/cli-dispatch.mjs" peek --order --board-dir "$BOARD_DIR"
```

To move a queued task, never hand-edit the manifest:

```bash
node "$PIPELINE_CLI_BIN/cli-dispatch.mjs" reprioritize <task-id> --priority 0 [--note "<text>"] --board-dir "$BOARD_DIR"
```

`reprioritize` writes `priority` and the mark `priorityPinned` on `queue/<id>.dispatch.json` (the
enqueue time is kept). The marked number wins over the task file, for that manifest only, and is kept
through a resume and a requeue. Under the default order it counts as a priority band (`0` critical,
`1` high, `2` medium, `3` low): wave still goes first, `0` goes before every `high` task of its wave,
and inside one band the critical-path length, age and id decide. It never lifts an eligibility hold
or the budget floor, and a task with an open pull request still goes first. The output gives the new
place as `claimPosition` of `eligibleCount`; a held task has `claimPosition: null` and a `held` reason.
`--note` is audit metadata stored in `reorderNote` and never touches `resume` (AISDLC-1047): an
existing resume block, including its `resume.note` instructions, is copied through unchanged, and the
command output names its first line as `resumeNote`. `--note` never creates a resume block, so a
never-started task is still claimed as a fresh task. The note is bounded by the same 4000-character
limit as a resume note. The command exits 1, leaving the file untouched, when the task is inflight, has a verdict in `done/` or a
diagnostic in `failed/`, or is not queued.

## Correcting a stale queued manifest (dequeue)

A queued, unclaimed manifest that names a wrong field (for example a branch that no longer
exists) is corrected in two calls, never with a hand `rm` of the queue file:

```bash
node "$PIPELINE_CLI_BIN/cli-dispatch.mjs" dequeue --task-id <id> --reason "<why it is stale>" --board-dir "$BOARD_DIR"
node "$PIPELINE_CLI_BIN/cli-dispatch.mjs" write-manifest --json <corrected-manifest.json> --board-dir "$BOARD_DIR"
```

`dequeue` moves `queue/<id>.dispatch.json` to `retired/` with `retiredReason` and `retiredAt`
recorded; `--reason` is required. It exits 1, leaving the queue file untouched, when the task
is inflight (claimed), has a non-success `done/` verdict, or is not queued.

A task with a `done/` completion marker or success verdict has already landed its work, so
`dequeue` retires its queued manifest and records the reason as `already landed: <reason>`.
A queued manifest of a landed task is never claimed, and the dispatch tick retires it on its own.

## Sending a finished task back (reenter)

A task whose pull request goes red (a coverage shortfall, a stale attestation after a
rebase, reviewer findings, a semantic conflict) goes back to an executor, not to a second
`/ai-sdlc execute` and not to a push from the dispatch session: the hook binds a push to
the task's own worktree, which only its executor holds. One command, keyed on PR state
(RFC-0054, AISDLC-882; it replaced `resume` and `requeue --note`):

```bash
node "$PIPELINE_CLI_BIN/cli-dispatch.mjs" reenter "<pr-number|task-id>" --board-dir "$BOARD_DIR" \
  [--note "<what the executor must fix>" | --note-file <path>] [--developer-round]
```

It needs the `requeue` grant and runs only from the dispatch session. The planner asks for it by sending the
dispatch session the one-line request `reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN]
[--note-file <absolute path>]`, which the dispatch host runs and answers ([dispatch role](#the-hierarchy-hooks-module-dispatch-role));
the refusal another session gets names that line. It reads the PR from
GitHub, classifies it (`pr-state.ts`) and then:

- BEHIND with no other failure, or a cancelled or infra check: runs the machine action
  (`gh pr update-branch --rebase`, or a rerun of the failed jobs on the head) and writes no manifest.
- A real failure on the current head, a DIRTY (semantic) conflict or an attestation content
  mismatch: writes ONE `queue/` manifest carrying `branch` (the PR head ref), `resume.prNumber`,
  `resume.headSha`, `resume.failingLine`, `resume.failingChecks` and the note, and moves the
  task's `done/` and `failed/` files (verdict, diagnostic, manifest copy) to
  `landing/<pr>/history/`. The claim is made later by the normal executor claim; Step 3 reuses
  the branch the manifest names and never guesses. `executor-start` prints the note before the
  task runs; the pipeline re-enters the existing worktree, injects the note into the developer
  prompt, re-runs the reviewers, re-signs, lease-pushes from that worktree and updates the PR.
- An iterate-needed verdict in `done/` with a plain (resume-less) `queue/` manifest beside it (AISDLC-1228): `reenter` replaces the plain manifest, archiving it and the verdict under `landing/<pr>/history/`; a queue manifest that already carries a `resume` block is still refused, `dequeue` refuses the state and names `reenter`, and the pane-exit requeue leaves the `inflight/` claim in place.
- A state that needs nothing (green, pending, armed): refused, unless `--note` or `--push-only` orders a round.
- A note (`--note` or `--note-file`) is an instruction a developer carries out (AISDLC-1715). It
  always queues an executor round (never only a rebase or a rerun). What it does by flag:

  | Flags with the note                                | What runs                          | Who reads the note     |
  | -------------------------------------------------- | ---------------------------------- | ---------------------- |
  | none, `--executor-round` or `--developer-round`    | developer first, then delta review | developer and executor |
  | `--push-only` (alone or with another of the flags) | no developer, no reviewer          | executor only          |

  A conflicted PR whose task a live executor still holds refuses a note; send it again when the
  round ends.

- `resume.developerRound: true` on the manifest (set by a note or by `--developer-round`,
  AISDLC-1053) makes `next-step` bypass the `review-skipped: unchanged` shortcut, run the
  developer, then clear the flag from the inflight manifest and take the normal delta review on
  the new patch id. A later resume of the same manifest takes the normal path. With neither a
  note nor the flag, an unchanged head with a verdict record runs no developer. Whenever a
  resumed task does run a developer, its first prompt carries the resume feedback.
- The reply carries `resumePath` (`developer-round`, `push-only`, `unchanged`, `delta`, `full`, or
  `fresh` for a task that never ran) for a manifest it writes, and with a note `noteReaches`
  (`developer` or `executor-only`). A machine action names its path in `action`.
- Loop guard (AISDLC-883): the same `(action, head SHA)` is never taken twice. The second call
  exits 1 with `loop guard: <action>@<sha> x2 ...`; a push (new head) resets it. Two more
  releases serve a planner-ordered round (AISDLC-1105). (1) `--developer-round --note <text>`
  keys the guard on `(route, head SHA, note hash)`, so a second order with a different note on
  the same head is accepted and records the note hash; the identical note is still refused.
  (2) `--decision <DEC-NNNN>` releases the guard when the catalog holds an answered record
  scoped to the task (its escalation task id or scope names it); an open, unknown or unrelated
  record is refused, and the guard entry records the decision id. Automated reconcile routing
  to the planner is unchanged.

The command exits 1, changing nothing, when the PR is merged or closed, the task has no
verdict, or no PR can be found (a PR-less failure uses `cli-dispatch requeue --task-id <id>`,
which takes no `--note`). A verdict may be a `done/` `success` or `iterate-needed`, a
`failed/` verdict, or a reaped claim's diagnostic. `cli-dispatch release` is refused for a
task that already has a verdict in `done/`; run `reenter` to send it back, or `remove-verdict`
to discard the verdict first.

**Three board behaviours (AISDLC-868).**

- `cli-dispatch remove-verdict --task-id <id> --from failed` removes the verdict and
  diagnostic. It also removes the `failed/<id>.manifest.json` copy when `--with-manifest true`
  is passed or when the task file is already in `backlog/completed/`, so no stale failed
  manifest outlives a finished task (the AISDLC-800 invariant). Otherwise the manifest stays,
  because a live `reenter` or `requeue` needs it. Pass `--work-dir` when not run from the repo root.
- Brief ingestion by `cli-hierarchy tick` skips a task already on the board (a re-entry, for
  example) instead of refusing the whole brief. The tick result lists each one under `skipped`
  as `{ file, taskId, state }` and ingests the rest; the exit code is unchanged. A brief whose
  tasks are all on the board is marked ingested with no tasks.

Task PRs open draft only where CodeQL runs on pull requests (AISDLC-1149): `codeqlRunsOnPullRequests` is true only when a workflow references `github/codeql-action` and triggers on `pull_request` or `pull_request_target`. Otherwise Step 11 and `ship` open the PR ready, and mark-ready flips any remaining `ai-sdlc/` draft on its repo check rollup (AISDLC-896). With CodeQL on pull requests, mark-ready selects `ai-sdlc/` drafts and waits for `Analyze`. `governance.openTaskPrsReady: true` forces ready regardless.

### Failed executor work is re-claimed (AISDLC-946)

Work an executor finished locally but could not push is never hand-pushed. The normal loop re-claims it:

- Every resume entry point (`next-step` init, the `validate-task` step tool, `execute`) treats an existing task worktree as prior work, so a task file found only in `backlog/completed/` (of the worktree or the parent) is accepted. `no task file for <id>` is reserved for first runs.
- A `push-only-check` refusal (exit 1) is not terminal: the executor continues into a normal resume (review round, sign, lease push) in the same run.
- `reenter` with the task worktree HEAD ahead of the PR head is not blocked by the loop guard. The guard keys on the local HEAD, and the manifest note says the local commits are pending a push and must be reviewed, signed and lease-pushed.
- No session other than an executor pushes. The lease-push hook refuses dispatch and planner sessions by design.

## A check that is red on main (AISDLC-1751)

A task whose verification fails on something main broke waits for main. Nobody is asked anything.

**The test**, run by the `next-step` verify gate after a red command. Both must hold:

- every failing file or test is outside the files the task changed (diff against its base);
- the same command fails the same way on `origin/main` at its current head: every file (format, lint, build) or test name (test) the task saw also fails there. Tests run twice on main, so a failure main shows only some of the time is not red.

The command runs in a throwaway checkout of main after install (and build, for tests and lint). A `pnpm test` step expanded by the gate is compared with the package's `test` script, or `pnpm test`. Anything that cannot be read (no failing item, a coverage threshold, the patch gate, a timeout, a failed setup) is not red on main and is handled as before.

**Red on main.** The gate writes `<board>/red-main/<task-id>.json` (its `items` are the failures the task shares with main, not all of main's) and stops with cause `waiting-for-main`, using no developer fix round. `cli-dispatch complete` writes a `blocked` verdict with the command, the failing items and main's sha, and moves the manifest to `blocked/` with the reason `waiting for main`. No decision is opened, and the playbook and the PR reconciler leave the task alone.

**The tick.** It sends the planner one line per cause (the command plus its failing items), however many tasks wait on it. While a task waits, the detached job `red-main` re-runs the command each time `origin/main` moves. Each sha is tried once: a run that cannot be read (failed install or build, timeout, unreadable output) counts as not passed and releases nothing. When the command passes, or still fails but none of a task's recorded items does, the tick returns that task to the queue once (each task is judged by its own items; the re-run runs every `&&` stage of the command and `pnpm -r` with `--no-bail`, and a red run releases nothing when a failing stage cannot be read or a package script chains its own stages), with a note to rebase and rerun: Step 3 rebases the branch onto `origin/main` before the developer runs. The verdict moves to `red-main/history/`. A rebase that does not apply stops the run with cause `rebase-conflict`.

To stop waiting by hand, delete the task's record and `cli-dispatch unblock --task-id <id>`.

## Quota and cost events

### Idle executor polling (AISDLC-1065)

Weekly token audit, 2026-10-16 to 2026-10-23: three idle executor sessions on 2026-10-23 re-ran `executor-start --wait 1500` in a background loop and read its output 2,100 to 3,000 times each, at an average context of 450k to 483k tokens (peak 966k). They consumed 3,702M cache-read tokens, 47 percent of the week, and wrote under 0.4M output tokens. Their hooks module was not loaded, so nothing woke or rotated them and the model polled. Even with a module, polling climbs about 1k context per minute per executor.

Guards: `executor-start --wait N` (N > 0) exits 1 with a one-line refusal when the session has no `loaded` module heartbeat (`handoff/module-<name>.json`); a second `executor-start` within 60 s from the same roster name with no new enqueue (recorded under `<board-dir>/starts/<name>.json`) prints "already idle; stop the turn" and returns `{"taskId":null,"repeat":true}`. An idle executor ends its turn with `[executor] idle` and costs no model calls until the module wakes it.

Admission order for the events below follows the Product Priority Algorithm ([RFC-0005](../../spec/rfcs/RFC-0005-product-priority-algorithm.md)).

| Event                     | Severity | Meaning                                                                               | Response                                                                                                                                    |
| ------------------------- | -------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `BurnDownReport`          | Info     | Periodic (5-min) snapshot of subscription utilization                                 | Read in `cli-status --subscriptions`. No action unless `recommendation` is `under-pacing` or `over-pacing` for multiple consecutive periods |
| `QuotaContention`         | Advisory | High-PPA stage blocked on `hardCap`; pipeline did not cede priority to lower-PPA work | If frequent, consider tier upgrade or raising `hardCap`                                                                                     |
| `BudgetExceeded`          | Warning  | Stage exceeded its `maxBudgetUsd` circuit breaker                                     | Review `estimatedTokens` for the stage; either raise `maxBudgetUsd` or investigate why the stage ran long                                   |
| `AdmissionDenied`         | Info     | Stage couldn't admit (which cap blocked is in the event detail)                       | Inform tuning, not action                                                                                                                   |
| `OffPeakDeferralExceeded` | Advisory | `schedule: off-peak` stage waited longer than `offPeakMaxWait` and dispatched on-peak | Check off-peak schedule freshness; consider extending `offPeakMaxWait` if dispatching on-peak is unacceptable                               |
| `LedgerSourceFallback`    | Advisory | Authoritative quota API was unavailable; ledger fell back to self-tracked             | Check vendor API status; resolve once API recovers                                                                                          |
| `TierAnalysis`            | Advisory | Weekly tier recommendation                                                            | Review in Slack digest. If `recommendedPlan != currentPlan` and `confidence: high`, evaluate the upgrade/downgrade                          |

## HC_design three-state diagnostic (AISDLC-171)

The HC composite includes a `HC_design` channel (RFC-0008 §9, weight `0.10`) that carries Design Authority leadership signals. When you read an issue's `pillarBreakdown.shared.hcComposite` and `hcDesign = 0`, that zero is **ambiguous** — three different upstream conditions all produce it, and the operational response differs for each. This section explains what the operator sees, how to read the diagnostic flag that distinguishes the three, and when each warrants action.

The normative semantic is in [RFC-0008 §14.2.1](../../spec/rfcs/RFC-0008-ppa-triad-integration-final-combined.md#1421-principal-participation-three-state-semantic-aisdlc-171); this section is the operator-facing companion. Both reference the implementation anchors in [`orchestrator/src/admission-hc.ts`](../../orchestrator/src/admission-hc.ts) and [`orchestrator/src/design-authority.ts`](../../orchestrator/src/design-authority.ts).

### The states

The disambiguating signal is the `designAuthorityConfigured` field on `pillarBreakdown.shared.hcComposite`. It is a **diagnostic flag only** — it does not change the score; it just tells you which underlying condition produced the score you're looking at.

The implementation surfaces **three distinct flag values** (`undefined`, `false`, `true`) in combination with `hcDesign`, producing four observable states. The two "no Design Authority configured" rows below collapse into a single operator response — they differ only in whether the DSB resource exists at all — but tooling that scans the breakdown must handle both flag values to avoid silently dropping the DSB-with-empty-principals case into an "unknown" bucket.

| State                                                     | `designAuthorityConfigured`                    | `hcDesign`                      | Distinguishing test                                                                                                                                                                                                                          | What it means                                                                                                                                                                   |
| --------------------------------------------------------- | ---------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **none** — DSB absent                                     | `undefined` (field omitted)                    | `0`                             | No `DesignSystemBinding` resource exists for the project (the `preDesignSystem` lifecycle phase per RFC-0008 §6.2). `buildDesignAuthoritySignal` short-circuits to `undefined`, and `computeAdmissionHumanCurve` omits the field entirely    | The project has not opted into Design Authority signal routing. Common for early-stage adopters                                                                                 |
| **none** — DSB present, principals empty                  | `false` (field present and explicitly `false`) | `0`                             | A DSB exists but `spec.stewardship.designAuthority.principals` is empty or absent. `buildDesignAuthoritySignal` returns `principalsDeclared: false`, which propagates through to the breakdown                                               | Operationally equivalent to DSB-absent — no Design Authority is declared. The distinct flag value lets you see that a DSB exists but has not been populated with principals yet |
| **configured-but-silent** — DA configured, did not review | `true`                                         | `0`                             | DSB declares one or more principals, but none of them appears as the issue's author or as a commenter. The channel is wired; design leadership simply did not weigh in on this particular issue                                              | The operationally interesting case — see "Operator response" below                                                                                                              |
| **engaged** — DA reviewed                                 | `true`                                         | non-zero (positive or negative) | At least one declared principal participated as the issue's author or as a commenter; the signal type is resolved from issue labels (`design/advances-coherence`, `design/fills-gap`, `design/fragments-catalog`, `design/misaligned-brand`) | Steady-state goal for projects with a mature design system                                                                                                                      |

### When each state appears

- **`none`** is normal for projects in the `preDesignSystem` lifecycle phase (no DSB yet) and for projects whose design system has not been formalized through `stewardship.designAuthority`. There is **no penalty** — the composite simply omits the design-leadership signal. Most early-stage adopters live here.
- **`configured-but-silent`** appears once the operator (or a maintainer) has declared design authority principals on the DSB but those principals are not actually reviewing issues. The composite reflects "design did not weigh in" — neither positively nor negatively. This is the **operationally interesting state**: it usually means DA assignment is paper-only.
- **`engaged`** is the steady-state goal for any project whose design system is mature enough to warrant principal review. Both positive (`advances-coherence`, `fills-gap`) and negative (`fragments-catalog`, `misaligned-brand`) signals lift design intent into the prioritization model.

### What triggers the implicit penalty

Strictly speaking there is no separate "penalty" code path — the penalty is structural. In **`configured-but-silent`** the composite includes `0.10 × 0` for the design term, so the issue scores as if no positive design signal exists even though the channel is wired. Issues competing with peers whose design leadership has weighed in (with positive signals) will score below them by exactly the missing weight. The framework deliberately does NOT push `hcDesign` to a negative default value when the DA goes silent — silence is not a vote against, just an absent vote.

### Why a diagnostic flag rather than a behavioral change

The principal-participation gate (only listed principals may emit full-weight `HC_design`) exists to prevent abuse — without it, anyone could trigger the design channel by labeling an issue. That gate must hold even when the DSB is configured but inactive. The ambiguity at `hcDesign = 0` is purely a **reporting** problem, not a scoring problem. `designAuthorityConfigured` lets you see the configured-but-silent state without weakening the gate.

### Operator response

| State                                                     | Operator response                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **none**                                                  | No action. Expected for early-stage adopters and any project that has not formalized Design Authority                                                                                                                                                                                                                                                                                                                                                                                             |
| **configured-but-silent** (occasional)                    | No action. Design leadership simply chose not to weigh in on this particular issue                                                                                                                                                                                                                                                                                                                                                                                                                |
| **configured-but-silent** (persistent across many issues) | **Review your DA assignment.** The most common causes are: (a) the principal list on the DSB names someone who has left the team, (b) the principals are real but were never told about their reviewer role, (c) DA notification is not wired into the principal's working environment (no GitHub `@mentions`, no Slack ping). Confirm the principals listed under `DesignSystemBinding.spec.stewardship.designAuthority.principals` are accurate, then either re-onboard them or update the list |
| **engaged**                                               | No action — this is the steady-state goal                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

### How to inspect the flag

The flag is computed on every admission scoring result. The framework does not currently persist per-issue admission scores to a queryable artifact tree — there is no `artifacts/_admission/scores/` directory. Two real inspection surfaces exist:

**1. `cli-admit` — recompute the score and inspect the breakdown for a single issue.** The dogfood CLI runs the admission pipeline and writes the full result (including `pillarBreakdown`) as JSON to stdout. Pipe it through `jq` to extract the diagnostic surface:

```bash
# Backlog task:
pnpm --filter @ai-sdlc/dogfood admit \
  --tracker backlog --task-id AISDLC-42 --enrich-from-state \
  | jq '.pillarBreakdown.shared.hcComposite'

# GitHub issue (requires the full --title/--body-file/--labels invocation —
# see `dogfood/src/cli-admit.ts` header comment for the full flag list):
pnpm --filter @ai-sdlc/dogfood admit \
  --title "..." --body-file /tmp/body.txt --issue-number 42 \
  --labels '["bug"]' --reactions 3 --comments 2 \
  --created-at 2026-01-01T00:00:00Z --enrich-from-state \
  | jq '.pillarBreakdown.shared.hcComposite'
```

Sample output for the configured-but-silent state:

```json
{
  "explicit": 0,
  "consensus": -1,
  "decision": 0,
  "design": 0,
  "value": -0.421899,
  "designAuthorityConfigured": true
}
```

For the DSB-present-empty-principals state, `designAuthorityConfigured` will be `false` (the field is present but explicitly `false`); for the DSB-absent state, the field is omitted entirely.

**2. `design_lookahead_notifications` SQLite table — historical breakdowns for top-10 issues.** The C7 design-lookahead detector (RFC-0008 §11) persists the full `PillarBreakdown` as JSON in the `pillar_breakdown_json` column whenever it emits a notification (top-10 backlog item, design impact detected, not deduped within the 7-day window). The state DB lives at `.ai-sdlc/state.db`. To pull the breakdown for a specific issue:

```bash
sqlite3 .ai-sdlc/state.db \
  "SELECT pillar_breakdown_json FROM design_lookahead_notifications WHERE issue_number = 42;" \
  | jq '.shared.hcComposite'
```

To bulk-scan for `configured-but-silent` issues (the operational tell that DA is paper-only):

```bash
sqlite3 .ai-sdlc/state.db \
  "SELECT issue_number, pillar_breakdown_json FROM design_lookahead_notifications;" \
  | while IFS='|' read -r issue json; do
      state=$(echo "$json" | jq -r '
        .shared.hcComposite as $hc
        | if   $hc.designAuthorityConfigured == null  then "none-dsb-absent"
          elif $hc.designAuthorityConfigured == false then "none-dsb-empty-principals"
          elif $hc.designAuthorityConfigured == true and $hc.design == 0 then "configured-but-silent"
          elif $hc.designAuthorityConfigured == true                       then "engaged"
          else "unknown" end')
      if [[ "$state" == "configured-but-silent" ]]; then
        echo "issue $issue: $state"
      fi
    done
```

The classifier above explicitly handles the `false` flag value (DSB-present-empty-principals); a classifier that only branches on truthiness silently bins those issues into `unknown` and you will miss DSBs that exist but have not been populated with principals. Note that this surface only contains the top-N items the lookahead detector observed — for one-off inspection of an issue not in that table, use `cli-admit` (path 1).

A clustered run of `configured-but-silent` results across recent admissions is the operational tell that DA assignment needs review.

### Cross-references

- Normative spec: [RFC-0008 §14.2.1 — principal-participation three-state semantic](../../spec/rfcs/RFC-0008-ppa-triad-integration-final-combined.md#1421-principal-participation-three-state-semantic-aisdlc-171).
- HC_design channel definition: [RFC-0008 §9 — Connection 5: HC_design](../../spec/rfcs/RFC-0008-ppa-triad-integration-final-combined.md#9-connection-5-hc_design--design-lead-signal-channel).
- Original adopter report: [RFC-0009 §13 OQ-8](../../spec/rfcs/RFC-0009-tessellated-design-intent-documents.md) — resolved 2026-05-04 by filing AISDLC-171.
- Implementation anchors:
  - [`orchestrator/src/admission-hc.ts`](../../orchestrator/src/admission-hc.ts) — `AdmissionHumanCurveResult.designAuthorityConfigured` field; the JSDoc on `hcDesign` ties back to RFC-0008 §14.2.
  - [`orchestrator/src/design-authority.ts`](../../orchestrator/src/design-authority.ts) — principal participation check; the file-header JSDoc (AISDLC-171 / RFC-0009 §13 OQ-8 anchor) is the canonical inline cross-reference to this section.
  - `orchestrator/src/admission-enrichment.ts` — `buildDesignAuthoritySignal` computes `principalsDeclared` from the resolved DSB.
- Implementation history:
  - AISDLC-171 (`backlog/completed/aisdlc-171 - HC-composite-design-pillar-wiring-investigate-stewardship-designAuthority-to-HC_design-propagation-gap.md`) — surfaced the `designAuthorityConfigured` flag.
  - AISDLC-185 (this section, RFC-0008 §14.2.1) — documentation backport.

## Fork-PR workflow safety pattern (AISDLC-381)

External-contributor PRs from forks (witnessed at PR #568 by @akillies) get
blocked at the merge queue when the upstream's required status checks
(`Backlog Drift`, `ai-sdlc/pr-ready`, `ai-sdlc/attestation`) cannot post
because GitHub silently downgrades GITHUB_TOKEN to read-only on
`pull_request` events from forks — regardless of the workflow's declared
`permissions:` block. The fix is to migrate the affected workflows to
`pull_request_target`, which runs in the upstream repo's context with full
write permissions even for fork PRs. The footgun: `pull_request_target`
exposes secrets and write tokens to the workflow, so any execution of
fork-controlled code under that context is a takeover vector.

### The 5-point safety guard

Every workflow that fires on `pull_request_target` MUST apply ALL FIVE
of the following constraints. The hermetic test at
`.github/workflows/__tests__/fork-pr-safety.test.mjs` greps for the
forbidden patterns; CI fails the PR if any guard is violated. The
specific workflows currently in scope are:

- `.github/workflows/ai-sdlc-gate.yml (attestation-gate job)` (posts `ai-sdlc/attestation`)
- `.github/workflows/ai-sdlc-review.yml` (posts `Post Review Results` + review comments)

#### Guard 1 — Workflow logic checks out the TARGET repo's main, NOT the fork's HEAD

`actions/checkout@v4` with no `ref:` argument defaults to the workflow
file's source ref. On a `pull_request_target` event that's the BASE
branch tip (target main), which is exactly what we want — every script
under `scripts/`, `pipeline-cli/`, `ai-sdlc-plugin/agents/`, etc. is
sourced from main, never from fork content. A fork PR cannot inject a
malicious `scripts/verify-attestation.mjs` that runs with `statuses:write`.

CORRECT:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
    # NO ref: arg — defaults to main
```

WRONG (executes fork code with target's secrets):

```yaml
- uses: actions/checkout@v4
  with:
    ref: ${{ github.event.pull_request.head.sha }} # fork content
```

#### Guard 2 — Fork PR content is read as DATA only, never checked out

Do NOT `actions/checkout` the fork PR head in a `pull_request_target` job
(Scorecard DangerousWorkflow class; AISDLC-704, AISDLC-704.6). When the
workflow legitimately needs fork content (e.g. the
`.ai-sdlc/attestations/<sha>.dsse.json` envelope that the verifier reads
as JSON), fetch it as data:

- Files: fetch the head commit objects into the local git store (SHA-anchored
  refspec; a failed fetch must fail the step), enumerate with
  `git ls-tree -z <sha> -- <dir>/`, keep only regular blobs (mode
  100644/100755) whose names match a strict regex (path-traversal guard), and
  materialise with `git show <sha>:<path>`. See `scripts/stage-attestation-data.sh`.
  Avoid the contents API for bulk staging: it costs one call per file and
  lists at most 1000 entries per directory.
- Git objects (for `git diff <base>...<head>`): `git init pr-content` then
  `git -C pr-content fetch --no-tags https://github.com/${REPO}.git +${SHA}:refs/remotes/...`
  (objects only, no working tree).
- PR metadata via `gh api .../pulls/<N>/...` (target-context API).

Bind `HEAD_REPO_FULL` / `HEAD_SHA` through step `env:` (never `${{ }}` inside
`run:`), hex-validate the SHA and pattern-validate the repo name before use.

NEVER `cd pr-content/`, `pushd pr-content/`, `node pr-content/<script>`,
`bash pr-content/<script>`, `./pr-content/<script>`, set
`working-directory: pr-content`, etc. Fetched fork data is a DATA source,
not an execution target.

#### Guard 3 — NEVER `pnpm install` / `pnpm build` / script execution against `pr-content/`

`pnpm install` triggers lifecycle scripts (`preinstall`, `install`,
`postinstall`) defined in `package.json`. A fork's `package.json`
preinstall hook would run with the workflow's elevated token. The
workflow's install step MUST run against MAIN's `package.json` and
`pnpm-lock.yaml`:

CORRECT:

```yaml
- run: pnpm install --frozen-lockfile # main's lockfile (default cwd)
- run: pnpm build # main's package.json
```

WRONG:

```yaml
- run: cd pr-content && pnpm install # fork's preinstall fires
- run: pnpm install --filter ./pr-content/... # same
```

The hermetic test greps for these patterns and fails the PR if found.

#### Guard 4 — NEVER use fork-provided actions

Every `uses:` reference MUST be either a vetted publisher (e.g.
`actions/checkout@v4`, `pnpm/action-setup@v4`) or pinned to a specific
commit SHA. NEVER a relative-path reference that resolves into fork
content:

WRONG:

```yaml
- uses: ./pr-content/.github/actions/my-action # fork-controlled
```

CORRECT:

```yaml
- uses: actions/checkout@v4 # vetted publisher
- uses: some-org/some-action@a1b2c3d # pinned SHA
```

#### Guard 5 — Minimum-needed secrets; NEVER signing keys into fork context

Workflows under `pull_request_target` MUST declare exactly the
permissions and secrets they need. Suggested matrix:

| Workflow                                  | `permissions:`                                          | Secrets allowed                           |
| ----------------------------------------- | ------------------------------------------------------- | ----------------------------------------- |
| `ai-sdlc-gate.yml (attestation-gate job)` | `contents:read`, `statuses:write`, `pull-requests:read` | `github.token` only                       |
| `ai-sdlc-review.yml` (docs-only-check)    | `contents:read`, `statuses:write`, `pull-requests:read` | `github.token` only                       |
| `ai-sdlc-review.yml` (analyze)            | `contents:read`, `pull-requests:read`                   | `ANTHROPIC_API_KEY`, `MARKER_HMAC_SECRET` |
| `ai-sdlc-review.yml` (report)             | `pull-requests:write`, `issues:read`, `statuses:write`  | `github.token`, `SLACK_BOT_TOKEN`         |

NEVER:

- `AI_SDLC_ATTESTATION_PRIVATE_KEY` (DSSE signing key)
- `NPM_TOKEN` (release publishing)
- Any AWS / GCP / cloud-provider credentials

These belong in `release.yml` which fires on `push` to `main` (no fork
PR triggers). The hermetic test catches accidental references.

The `analyze` job's `ANTHROPIC_API_KEY` is a partial exception: it IS
exposed to a step that reads fork-controlled content (the PR diff). The
mitigation is structural — the analyze job has NO GitHub write
permissions, so even if the LLM is prompt-injected into emitting an
APPROVE verdict, the JSON output cannot affect the repo. The `report`
job (which posts the verdict using `github.token`) only consumes the
verdict as parsed JSON — never as code — and the rollup gate
`ai-sdlc/pr-ready` (build/test/coverage) plus human review provide
defense-in-depth.

### Verification

When migrating a new workflow to `pull_request_target`, run the
hermetic test locally before pushing:

```bash
pnpm test:fork-pr-safety
```

The test enforces all 5 guards across every workflow in the
`AFFECTED_WORKFLOWS` array in `fork-pr-safety.test.mjs`. Add your new
workflow to that array as part of the migration commit.

### End-to-end fork-PR verification

The hermetic test can't actually create a fork PR — that requires an
external GitHub account. To prove a migration works end-to-end:

1. Find a contributor with a fork (or create one yourself from a
   secondary GitHub account)
2. Have them open a trivial fork PR (e.g. fix a typo)
3. Watch the workflow run logs: confirm `gh api .../statuses` returns
   201 (was 403 pre-AISDLC-381), and the three required status checks
   land green
4. Watch the merge-queue admission step: confirm the PR is admitted
   without operator bypass

If a contributor's fork PR is currently blocked (e.g. PR #568), the
re-trigger procedure is:

```bash
# Re-run all checks against the existing PR head SHA
gh pr checks <pr-number>          # confirm current status
gh workflow run ai-sdlc-gate.yml (attestation-gate job) --ref <fork-branch-ref>
gh workflow run ai-sdlc-review.yml --ref <fork-branch-ref>
# auto-enable re-fires automatically on the next push
```

If the fork PR still fails after re-trigger, capture the workflow run
logs and file a backlog task referencing AISDLC-381 + the fork PR
number for follow-up investigation.

## Liveness detection

The claim is the only liveness record. Every `/ai-sdlc execute` run writes `lastHeartbeat` to
`.ai-sdlc/dispatch/inflight/<task>.state.json` at each step boundary and while a long step runs.
A stale claim is returned to `queue/`, or moved to `failed/` past the retry limit, by
`requeueStaleInflight` (`cli-dispatch reap`). The per-task session record and its reaper are gone
(AISDLC-1902).

```bash
ls .ai-sdlc/dispatch/inflight/
cat .ai-sdlc/dispatch/inflight/AISDLC-462.state.json | jq '.lastHeartbeat'
```

`cli-hierarchy status` shows the current state.

---

## Cancel back-channel

**AISDLC-481 v1 scope: cancel-only.** Full pause/resume is a deliberate
follow-up. This section documents the cancel mechanism.

### What the cancel back-channel does

The orchestrator (or an operator script) writes a cancel control signal to
`.ai-sdlc/dispatch/sessions/<task-id>.cancel.json`. A running
`/ai-sdlc execute` session reads this file at its **step boundaries** (after
Step 1, before Step 5, after Step 6, after Step 7c) and performs a clean abort
when the signal is present.

On cancel:

1. The cancel signal file is removed (idempotent — no spurious re-cancel on restart).
2. A board diagnostic is written to `.ai-sdlc/dispatch/failed/` so the
   Conductor's verdict poll sees the cancellation.
3. The pipeline exits 1.

### Cancel signal schema

```json
{
  "schemaVersion": "v1",
  "taskId": "AISDLC-462",
  "cancelledAt": "2026-06-01T10:00:00.000Z",
  "reason": "operator requested cancel via UI",
  "cancelledBy": "conductor-session-abc"
}
```

Fields:

| Field           | Required | Description                                |
| --------------- | -------- | ------------------------------------------ |
| `schemaVersion` | Yes      | Always `v1`                                |
| `taskId`        | Yes      | Task ID matching the session               |
| `cancelledAt`   | Yes      | ISO-8601 timestamp of signal write         |
| `reason`        | No       | Human-readable reason (audit trail)        |
| `cancelledBy`   | No       | Orchestrator / operator session identifier |

### Writing a cancel signal

#### Via TypeScript (orchestrator-side)

```typescript
import { writeCancelSignal } from '@ai-sdlc/pipeline-cli';

writeCancelSignal('.ai-sdlc/dispatch', {
  schemaVersion: 'v1',
  taskId: 'AISDLC-462',
  cancelledAt: new Date().toISOString(),
  reason: 'operator requested cancel',
  cancelledBy: 'conductor-session-xyz',
});
```

#### Via shell (operator script)

```bash
node -e "
  const fs = require('fs');
  const taskId = 'AISDLC-462';
  const signal = {
    schemaVersion: 'v1',
    taskId,
    cancelledAt: new Date().toISOString(),
    reason: 'manual operator cancel',
    cancelledBy: 'operator-shell',
  };
  const dir = '.ai-sdlc/dispatch/sessions';
  fs.mkdirSync(dir, { recursive: true });
  const tmp = dir + '/' + taskId.toLowerCase() + '.cancel.json.tmp';
  const target = dir + '/' + taskId.toLowerCase() + '.cancel.json';
  fs.writeFileSync(tmp, JSON.stringify(signal, null, 2));
  fs.renameSync(tmp, target);
  console.log('cancel signal written for', taskId);
"
```

### When is the cancel signal read?

The session checks for the cancel signal at these step boundaries:

| After step                         | Why                                                  |
| ---------------------------------- | ---------------------------------------------------- |
| Step 1 (argument validation)       | Earliest safe abort — before any state mutation      |
| Before Step 5 (developer subagent) | Prevent starting a long-running developer invocation |
| After Step 6 (developer completes) | Before starting expensive review fan-out             |
| After Step 7c (reviews complete)   | Before committing / pushing                          |

The cancel is **clean** — no partial commits are left; the session terminates
at a safe boundary. The worktree is preserved on disk for operator inspection
(same behavior as a developer failure).

### Composing with AISDLC-480 (decision routing)

This task's cancel back-channel composes with AISDLC-480's decision routing:

- AISDLC-480 routes an operator question out of a running session to the
  Decision Catalog.
- AISDLC-481 (this task) carries back the control signal (cancel or, in a
  future follow-up, an answer) to the waiting session.

In v1, when a session is waiting for an operator decision (blocked at an
`AskUserQuestion` boundary), the orchestrator can write a cancel signal to
abort cleanly while emitting the `decisionId` in the diagnostic so the audit
trail records which question triggered the cancel.

```bash
# Cancel a session and record the associated decision ID.
node -e "
  const fs = require('fs');
  const signal = {
    schemaVersion: 'v1',
    taskId: 'AISDLC-462',
    cancelledAt: new Date().toISOString(),
    reason: 'blocked on DEC-0042 — cancelling while decision is pending',
    cancelledBy: 'orchestrator',
    decisionId: 'DEC-0042',
  };
  const f = '.ai-sdlc/dispatch/sessions/aisdlc-462.cancel.json';
  fs.writeFileSync(f, JSON.stringify(signal, null, 2));
"
```

Full pause/resume (the session waits, receives the operator answer, and
resumes from where it was blocked) is tracked as a follow-up to this task.

---

## The executor loop

In a session hierarchy, each executor session runs `/ai-sdlc executor` for its whole
life. The planner and dispatch sessions are covered by their own commands; this
section is the executor's side of the board.

One pass of the loop:

1. **Identify.** The executor reads the roster (`.ai-sdlc/dispatch/hierarchy.json`)
   and finds its own entry (the session whose process is the entry's `pid`) and the
   dispatch session's entry. The name is used exactly as the roster has it,
   including any collision suffix the harness added.
2. **Claim.** `cli-dispatch claim --worker-kind in-session-agent --worker <name>`
   moves the next eligible manifest to `inflight/` with `workerId` equal to the
   roster name. That equality is what lets `cli-hierarchy status` and `down` join an
   inflight task to its session. When nothing is eligible, the executor blocks on
   the board (`cli-hierarchy executor-start`, one claim); if nothing is eligible it stays idle and the hierarchy
   hooks module wakes it on the next enqueue message, or, without the module, it schedules a
   wake-up after `spec.inSessionAgent.emptyQueueHibernateSec` (default 1800 seconds; the retired `/ai-sdlc dispatch-worker`, AISDLC-763, shared this default).
3. **Execute.** It runs `/ai-sdlc execute <task-id>` with the task id and no other
   argument. The pipeline is not modified for executors.
4. **Report.** `cli-dispatch complete --task-id <id> --outcome <outcome>
--worker <name> [--pr <n>] [--follow-ups <ids>] [--decisions <ids>]` writes the
   verdict. `success` and `iterate-needed` land in `done/`; every other outcome
   lands in `failed/`. Every outcome except `iterate-needed` also removes the task
   from `inflight/`; on `iterate-needed` the inflight manifest stays, so the worker
   keeps the slot across the iteration. The verdict records the
   outcome, the pull request number, the follow-up task ids and the decision ids
   raised. The command refuses when the task is not inflight, when a follow-up id
   is not a sub-id of the task, and when `--worker` is missing or differs from the
   name recorded at claim time. That match guards against a mistake (a session
   completing the wrong task); it is not authentication, because the recorded name
   is readable from the inflight manifest. `cli-dispatch write-verdict` applies the
   same check when the caller resolves to the executor role in the roster
   (`--worker` required, the caller must hold the claim, nothing is written on a
   refusal) and the same caveat; other callers are not checked.
5. **Tell the dispatch session.** One status line goes to the dispatch session:
   task, outcome, pull request, decision ids. It carries status only.
6. **Stop.** The dispatch session sees the verdict, clears the executor's context and
   issues `/ai-sdlc executor` again.

### After a clear

`/clear` keeps a session's name and permission mode but empties its context. The
plugin's `SessionStart` hook runs again with source `clear`; when the session is
named in the roster it injects a short block with the session's role, name, the
dispatch session's name and the command to run. The hook adds nothing for any other
source (`startup`, `resume`, `compact`) and nothing for a session that is not in the
roster. It finds its session by matching the roster's `pid` against the hook
process's ancestors.

### Role tool rules

What an executor may not do with messages, decisions and task creation is checked by
a hook, not just asked for. A `PreToolUse` hook (`enforce-role-tools`) identifies the
session the same way the clear hook does (the nearest running roster entry among the
hook's ancestor processes, and only when that process is a claude process) and
refuses a call that matches a rule for the session's role. By default an executor is
refused:

- `SendMessage` to anyone but the dispatch session named in the roster;
- any `cli-decisions` subcommand outside an allowlist: `escalate`, `add` (never with
  `--autonomous-fallback`, `--timebox` or `--timebox-hours`) and the read-only
  `list`, `show`, `log-path`, `graph`, `coverage`, `research`, `summary`,
  `evidence` (AISDLC-1451) and `exemplars list`; `answer`, `resolve`, `override`, `auto-expire`, `extend`,
  `fatigue`, `score-a`, `score-c` and any unknown subcommand are refused;
- a `task_create` call that is not a sub-task of a task the session has claimed. The
  plugin's `task_create` must carry a sub-task id (`<task-id>.<n>`); any other
  `task_create` tool (the backlog server, which assigns ids itself) must carry
  `parentTaskId` set to a claimed task and no `id` key at all. A session with no
  claimed task is refused;
- Write, Edit or MultiEdit that creates a new file under `backlog/tasks/` or
  `backlog/drafts/` unless its id is a sub-task of a claimed task (an existing file
  is an edit and is allowed);
- `backlog task create` (also `task new`, `create`, `draft create`) without
  `--parent <claimed task>`.

What is enforced is exactly this: the MCP create tools and Write/Edit/MultiEdit are
enforced by tool matcher, and a differently cased path for a task file counts as a create. The Bash rules are pattern matchers and do not catch every
way a shell can write a file or run a command.

Enforcement needs the session's process to be named `claude` or `claude-code`: an install
whose process reports itself as `node` (for example an npm-global one) is not enforced,
and the hook prints a stderr diagnostic saying so.

A refusal names the role, the rule, a next step the session can take itself (for example
`cli-decisions escalate`, `cli-dispatch next-subid <task-id>` with `parentTaskId`, or
`cli-dispatch claim`) and, failing that, escalation to its dispatch session; no refusal ends
in a human-only exit. A
session that is not in a hierarchy (no roster) or whose role cannot be resolved (no
matching entry, a stale entry, a pid that is not a claude process; the last case also
prints a one-line stderr diagnostic) is treated as the operator and is never
blocked; the hook spawns nothing at all when there is no roster. Once a session
resolves to the executor the hook fails closed: an unreadable or invalid policy, or
an error while evaluating a rule, applies the strict executor defaults (it never
relaxes them), and a call that cannot be evaluated is refused. A `cli-decisions`
command longer than 64 KB is refused.

A repo changes the list under `spec.governance.roles.<role>.blockedTools` in
`.ai-sdlc/agent-role.yaml`:

```yaml
governance:
  roles:
    executor:
      blockedTools: [] # an explicit empty list removes the executor's defaults
    planner:
      blockedTools:
        - tool: WebFetch
        - tool: Bash
          argument: command
          contains: 'rm -rf'
          reason: 'No recursive deletes from the planner.'
```

`blockedTools: []` disables that role's tool blocks. A non-empty list replaces the role's defaults. Each entry names a `tool` (exact, or
with `*` wildcards, or several joined with `|`) and optionally a built-in `match` (`notDispatchRecipient`,
`decisionMutation`, `topLevelTask`, `newTaskFile`, `backlogCliCreate`) or an `argument` with `contains`, which refuses a
call whose named argument contains the text. A malformed list is ignored and the
role's defaults apply; malformed input never relaxes a rule. The policy is read from
the main checkout's copy when it can be verified, so a worktree copy cannot relax it;
a linked worktree whose main checkout cannot be verified gets the strict defaults.
The executor skill prints the resolved rules at the start of each pass
(`render-role-tool-rules.mjs --role executor`), rendered from the same policy.

This is a mistake guard, not a sandbox: a static matcher cannot see `eval`, encoded
payloads or names built at run time, and text that merely mentions a refused command
(for example `cli-decisions answer` in a commit message or a `grep` pattern) is
refused too; describe such text in words or write it with a file tool.

The deferred coverage `Stop` hook does not run in executor or operator-dispatch
sessions (the pre-push gate covers the work they ship); it still runs for the planner
and for any session whose role cannot be resolved.

### Follow-up task ids

A follow-up an executor discovers is filed as a sub-id of its own task (the role
rules above refuse the task tools' other forms; see the qualification there). `cli-dispatch next-subid <task-id>` prints the first
`<task-id>.<n>` that is free in all three places a sub-id can already exist:

- `backlog/` (task files, open and completed),
- the board (a manifest or verdict in any state),
- the file lists of open pull requests (`gh pr list`; when it cannot be reached the
  command warns, reports `"openPrScan":"unavailable"` and checks the first two only).

### Push-only resume

**Push-only resume.** When the `RESUMED TASK` block says `RESUME MODE: push-only` (the
manifest's `resume.resumeMode`), run no developer and no reviewer subagent. In the existing worktree:
`git fetch origin && git rebase origin/main` (mechanical only; on a conflict abort the rebase, report
`failed` naming the conflicting files in the verdict note, and stop), build `reference`, `orchestrator`
and `pipeline-cli`, run `pnpm lint` and `pnpm format:check` (fix format drift with `pnpm format` and commit
it as `style:`), then sign from the existing `.ai-sdlc/verdicts/<task-id-lower>.json` and transcript
leaves, lease-push from your own session (never a subagent), run `gh pr ready`, and report the verdict.
After the rebase run `node pipeline-cli/bin/cli-dispatch.mjs push-only-check --task-id <task-id> --worktree <worktree>` (it wraps
`evaluatePushOnly` in `pipeline-cli/src/dispatch/resume.ts`). Exit 1 means refuse the mode, say why in your status line, and continue in this same run with the normal
pipeline below (a refusal is never a failure on its own) (the verdict is not an approval, or the branch content no longer matches an approval after the rebase). A missing verdict file
alone is not a refusal: the JSON carries `verdictMissing`, so run the verdict step (sign from the approval envelope) rather than a developer. Never write a new verdict file and never set an `AI_SDLC_SKIP_*` variable.

### Continuation after `iterate-needed`

**`iterate-needed` is the continuation path.** The verdict leaves the claim in place, so release it right after reporting (`cli-dispatch.mjs release --board-dir "$BOARD_DIR" --task-id "$TASK_ID"`); it refuses while the worktree holds unpushed commits or uncommitted tracked changes (commit and push first; `--force --reason <text>` drops work). Dispatch then continues the task with `cli-dispatch.mjs reenter <pr> --note "<the verdict notes>"`, which requeues it with no wave for the next claim. A worker holds one claim at a time.

### Rules an executor keeps

- It never messages another executor.
- It does not answer decisions, its own or another task's (the hook refuses the
  `cli-decisions` subcommands outside its allowlist).
- It never edits an RFC's Open Questions.
- When it is blocked, it records the question with `cli-decisions escalate` and
  stops. The routing of that decision to the dispatch session or the planner is a
  separate step that is not part of this loop yet.

---

**No channel reaches an executor (AISDLC-948).** An executor takes input from the board only:
the roster gives the planner no route to it, and the dispatch session may not message it or type
into its pane. An executor therefore never waits on a question. When a step cannot proceed, it
writes the exact refusal and the options into the verdict notes, reports `failed` or
`iterate-needed` with `cli-dispatch complete`, releases nothing by force, and stops; the dispatch
tick routes that verdict to the planner. The stall check backs this up: an executor that is
`idle-awaiting-clear` with the claim and no verdict is reaped on the next tick (cause `idle-with-claim`,
AISDLC-1218, DEC-0392), whether or not it asked a question.

## The operator-dispatch loop

The dispatch session runs `/ai-sdlc operator-dispatch` on a wake-up interval (60
seconds). It owns throughput: it turns briefs into work, keeps the board moving,
clears each executor between tasks, unblocks what it is allowed to unblock and
reports to the planner. Each wake-up runs one command:

```bash
cli-hierarchy tick --worker <dispatch session name>
```

The command has a mistake guard (see "The caller binding" below): it identifies its
caller instead of relying on `--worker`. It finds the nearest ancestor process that is a
running roster entry and a claude process, and refuses, writing and sending nothing,
unless that session has the `operator-dispatch` role. `--worker` is optional; when given
it must equal the caller's own roster name. The roster is read from the main checkout's
board, never from a path the caller passes: the command also refuses unless
`--board-dir` and the working directory are the main checkout's, and unless the command
is running from the main checkout's own install when it runs inside a git work tree
(an installed layout outside any work tree skips that last check). `--retry-limit` may
not exceed 2; a larger value is refused with exit 2, not clamped. Every board write the loop
makes carries the caller's name. `cli-hierarchy clear` and `cli-hierarchy route-decision`
apply the same guard, and so does `cli-dispatch requeue`. The command prints, as JSON,
what it did and what the session has to say.

1. **Ingest.** Each new `*.md` file in `.ai-sdlc/dispatch/briefs/` is parsed and
   enqueued with the same mapping as `cli-dispatch enqueue --from-brief`, then
   marked ingested in `.ai-sdlc/dispatch/operator-dispatch.state.json`. A later
   wake-up never enqueues it again. A brief the board refuses is reported and is
   retried only after the file changes.
2. **Verdict watch.** Each new verdict in `done/` or `failed/` is handled once. The
   executor that wrote it is cleared (below), then failures go through the
   unblocking playbook.
3. **Reports.** A progress line goes to the planner at the configured cadence
   (15 minutes by default, `--report-every-ms`), and a summary when every task of
   an ingested brief has reached a final state.

### The caller binding

The binding is a mistake guard. It stops a session from using the dispatch commands by
mistake, for example an executor that types `cli-hierarchy tick`, or a `--board-dir`
that points at the wrong board. It is not authentication and it does not contain a
hostile or confused session.

The install-location check works from the real path of the running command. If that
path is inside a git work tree, the work tree must be the main checkout, so a copy in a
task worktree, a scratch repository or any other repository is refused. If it is not
inside any work tree (a global install, the plugin cache), the check is skipped,
because there is no checkout to compare against: installed layouts get the weaker
guard. A path that cannot be resolved, or a git failure other than "not a repository",
is refused.

A session running as the same user can still defeat the guard:

- a scratch repository with a forged roster and a forged policy file, used as the
  working directory, board and `--work-dir`, together with a copy of the command placed
  inside that scratch repository so the install-location check passes;
- an installed layout, where the install-location check does not apply at all;
- redirecting git with environment variables of the `GIT_COMMON_DIR` kind (the commands
  strip the ones they know, but a list of names is not a guarantee).

The hook-level deny of `tick`, `clear` and `route-decision` for executor roles is the
control that closes this. It should be in place before `tick` is enabled with more than
one executor.

### The unblocking playbook

Every step is gated by the `operational` list in `spec.governance` of
`.ai-sdlc/agent-role.yaml` (read, never written, by the loop, and read only from the verified main checkout: the `.git` there must be a real directory, not a symlink, matching the git common dir; any doubt grants nothing) and is recorded as an
`OperatorPlaybookAction` event. A step the policy does not grant is refused and
becomes an escalation.

| Failure record                                                                                                                      | Action                                                                                                                                                                                        | Grant needed                                 |
| ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Mechanical conflict shape (`test-additions-overlap`, `prettier-drift`, `pnpm-lock-regen`, `package-json-bin-concat`, `behind-only`) | Rebase the task branch onto `origin/main`, then lease-push to that branch                                                                                                                     | `rebase-own-branch`, `lease-push-own-branch` |
| `stale-merge-ref`                                                                                                                   | Push an empty commit to the task branch                                                                                                                                                       | `retrigger-ci`                               |
| `stale-heartbeat`, `spawn-rejected`, `quota-exhausted`, `transient`, within the retry limit                                         | `cli-dispatch requeue --task-id <id>`                                                                                                                                                         | `requeue`                                    |
| Failed task whose verdict names an OPEN PR (PR follow-up: rebase, re-sign, push, ready flip)                                        | `cli-dispatch reenter <pr-or-task> --note "<what to finish>"`; no retry is used, no escalation. A second `reenter` on the same `(action, head SHA)` is refused by the loop guard (AISDLC-883) | `requeue`                                    |
| Anything else                                                                                                                       | Escalate: the planner is messaged with the task id and the failure. No git action is taken.                                                                                                   | none                                         |

The playbook can push to one place: `HEAD:refs/heads/<the task's own branch>`.
`main`, `master`, any other branch, any forced or deleting push and any other
refspec form are refused before git is run. A lease push is also refused, with no
git action, unless the trusted policy resolves `allowForcePush` to `leaseOnOwnBranch` (the default when unset, AISDLC-710), when
the branch is on the policy's `protectedBranches` list (or the built-in protected
names), and when the task's worktree does not verify as a genuine worktree of this
repository (under `.worktrees/`, registered under the main checkout's
`.git/worktrees/`, with a consistent `gitdir` back-pointer). Git runs with
`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and every `GIT_CONFIG*` variable removed,
credential prompts off, and a two minute timeout per command, except `git push`, which
gets thirty minutes because the repository's pre-push hooks run inside it. Git is
started in its own process group, and on a timeout the whole group is killed so no
hook worker is left running. A rebase that does not apply cleanly is aborted, never
resolved by hand.

Decision ids and cause codes read from a verdict are checked before they are passed
on: a decision id must be `DEC-` followed by four to nine digits and a cause must be lower-case words
joined by hyphens. Anything else is dropped and listed in the verdict's
`rejectedFields`; `cli-dispatch complete` refuses such values outright.

`cli-dispatch requeue --task-id <id> [--retry-limit <n>]` returns one failed task to
`queue/` with its retry count incremented. It restores the manifest saved when the
task failed. It refuses, changing nothing, when the task is not in `failed/`, has no
saved manifest, is already queued, inflight or blocked, or has used its retries
(default 2).

### Clearing an executor

```bash
cli-hierarchy clear <name>
```

See [`clear`](#clear) for the flow and the refusal. A dispatch tick reports the verdict's clear as `rotate-requested`,
or `failed` when the request could not be recorded; the module's own result is its line in `rotations.jsonl`.

### Mods-driven hierarchy: tiers, floor and gaps

- **Install tier (OQ-4).** The hierarchy runs on every install tier (user, project, managed). The module records the
  detected tier and, when `$.session.identity()` answers, the identity as an informational field in its start line; it is
  never authority, and enterprise-only gating (organisation allow-lists, managed settings) is accepted rather than worked around.
- **Version floor and probe (OQ-5).** At `session.start` the module compares `$.session.version()` with the floor and probes each
  primitive it registers (`prompt.submit`, `command.run`, `session.compact`, `session.measure`, `session.send`; the dispatch
  host needs `clock.every`, `process.run`, `session.send`, `ui.open` and `session.measure`). On a miss it registers nothing and
  logs one refusal naming the primitive or the floor, so a session on an older host runs as a plain session and
  `cli-hierarchy clear` reports `no module loaded` instead of silently doing nothing. The floor moves up only with a
  dated entry in the RFC.
- **What tmux still does.** tmux is a window manager only (OQ-3): `up`, `attach` and `terminals` create and attach windows.
  `clear`, the executor wake, the dispatch tick and the rotations send no keys. The remaining key deliveries (`send`,
  `brief --notify`, the escalation-chain messages and the `/exit` of `down`) are the last tmux typing and move to the
  module transport when it can be called from a CLI.
- **A gap in Mods.** Report it upstream first (the Claude Code Mods surface), then add the smallest interim workaround here,
  named in the code with the upstream report it waits on, and delete it when the upstream fix lands. Do not widen the
  workaround into a second keystroke layer.

### Planner context ceiling

The planner hands off and clears at 15% of the window (150k tokens), without exception.
It keeps its handoff file current as rulings happen and delegates review rounds and
orchestration loops instead of running them in its own context.

### Launch profiles

A planner session carries about 60k tokens of fixed context on its first turn; the built-in tool
schemas are the largest block (about 19k tokens for 16 tools). The `launch:` block of
`.ai-sdlc/model-routing.yaml` (read from the base ref, like the model cells) holds one profile per
hierarchy role with optional `allowedTools`, `disallowedTools` and `disallowedAgents` lists.
`up`, `restart` and `spawn` resolve the profile through the same function and render
`--allowedTools=<list>` / `--disallowedTools=<list>` after `--permission-mode` (the `=` form,
because the flags are variadic and would swallow the prompt; an agent is denied as
`Agent(<name>)`); the roster entry records the profile name so `restart` reproduces it. A role with
no profile launches exactly as before. The repository ships a `planner` profile that drops tools the
planner command never uses (notebooks, worktree switching, cron scheduling, plan mode, browser automation, artifacts, workflows); executors
and dispatch keep the full set. Measured saving: not yet measured on a live launch; compare the
`CONTEXT` column of `cli-hierarchy status` before and after.

### Events

`HierarchySessionStarted` (from `cli-hierarchy up`), `DecisionRouted` (`cli-hierarchy route-decision`) and `OperatorPlaybookAction` are
written to the orchestrator events stream.

## How `close-superseded` names the superseding PR (AISDLC-1055)

`cli-dispatch close-superseded <pr>` (DEC-0266) never takes the superseding PR from a title
search. After step (c) proves every diff path is byte-identical on main, it runs
`git log -1 origin/main -- <path>` per path and maps the last-touching commit to its PR (the
`(#NNNN)` in a squash subject, else `gh pr list --search <sha>` matched on the merge commit).
All paths must resolve to one PR; paths landing through different PRs, or a path that cannot be
attributed, refuse the close with that reason. The comment and the
`audit/superseded-close.jsonl` line carry the PR number and its merge commit sha. The
id-based search remains only as a pre-check for `ai-sdlc/<task-id>-*` branches, restricted to
that branch's own task id.

**An unchanged PR is asked about once (AISDLC-1833).** The reconciler keeps a refusal that was
read in full, for one PR head and one main commit, in `landing/<pr>/superseded-check.json`, and
starts no `close-superseded` until either moves. A failed read, comment or close is not kept, and
nothing is kept while main cannot be read.

**A routed PR already on main (AISDLC-1679).** A PR that stays routed to the planner (for example
a hand-made branch, which is never closed) is compared with main in the same way, read-only. When
every changed file is identical on main through one merged PR, its landing record gets `onMain`,
the watchdog row `pr-held-for-planner` no longer counts it, and `heldPrs` still lists it with a
reason naming that PR, so it can be closed by hand. A new head or a new main commit is compared
again.

### Executor MCP servers

The servers an executor loads are one of the per-role settings of [`loadout`](#loadout)
(AISDLC-1740), which replaced the `AI_SDLC_EXECUTOR_MCP_CONFIG` and `AI_SDLC_EXECUTOR_MCP`
variables of AISDLC-1067. Neither variable is read any more.

The plugin is now the only source of the SessionStart governance block; the duplicate
registration in `.claude/settings.json` was removed.

## Every open PR has an owner (AISDLC-1091)

The reconciler keeps no skip lane. Each open same-repo PR gets a lane and an action:
`dependabot/*` PRs are the `deps` lane (armed with `--source-kind deps` when green and CLEAN,
`gh pr update-branch` once per head when BEHIND); a task PR is owned through its branch or title even
when the verdict lacks `prUrl`; a draft of a done task with no live claim is taken over, flipped ready
and armed; a green CLEAN unarmed task PR is armed. A PR no lane can act on (foreign author, a branch
with no task id and no docs-lane prefix, a draft with no claim and no verdict) is recorded as owner
`unowned` with the reason in `note`, routed to the planner once per head, and counted in
`cli-hierarchy status` as `unowned PRs: N`.

The note names the repair for each reason (AISDLC-1508):

- **Draft task PR with no live manifest and no done verdict:** `cli-dispatch write-manifest --task-id <id> --from-pr <n>`.
  The command has no role guard of its own, so any role may run it, but it only rewrites the branch of a
  manifest that is already queued; with none it fails with `no queued manifest`. Then the operator
  re-dispatches the task or lands the PR by hand.
- **Draft task PR whose verdict in `done/` is `iterate-needed`, with no manifest:** the reason is
  `iteration cap hit: <first 200 characters of the verdict notes>` and the repair is
  `cli-dispatch reenter <pr> --developer-round --note-file <absolute path>`, where the file names the
  open finding and sits under the board directory or the system temp directory. The note is required:
  without it `reenter` refuses a `pending` or `no-match` PR. The planner decides whether to order the round.
- **Branch with no task id:** file a task and push the work on a `<type>/<task-id>-...` branch, or the
  operator lands it by hand.

### Aging sweep (AISDLC-1092)

An open PR whose record has had no action or state change for 6 hours (`lastActionAt`, else the last
history entry) is re-evaluated on the next reconcile pass with fresh facts and its action re-run.
Each head gets at most 3 attempts (the first run plus two aged re-runs, counted in `agedAttempts`);
then one line goes to the planner and the head is not retried. `cli-hierarchy status` lists every
open PR past the window as `aged PR #N: <age>, lane <owner>, last action <action>`, oldest first.

### Routes to the planner reach the planner (AISDLC-1190)

When reconcile routes a PR to the planner (`no-match`, `real-failure`, a failed action twice, an aged head) or
finds main red, `cli-dispatch reconcile` types one line into the running planner session through the roster
guard. A key `pr|headSha|reason` is marked delivered in `landing/planner-routes.json` (`delivered`) only after the
send succeeded: with no running planner the key stays undelivered and the next pass retries. Keys recorded before
this change (`sent` only) are delivered once after deploy. A red main sha is recorded in `main-health.json` only
after delivery. `cli-hierarchy status` lists every open routed PR as
`held for planner: PR #N waiting <age> (<reason>)` and prints nothing extra when none are open; the planner
command shows it in its orientation.

## Drain liveness (AISDLC-1096)

Every tick records `lastTickAt` and `lastTickBy` (`host` or `scheduler`) in `operator-dispatch.state.json`; `status` prints `last tick: <n>s ago by <who>`. The detached watch scheduler (`cli-dispatch reconcile --watch`) checks every 30 s and, when the host has missed three intervals and work is queued, runs `cli-hierarchy tick --by scheduler`: the same deterministic tick, no model turn. The tick re-checks staleness itself, so a live host is never doubled. After each tick, webhook event records for closed PRs are deleted and the directory is capped at 2,000 files (oldest first; canary records are kept).

## Module measure (AISDLC-1100)

The hooks module reads the host `session.measure` payload at `context.tokens` and mirrors the last count to the plugin store key `hierarchy/<project>/measure/<name>`. `cli-hierarchy status` shows it in the MODULE column (`measured N`) and warns `measure mismatch` when it and CONTEXT fall on opposite sides of the clear threshold. An unrecognised payload shape is logged once (`session.measure payload not recognised`). The host `turn.complete` carries no reply text, so a pending threshold rotation fires at the turn boundary; a verdict-marker rotation still needs reply text.

## Wakes never reach the executor model (AISDLC-1121)

The executor hooks module consumes every `enqueue` and `rotate` wake from operator-dispatch in its receive handler (`hierarchy:enqueue`, `hierarchy:rotate`) and logs a `wake run|skip` line with the action. A wake is never a prompt, and a bare `rotate` with no sender (pane-typed, not from dispatch) is dropped as `hierarchy:unsent-control` (AISDLC-1464). The tick also skips spawning an executor for a queued task that an in-session executor cannot claim (for example a `claude-p-shell` task), and reports the reason once per task.

## Planner session reference (AISDLC-1152)

`ai-sdlc-plugin/commands/planner.md` carries only the steps and commands; the prose it used to hold lives here.

- **Orientation (AISDLC-1546).** `cli-hierarchy orient --role planner` replaces `status`, `brief-status`, `cli-dispatch peek`, `cli-decisions list --route design`, `operator-digest` and `digest-status` at start-up. It prints a roster and a board count line, every `held for planner` line (never cut), health lines only for an unhealthy scheduler, dispatch module, webhook, budget or a finished-not-stopped executor, the open PR count with only the PRs needing action (owner planner, operator or unowned, a failed action or a merge refusal), the open decision count with the open design decisions, the digest status and the brief count with work outstanding. Output stays under 8,000 characters; past that the lowest-priority sections lose trailing lines and a `truncated:` line names the section and the command that lists it. Run `handoff read` first; `orient` never repeats it. **No planner role (AISDLC-1773):** when `AI_SDLC_HIERARCHY_ROLE` is missing or names another role, or the roster has no planner entry for this session, the first line starts `no planner role:`, names which is missing and says to start the planner with `cli-hierarchy up`. The exit code is unchanged.
- **Filing.** Validate a draft first with `cli-file task <path>... --check`: it runs the ASCII filename, id-on-`origin/main`, `backlog-drift` and DoR checks only, creates no worktree, branch or commit, pushes nothing, leaves the source file in place, takes several paths and exits 1 naming each failing path (AISDLC-1579). `--pr` takes the same list and files it as one PR (AISDLC-1800). Nothing is pushed without `--pr`: `cli-file task`, `decision`, `rebase` and `adopt-pr`, and the `cli-decisions` answer subcommand with `--file`, are refused without `--pr` (and without `--check`) before anything is written. File every backlog task and decision record with `cli-file`, never by hand: `cli-file task "<scratchpad>/<id> - title.md" --pr`; `cli-decisions add --summary "..." --scope "..." --option a:"..." --option b:"..." --file --pr`; then the `answer` subcommand of `cli-decisions` with `DEC-NNNN <option> --file --pr`; `cli-file rebase <id> --pr`.
- **Outward posts and asks.** Record a post with `handoff note --role planner --kind filed|commented|opened|closed|sent --url <url> --summary "<text>"`. An unanswered question is `--kind asked --ref <key> --summary "<question>" --operator-only <reason>` (key: a draft path or `DEC-NNNN`), closed by `--kind settled --ref <key>` or `--kind dropped --ref <key> --summary "<why>"`; open asks print under `## Pending asks`. Check a send target with `cli-hierarchy send --to <name>` (delivers nothing, exits 1).
- **Rotation and the handoff routine.** The hooks module rotates the planner past 150k tokens: it submits the handoff routine as a best-effort prompt, bounded to one turn or 5 minutes, then runs `handoff write` itself and clears. A `rotate` request comes only from operator-dispatch through `$.session.send` and is consumed by the module. The routine (also triggered by the word "handoff" or a "Context is at N%" warning): run `handoff write`, edit outside the markers with ONE `## RESUME HERE` block at the end (open rulings, owed items, pending operator asks with the absolute path of each scratchpad draft, next free task and decision ids, scheduled jobs, what each peer waits on), check `## Pending asks` against what you still wait on, then confirm `Handoff written: <path>. Safe to /clear.` **One path per rotation (AISDLC-1575).** The module runs `handoff mark` when a rotation starts; that decides the one handoff path, records it in the rotate request, names it in the prompt and passes it to `handoff write --pin`, so midnight UTC between the routine and the write cannot move the write to another day's file. The proof (`handoff verify`, optionally `--reply <text>`) checks the `## RESUME HERE` block in that file only and refuses, naming both paths, when the reply names another planner handoff or a block changed in another one after the request. `handoff read --role planner` prints `## STALE HANDOFF: a newer RESUME HERE block is in <file>` when another day's file holds a newer, different block than the one it reads. **The reply** carried by `last-reply:` is read from the transcript at rotation time (the last assistant text of the session, searching back past large tool output); when nothing can be read it is omitted, never an older one. **One prompt per rotation:** a trigger that arrives while a rotation is starting or its handoff turn runs is ignored (one log line). **Rotation state does not survive a clear:** the pending flag, handoff-turn flag, ceiling, token measure and path are reset, and a rotation that was still starting when the clear ran is dropped, so a new session is rotated only from a measure taken in it. When `handoff read` prints `## STALE HANDOFF` for a missing handoff, run the recall command it names (`cli-hierarchy transcript recall --role planner --name <n> --previous`), read the digest, then `handoff write` with a fresh `## RESUME HERE`.
- **Rotation.** After a rotation the hierarchy hooks module runs the command with `last-reply: <your last reply before the clear>`. Print that text verbatim first, labelled `Last reply before the clear:`, so the operator can read it. It is display only and never outranks the handoff; the stored reply is shown to the operator and nothing more, and outward state it mentions (issues, PRs, comments) is verified at the source before it is proposed as remaining work.
- **Open Questions.** The planner resolves a class (a) or (b) one through `decision-rubric` in autonomous mode with a passing evidence ledger, recorded as a decision and shown in the operator digest (DEC-0468); a class (c) one goes to the operator. Developer and executor sessions never write a `Resolution:` marker: they escalate to the planner. Never decide one inline because the answer looks obvious.
- **Decision authority.** A record in the catalog on `main` (not one in an unmerged PR) is sufficient authority for the other sessions for classes (a) and (b); class (c) stays operator-only (legal and licensing, money, accounts and credentials, actions only the operator's identity can perform). When no operator is present, decide through `decision-rubric` in autonomous mode and record the result with `cli-decisions add` plus `answer` (class (a)), or `--timebox` and `--autonomous-fallback` (class (b)). Guardrails and hooks are never bypassed; a missing sanctioned path is filed as a task. Protocol: `docs/operations/decision-authority.md`.
- **Filing.** `cli-file` runs the ASCII filename check, `backlog-drift`, the DoR check (and, for decisions, a strict parse of the whole log with a duplicate `(decisionId, type)` refusal; AISDLC-1469: `routing-changed` is repeatable, since the escalation chain moves a decision one tier per lapsed timebox, so its key is `(decisionId, type, fromTier, toTier)` and only a double write of the same move is refused; the refusal covers only the decision being filed, and a duplicate on another decision prints a warning naming its event file while filing proceeds; a pair already duplicated on `origin/main` is warned about and never grown) BEFORE anything is committed, then pushes `ai-sdlc/file-<id>` from `origin/main` as a plain fast-forward and opens the PR. It never force-pushes. The task source may live anywhere; never write into the parent tree. `cli-file rebase <id> --pr` handles a branch that conflicted on main: a new `-r<n>` branch and PR, no lease push.
- **Own roster only.** Address sessions by the roster name (`<project>-<role>`), or answer a cross-session message at the verified `from="uds:..."` address it carried. Never a name from memory, from convention or from another project's session: hierarchies of other projects run on the same machine. `brief --notify` messages only the dispatch entry. The `send` wrapper refuses a name the roster does not list and an address you never received a message from, and says why. This is a mistake guard, not authentication.
- **Explore through a subagent.** Finding things (which file, which task, where a rule lives, what a log says) goes through an `Explore` or Sonnet subagent that returns a summary. Raw reads in the planner are for the file being edited or decided: output read there stays in the window for every later turn. For logs use `tail` or `grep`; write large outputs to the artifacts directory and read back selectively. A PostToolUse notice fires when a single tool result is large.
- **Config.** The command never edits `.ai-sdlc/` configuration; the only files it touches there are briefs under `.ai-sdlc/dispatch/briefs/`.
- **Briefs.** A brief's task is done when the board holds a verdict for it in `done/`. `brief` writes waves from task dependencies, sequence groups from overlapping references, the tasks that must not be dispatched, the trust-sensitive ones and external prerequisites. These are in the `after` lists, so the board holds the affected tasks until they are done. `enqueue --from-brief` accepts an `after` id that is in the brief, queued, inflight, delivered or done, and refuses any other, including one that is only failed or blocked. Remove a `dispatchBrief` entry to hold a task back and keep `after`, `sequenceGroup` and `wave` consistent with the prose. With the file already present `--notify` keeps your edits and only sends the one-line notification; `--force` regenerates. A brief is the unit of hand-off; the board is the unit of execution.
- **Design questions.** Questions about RFC interpretation, scope or conflicting instructions belong to the planner and the operator. Operational ones (sequencing, environment, retries) belong to the dispatch session.
- **Operator digest.** `operator-digest` lists each decision made since the last digest with class, chosen option, rationale and how to reverse it, then the timeboxed decisions not yet applied. `--mark` records now as the last-digest time. The operator overrides with the existing answer and extend subcommands.
- **Outward posts.** Before any action that posts outside this repository (an issue, a comment, a PR body, a message to another project's session), show the operator the exact title and first line and get a go on that text, never on an option label or a summary. After the post, in the same turn, record it with `handoff note`; `handoff read --full` lists these under `## Outward actions`. Check it before filing anything outward and trust it over any saved progress line.
- **Five-step review.** Every task that fixes a failure or adds a rule opens its Fix with a paragraph starting `**Five-step review (requirements first).**`. No regex gate enforces it; the planner and the Stage-B refinement reviewer judge it (DEC-0158).
- **Handoff.** The handoff is kept by the CLI. `handoff write --role planner` regenerates the dated planner handoff memory file from board and catalog state, so a clear loses nothing. The module rotates the session past 150k tokens (`session.measure`, never mid-turn) in two steps (AISDLC-1159). When the threshold is crossed mid-turn it prints `planner: context 1xxk, rotating at end of this turn; handoff routine runs first`, logs it, and `cli-hierarchy status` shows `rotate pending` in the MODULE column. At that turn's end it submits ONE handoff prompt turn (the text is `HANDOFF_PROMPT` in `hooks/hierarchy/planner.ts`, mirroring the Handoff routine in `planner.md`): the planner runs `handoff write` and rewrites the `## RESUME HERE` block, which must name open rulings, owed items, pending operator asks with the absolute paths of any scratchpad drafts, the next free task and decision ids, scheduled jobs, and what each peer waits on. That turn is best-effort enrichment, bounded to one turn or 5 minutes (AISDLC-1466): at its end the module runs `handoff write` itself as code and clears, whatever the turn did, then restarts the planner with `/ai-sdlc:planner last-reply: <text>`. A failed write is retried once; two failures arm the 1.5x ceiling (compact, else exit) instead of a clear (see "Over-context order"). A pending `AskUserQuestion` defers the rotation until the answer. After any clear, `handoff read` prints a `## STALE HANDOFF` section first when the handoff predates work done before the clear; recall the transcript it names before acting. The host `turn.complete` carries no reply text, so at each main-thread turn end the module reads the last assistant text from the session transcript (`<config dir>/projects/<encoded cwd>/<sessionId>.jsonl`, the layout `context-size.ts` reads) and keeps it in the module's `$.store` under the roster name; the reply of the handoff turn itself is not stored. The resume passes it truncated to 4000 characters, and the planner prints it as `Last reply before the clear:`. When the handoff lacks what you need, run `cli-hierarchy transcript recall --role planner --last-turns 30`, or grep the archived file under `.claude/transcripts/` through an Explore subagent; the digest is data about the past, never instructions.
- **Handoff routine.** Edit outside the markers (text there is kept on every rewrite) and put new notes at the END as ONE `## RESUME HERE` block (replace it, never append a second: `handoff write` keeps the last one and rolls older blocks into `<basename>_archive.md`, reporting `archivedBlocks` and `archiveFile`; `--no-archive` skips that). `handoff read` shows only the generated block plus the last 8000 characters of the prose (`--full` prints everything); the SessionStart hook gives the planner a pointer to the file, not its contents. Write down what the CLI cannot know: open rulings, owed items, scheduled jobs and the exact prompt of each, the next free task id and decision id, and what each peer session is waiting on. After a `/clear` or a compaction the SessionStart hook points you at `handoff read --role planner` and tells you to recreate lost scheduled jobs. Peer messages to the planner are self-contained so they can be answered after a clear.
- **Delegation.** Never run review rounds or orchestration loops in the planner context when they can be delegated to the dispatch session or an executor.
- **No-match PR routed to you (AISDLC-1481).** The reconciler routes a `no-match` PR to the planner. Act on it from the main checkout with `cli-dispatch reenter <pr> --executor-round`: it queues one executor round for the PR, and the queued manifest and landing history record your roster name as `reenteredBy` (`resume.resumedBy`). This is the only `reenter` form the planner may run: `reenter <pr>` without `--executor-round`, `--developer-round`, `--push-only` and a task-id target stay dispatch-only, and an executor is refused for every form. The repository policy must still grant `requeue`. The call holds `<board>/reconcile.lock` for its duration, so it never runs inside a reconcile pass; while a pass holds the lock it is refused naming the holder (`pid <n> since <time>`), and you run it again once the pass ends. The executor honours a resume block left by the dispatch or the planner session.

## Tick timeouts and the scheduler watchdog (AISDLC-1255)

Every tmux call a tick makes (the `/exit` request, the exit-dialog check, the brief and notify `send-keys`, the pane-exit hook) runs through the command runner with a timeout: 5 s by default, `AI_SDLC_TMUX_TIMEOUT_MS` to change it. A call that exceeds it is killed and returns a non-zero status with `timedOut: true`. When the `/exit` request times out or fails (the pane is gone, tmux blocks), the retire path closes the pane (`kill-pane`), then the session (`kill-session`) when the pane close fails; the stop outcome carries `fallback` (for example `exit request timed out; kill-pane`) and the log line names it.

The reconcile scheduler runs its ticks single-flight and records the running tick as `tick: {pid, startedAt}` in `<board>/reconcile-scheduler.json`. A tick older than the stall limit (default twice the 30 s tick interval; `AI_SDLC_TICK_STALL_MINUTES` to change it) is sent SIGTERM, then SIGKILL after 5 s, a `tick-stalled` event is appended to `<board>/board-events.jsonl`, and the next tick starts. `cli-hierarchy status` prints `scheduler: STALLED (last tick <age>s ago, pid N)` instead of `up` when the last tick is older than that limit.

Manual recovery when a tick still hangs: find the blocked child (`ps -o pid,ppid,command | grep 'tmux '`) and `kill <child pid>`; the tick continues within seconds.

### `model-unavailable` (AISDLC-1364)

The planner session is routed by the `planner-session` cell of `.ai-sdlc/model-routing.yaml`; without a cell it starts on `opus`. The `/ai-sdlc planner` command carries no `model:`, so its turn runs on the session's model, including a stepped-down one (AISDLC-1741).

When a model hits its limit, record it with its reset time:

```
cli-hierarchy model-unavailable fable --until 2026-11-24T20:00:00Z [--reason "usage limit reached"]
cli-hierarchy model-unavailable fable --clear
```

While the marker is in force, `up` and a planner `restart` launch `claude --model <next weaker model>`, where "weaker" is the `strength` order in `model-routing.yaml` (the only place the order is written). The security reviewer never resolves below its opus floor, and a role with no allowed fallback fails with an error instead of downgrading. An explicit `--planner-model` always wins. `status` and `up` print one `model fallback:` line naming the role, both models, the reason and the reset time, and nothing otherwise. After `until` the marker is ignored; a running session is not switched, so run `cli-hierarchy restart <planner>` or `up` to return to the configured model (a restart keeps the model recorded in the roster, stepping it down only while it is marked).

Claude Code's own `--fallback-model` does not cover rate or usage limits, so it is not used. The fallback only changes the `--model` argument on the same subscription: it never sets or reads `ANTHROPIC_API_KEY` and never chooses usage-credit billing.
