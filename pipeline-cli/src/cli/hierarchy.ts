/**
 * `cli-hierarchy` — start, inspect and stop the session hierarchy.
 *
 * Subcommands:
 *
 *   - `up [--executors <n>] [--planner-model <m>] [--dispatch-model <m>]
 *     [--executor-model <m>] [--no-planner] [--attach] [--no-vscode-tasks]` — start the planner, the
 *     dispatch session and up to five executors, each in its own detached tmux
 *     session named after the agent, and write the roster. Idempotent.
 *   - `status [--json] [--ids]` — the roster with each session's live state, whether a
 *     client is attached, and the board's inflight task.
 *   - `stall-notice [--minutes <n>]` — one notification and one digest line when queued work has
 *     not moved for n minutes (default 45); never relaunches or messages a session.
 *   - `attach <name>` — show one agent in this terminal (`switch-client` inside
 *     tmux, `attach-session` outside).
 *   - `terminals --vscode [--out <dir>] [--force] [--print]` — generate a VS Code
 *     `tasks.json` that opens one terminal per agent.
 *   - `brief --tasks <id,...> | --rfc <RFC-NNNN> [--out <path>] [--force] [--notify]` —
 *     write a dispatch brief from task metadata and optionally tell the dispatch
 *     session about it.
 *   - `brief-status [--all]` — print each unfinished brief on the board with its done and total
 *     task counts; `--all` includes the finished ones.
 *   - `down [--role <name-or-role>]` — end sessions, return their inflight
 *     manifests to `queue/`, close their windows, update the roster.
 *   - `restart <name>|--all [--after-task] [--wait <sec>]` — stop and start one session (an
 *     executor, dispatch or the planner) or dispatch plus every executor, replacing its roster
 *     entry; an executor holding a task is refused unless `--after-task`.
 *   - `register <executor>` — re-record an executor restarted by hand under a new pid, after
 *     checking its tmux pane and process.
 *   - `executor-start` — an executor's identity, repository check and one claim
 *     in one call; prints `{taskId|null, ...}`.
 *   - `clear <name>` — record a rotate request; the dispatch module delivers `rotate` through
 *     `$.session.send` and the session's hooks module writes the handoff and clears (AISDLC-1465).
 *     Types nothing into any pane.
 *   - `tick [--worker <dispatch-name>] [--report-every-ms <n>]
 *     [--retry-limit <n>] [--work-dir <path>]` — one wake-up of the dispatch
 *     loop: ingest briefs, handle new verdicts (clear, unblocking playbook),
 *     and print the escalations and reports to send, as JSON.
 *   - `check-repo` — exit 0 only when the working directory is in the repository that
 *     owns this roster's board; otherwise print why and exit 1.
 *   - `handoff write|read --role <planner|operator-dispatch|executor> [--name <n>]` — write
 *     (from board and catalog state) or read (regenerating when stale) a session's handoff file.
 *     `handoff mark|verify --since <iso>|unproven` (AISDLC-1448): record a rotation's RESUME
 *     baseline, prove the handoff was written since (exit 0 proven, 1 not), log an unproven one.
 *   - `send --to <name> --text <message>` — message a roster session; refused with the reason when
 *     `to` is not listed in this project's roster (AISDLC-1036).
 *   - `playbook --task <id> --action <step>` — run one named playbook step (AISDLC-918).
 *   - `gh-usage report [--since 7d] [--ledger <file-or-dir,...>] [--json]` — per-token GitHub
 *     usage from the gh call ledger and CI quota snapshots (AISDLC-1439).
 *   - `timings [--since 7d] [--top <n>] [--json]` — p50, p95 and max per command, gate and wait,
 *     and the slowest spans, from the local timings file (AISDLC-1414).
 *   - `route-decision --decision-id <id> --route operational|design --to <name>`
 *     — record that a decision was routed to a tier.
 *
 * All subcommands accept `--board-dir <path>` (default `.ai-sdlc/dispatch`).
 *
 * `clear`, `tick`, `restart`, `register`, `playbook` and `route-decision` are dispatch-session commands
 * (`restart` also accepts the planner). A mistake
 * guard keeps other sessions from running them by accident: it finds the calling
 * session from the process tree and the roster and refuses unless that is the running
 * dispatch session. A `--worker` value is only compared with that result. The guard is
 * not authentication; a session running as the same user can defeat it.
 */

import { formatHeldPrs, listHeldPrs } from '../hierarchy/held-prs.js';
import { describeHolder, inspectVerifySlots } from '../runtime/verify-slots.js';
import {
  formatSlowSpans,
  formatTimingsReport,
  readSpans,
  recentSlowSpans,
  slowSpanMs,
  timingsFiles,
  timingsReport,
} from '../telemetry/timings.js';
import { fetchClosedUnmergedPrs } from '../kpi/closed-unmerged.js';
import { executorCap, resolveExecutorsMax } from '../hierarchy/executor-cap.js';
import { parseHoldUntil, setHoldUntil } from '../hierarchy/hold-until.js';
import { prHold } from '../hierarchy/pr-hold.js';
import { PR_HOLD_LABEL } from '../governance/merge-if-eligible.js';
import { clearScaleCeiling, writeScaleCeiling } from '../hierarchy/scale.js';
import {
  ghCallsPath,
  ledgerQuota,
  parseQuotaFloor,
  readGhCallsTail,
} from '../hierarchy/gh-calls.js';
import { useGhReadCacheDir } from '../hierarchy/gh-read-cache.js';
import {
  formatGhUsageReport,
  ghUsageReport,
  parseSince,
  readLedgers,
} from '../hierarchy/gh-usage.js';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { launchUsageIngestDetached } from '../usage/launch.js';
import os from 'node:os';
import path from 'node:path';
import { pipelineCliBin } from '../bin-dir.js';
import { fileURLToPath } from 'node:url';
import { hotfixTaskId, hotfixTaskMarkdown } from '../hierarchy/canary.js';
import { runLoopCanaryCommand } from '../hierarchy/loop-canary-run.js';
import process from 'node:process';

import { promoteExpiredDecisions } from '../decisions/escalation-chain.js';
import { isDecisionCatalogEnabled } from '../decisions/feature-flag.js';
import { notifyChannel, runDigestProducer } from '../decisions/digest-delivery.js';
import { nextDecisionIdDurable } from '../decisions/remote-persist.js';
import { persistBoardDecisionLog, retryDecisionSync } from '../hierarchy/decision-sync.js';
import { runCapabilityLiveness } from '../orchestrator/capability-liveness.js';
import {
  archiveFailedVerdict,
  collectVerdicts,
  DEFAULT_BOARD_DIR,
  peekQueueOrder,
  repoRootOfBoard,
  TASK_ID_RE,
  writeVerdict,
} from '../dispatch/board.js';
import { sanitizeVerdict } from '../dispatch/verdict-fields.js';
import { enqueueTasks, type EnqueueEntry } from '../dispatch/enqueue.js';
import { completedTaskIdsOnMain } from '../dispatch/retire-landed.js';
import { requeueFailed } from '../dispatch/requeue.js';
import {
  backupDirFor,
  formatBoardBackupStatus,
  launchBoardBackupDetached,
} from '../dispatch/board-recovery.js';
import { now as clockNow } from '../clock.js';
import { mainCheckoutRoot } from '../hierarchy/trusted-root.js';
import { runDemo, type DemoDeps } from '../hierarchy/demo.js';
import {
  createPlannerNotifier,
  plannerSocketAddress,
  socketExists,
} from '../hierarchy/planner-notify.js';
import { heldPlannerRouteCount, listLanding } from '../hierarchy/reconcile.js';
import { formatOrientation } from '../hierarchy/orient.js';
import { rowFromRecord } from '../hierarchy/pr-rows.js';
import { isSettledLifecycle, listDecisions } from '../decisions/projection.js';
import { digestReviewLine } from '../decisions/digest-delivery.js';
import { notifyEscalation, writeEscalationFile } from '../hierarchy/escalation-file.js';
import {
  boardDirProblem,
  formatWatchdogStatus,
  hasOpenWatchdogGap,
  boundWatchdogReport,
  readWatchdogReport,
  runWatchdogLocked,
} from '../hierarchy/watchdog.js';
import { createRepairActuators } from '../hierarchy/watchdog-actuators.js';
import {
  createComponentActuators,
  runComponentRestarts,
  type ComponentActuators,
  type ComponentReaders,
} from '../hierarchy/watchdog-restarts.js';
import {
  controlServiceStatus,
  formatControlServiceStatus,
  installControlServiceJob,
  removeControlServiceJob,
  type ServiceJobOptions,
  registerCurrentProject,
} from '../hierarchy/control-service-job.js';
import { watchdogJobInstalled, watchdogStaleLine } from '../hierarchy/watchdog-job.js';
import { formatChannelStatus, sendChannel, sendNotice } from '../hierarchy/watchdog-channel.js';
import {
  fetchUsage,
  overrideBudget,
  readKeychainToken,
  readUsage,
  recordUsage,
  type UsageDeps,
} from '../hierarchy/budget.js';
import { correctManifestBranch } from '../dispatch/resume.js';
import { DEFAULT_REQUEUE_RETRY_LIMIT } from '../dispatch/session-reaper.js';
import { DECISION_ID_RE } from '../dispatch/verdict-fields.js';
import { resolveGovernanceFromYaml } from '../governance/merge-if-eligible.js';
import {
  attachTmuxSession,
  checkDispatchCaller,
  checkOwnWorktreeForOperator,
  briefHandoffView,
  handoffPath,
  readHandoff as readGeneratedHandoff,
  writeHandoff,
  noteLedger,
  createGitRunner,
  createStreamEmitter,
  type HierarchyEvent,
  createSystemIdentity,
  executorStart,
  hierarchyPaneExited,
  hierarchySpawn,
  reapOrphanExecutorSessions,
  executorSessionGone,
  resolveCaller,
  createSystemRunner,
  createTmuxBriefSender,
  generateBrief,
  briefStatus,
  formatBriefStatus,
  notifyDispatch,
  type BriefSender,
  formatKept,
  formatStatus,
  hasStuckViolation,
  hierarchyAttach,
  hierarchyDown,
  hierarchyRegister,
  hierarchyRestart,
  hierarchyRestartAll,
  writeRestartRequest,
  hierarchyStatus,
  hierarchyTerminals,
  loadOperationalPolicy,
  markPrReady,
  markReadyAfterCodeql,
  codeqlRunsOnPullRequests,
  buildStuckPrDecision,
  fileStuckPrDecision,
  resolveStuckTimeboxHours,
  desktopNotice,
  createLander,
  landEligiblePrs,
  readMergeAuthors,
  type LandReport,
  checkRepoMatch,
  readRosterChecked,
  readReceivedSenders,
  pruneReceivedLog,
  checkSendTarget,
  defaultResolveDeps,
  DeadAddressError,
  noDeliveryPathMessage,
  resolveDeliveryTarget,
  readSessionRegistry,
  readRotateRequests,
  settleMessageRequests,
  writeRotateRequest,
  type SocketSender,
  rosterProject,
  readParentHead,
  runDispatchTick,
  hostTickStale,
  paneHasLiveNextStep,
  findOpenPrNumber,
  paneInfo,
  fetchHumanAttentionPrs,
  runPlaybook,
  NAMED_STEPS,
  type PlaybookDeps,
  type RepairFinishDeps,
  runStallNotice,
  DEFAULT_STALL_NOTICE_MINUTES,
  SAFE_SESSION_NAME,
  systemResourceSnapshot,
  managedSettingsFile,
  type AsyncCommandRunner,
  type CommandRunner,
  type DispatchCallerInputs,
  type ForcePushMode,
  type GitRunner,
  type HierarchyDeps,
  type HierarchyRole,
  type IdentityDeps,
  type OperationalPolicy,
  webhookDown,
  webhookServe,
  webhookUp,
  webhookStatus,
  webhookPersistence,
  webhookGate,
  webhookHealth,
  parseFeed,
  trackPrActivity,
  catalogWebhookEscalation,
  makeWebhookRepair,
  stallChannelNotifier,
  formatWebhookStatus,
  recallTranscript,
  resolveTranscriptSource,
  appendRotationLog,
  checkHandoffProof,
  newerResumeElsewhere,
  escalateUnprovenRotation,
  markRotation,
  pendingOperatorQuestion,
  readRotateRequest,
  recordDyingTranscript,
} from '../hierarchy/index.js';
import { executorLooksBusy } from '../hierarchy/idle-executor.js';
import { listInflight } from '../hierarchy/inflight.js';
import {
  readStaleRecord,
  recallPrevious,
  recordHandoffWritten,
  renderStaleSection,
  staleHandoffForRead,
} from '../hierarchy/stale-handoff.js';
import { loadPrLifecycleConfig } from '../hierarchy/pr-lifecycle-config.js';
import {
  formatScheduledRestartStatus,
  installScheduledRestart,
  readLastScheduledRun,
  recordScheduledRun,
  removeScheduledRestart,
  showScheduledRestart,
} from '../hierarchy/scheduled-restart.js';
import { createSnapshotRunner, readRefusalReason } from '../hierarchy/pr-snapshot.js';
import { down, hold, restart, resume, up } from '../hierarchy/seam.js';
import type { RestartAllResult } from '../hierarchy/restart.js';
import { clearModelMarker, writeModelMarker } from '../routing/model-unavailable.js';
import { defaultRunner } from '../runtime/exec.js';
import { createTickTimer, runningTickStep } from '../hierarchy/tick-log.js';
import {
  closeStaleTickFiles,
  recordTickFailure,
  recordTickRecovered,
  type TickFailureCause,
} from '../hierarchy/tick-failures.js';
import { runParentUpkeep, type ParentUpkeepResult } from '../steps/00-parent-upkeep.js';
import { sweepDue, sweepMergedWorktrees } from '../steps/00-sweep.js';
import { prepareWorktreeForReuse } from '../steps/worktree-reuse.js';
import { refreshDiskReport } from '../hierarchy/disk-report.js';
import {
  dispatchTriageIfDue,
  gitignoreFixTask,
  runWorktreeTriage,
  triageDir,
} from '../hierarchy/worktree-triage.js';
import { createSocketSender } from '../hierarchy/send.js';
import { PluginScriptsNotFoundError, resolvePluginScriptsDir } from './next-step.js';
import {
  fileTurnBudgetDecision,
  hasOpenTurnBudgetDecision,
  loadDispatchTicks,
  reviewTurnBudget,
  type TurnBudgetDeps,
} from '../hierarchy/turn-budget.js';
import { resolveArtifactsDir } from '../routing/artifacts-dir.js';
import { loadUsageConfig } from '../usage/usage-config.js';
import { findTaskFileRelative } from '../dor/dispatch-readiness.js';
import { parseArgv, resolveBaseSha } from './dispatch.js';
import { DEFAULT_HARNESS_BINARY } from '../harness-defaults.js';

const USAGE = `Usage: cli-hierarchy <command> [options]

Commands:
  up         Start the planner and dispatch session (no executors by default), one tmux session each
  status     Show the roster with live state, attached clients and inflight tasks
  attach     Show one agent in this terminal: attach <name>
  terminals  Generate editor terminal tasks, one per agent (terminals --vscode)
  brief      Generate a dispatch brief (waves, sequence groups) from task metadata
  orient     One budgeted orientation for a role: orient --role planner
  brief-status  Show each unfinished brief's done and total task counts (--all includes finished ones)
  sweep-worktrees  Remove merged, closed, no-PR and stale worktrees (branches are never deleted); --dry-run lists only
  triage-worktrees Archive and remove kept worktrees holding only residue; route real work to the planner
  down       Stop sessions and return their inflight manifests to the queue
  clear      Empty an executor's context between tasks and restart its loop
  model-unavailable  Mark a model unusable until a time so the planner steps down (model-unavailable <model> --until <ISO> [--reason <t>] | <model> --clear)
  restart    Stop and start one session or all of them, updating the roster (restart <name>|--all)
  scheduled-restart  The OS job that runs restart --all on a schedule: scheduled-restart install|remove|show
  register   Re-record an executor whose process was restarted by hand (register <executor>)
  stall-notice  Alert once when queued work has not moved for N minutes (no relaunch, no model)
  webhook    Local GitHub webhook receiver: webhook up|down|status (needs AI_SDLC_WEBHOOK_SECRET)
  hold       Pause claims and relaunches, never reporting (--reason <text>); planner or operator only
  pr-hold    Keep one PR from being armed or merged (pr-hold <pr> --reason <text> [--until <date>] | <pr> --clear); planner or operator only
  scale      Set or clear the runtime executor ceiling (scale --max <n> --reason <text> | --clear); tightens only
  resume     Lift the hold set by hold (resume --budget: override the budget pacer for the window)
  canary     Drive a synthetic task through claim, verdict, clear and re-claim: canary run --no-pr
  usage      Sample the account usage windows into usage.json (never prints the token)
  gh-usage   Per-token GitHub calls/h, lowest quota and rate-limit errors (gh-usage report [--since 7d] [--ledger <paths>] [--json])
  timings    p50, p95 and max per command, pre-push gate and wait, plus the slowest spans (timings [--since 7d] [--top <n>] [--json])
  tick       One wake-up of the dispatch loop (ingest, verdict watch, playbook, reports)
  tick-failure  Record a failed tick in the one open record (tick-failure --cause <json>); the dispatch module calls it
  close-tick-files  Mark old unanswered TICK-* escalation files answered when the latest tick succeeded
  escalation-file  Write a board file for the planner: failure record, log tail, PR check summary
  route-decision  Record that a decision was routed to a tier
  demo       Regenerate the terminal demo clip from a scenario: demo [run|cut|render]
  playbook   Run one named playbook step for one task (playbook --task <id> --action <step>)
  handoff         Write or read a session's handoff file (handoff write|read --role <r>);
                  prove it before a clear (handoff mark|verify --role <r> --since <iso>, exit 1 = unproven)
  transcript      Digest of the turns before a /clear (transcript recall --role <r>)
  send            Message a session listed in this project's roster; refuses any other name
  pane-exited     Record the exit of a spawned executor's pane (run by the tmux hook; pane-exited <session>)
  spawn           Start one ephemeral executor session for one task (spawn <task-id> [--model <m>])
  executor-start  Executor identity, repository check and a blocking claim, as one call
  check-repo      Exit 0 only when the working directory is this roster's repository
  service         The local control service as an operating-system job (service install|remove|status)
  watchdog        Evaluate the hand-off table, write the gap report and make the repairs of the closed catalogue (watchdog run --board-dir <absolute path>)

Options for up:
  --executors <n>          Deprecated: standing executors, 0 to 5 (default 0); dispatch spawns one per task
  --planner-model <m>      Planner model (default: the planner-session cell of model-routing.yaml,
                           stepped down while a model-unavailable marker is active)
  --dispatch-model <m>     Dispatch model (default sonnet)
  --executor-model <m>     Executor model (default sonnet)
  --no-planner             Do not start a planner
  --project <name>         Project the session names are qualified with: <project>-<role>
                           (default the repository basename). Needed, with a distinct
                           value, when sessions with the same role names already run
                           for another project on this machine.
  --attach                 Show the planner (or the dispatch session) when done
  --rebuild                In the ai-sdlc monorepo, rebuild a stale or missing pipeline-cli
                           build before launching (otherwise up refuses and prints the
                           command: pnpm --filter @ai-sdlc/pipeline-cli build)
  --no-module-check        Skip the final check that the dispatch host's hooks module reports
                           loaded within 60 seconds (otherwise up exits 1 when it does not)
  --no-vscode-tasks        Do not regenerate .vscode/tasks.json. By default up rewrites it
                           when it starts a session or the roster changes, but only if the
                           file is absent or carries the "ai-sdlc" generated marker; inside
                           a VS Code terminal it ends by naming the task to run
  --planner-permission-mode <m>
                           Planner permission mode (default bypassPermissions, like the
                           other sessions); pass default for a prompting planner
  --allow-planner-bypass   Deprecated, no effect: every session starts in bypassPermissions
  --node <version>         Node version every session runs under, activated through nvm
                           (default the version in .nvmrc; refuses when it is not installed)

Options for status:
  --json                   Print machine-readable output
  --ids                    List unbriefed and held task ids and every gh caller (default: counts)
  --check                  Exit 1 when a failed verdict has been in no terminal state longer than stuckAfterMinutes

Options for stall-notice:
  --minutes <n>            Minutes without a verdict or heartbeat before alerting (default 45)

Options for webhook:
  --port <n>               Local port, bound to 127.0.0.1. Pinned: it must be free. Unset: scans up to 20 ports from the recorded
                           port or the configured default (8765) and takes the first that binds
  --feed <kind>            What feeds the receiver: gh-forward, tunnel or none (needs the \`gh webhook\`
                           extension and permission to manage hooks on the repository)
  --feed-pid <pid>         Pid of a hand-started forwarder or tunnel to record with --feed
  --feed-agent <label>     launchd label supervising the feed (set by gh-forward install)

Options for attach:
  <name>                   Agent name from the roster (planner, operator-dispatch, executor-alpha, ...)
                           Uses switch-client when TMUX is set, attach-session otherwise.

Options for terminals:
  --vscode                 Write a VS Code tasks.json (the only supported target)
  --out <dir>              Output directory (default ./.vscode)
  --force                  Replace an existing tasks.json
  --print                  Print the JSON to stdout instead of writing a file

Options for brief:
  --tasks <id,...>         Task ids to include
  --rfc <RFC-NNNN>         Include every open task that references the RFC
  --out <path>             Output file (default <board-dir>/briefs/<slug>.md)
  --force                  Replace an existing brief
  --notify                 Message the dispatch session that the brief is ready; an existing
                           brief is kept as edited (use --force to regenerate it)

Options for down:
  --role <name-or-role>    Stop one session by name (executor-beta) or a role (executor)

Usage for clear:
  cli-hierarchy clear <name>
  Asks a planner's or executor's hooks module to rotate (AISDLC-1465): records a rotate request,
  which the dispatch module delivers through $.session.send. The module writes the handoff as code
  and clears with $.command.run, then resumes the role command; every attempt is a line in
  <board>/log/rotations.jsonl. Nothing is typed into a pane. Refusals: a session the roster cannot
  address.

Usage for restart and register (dispatch or planner session for restart; dispatch only for register):
  cli-hierarchy restart <name> [--after-task] [--wait <seconds>] [--force]
  cli-hierarchy restart --all [--include-planner] [--wait <seconds>] [--scheduled]
  cli-hierarchy register <executor>
  restart stops the named session (an executor, operator-dispatch or planner) and starts it
  again with its recorded model, mode and env, then replaces only its roster entry (pid, pane,
  started time); other sessions are not touched and inflight manifests stay on the board.
  Restarting dispatch re-registers the reconcile scheduler and the webhook receiver.
  A busy planner or dispatch session is refused unless --force is given; ask it to rotate with
  cli-hierarchy clear <name> instead. The handoff is written before the stop (AISDLC-1150).
  An executor that holds a claimed task is refused unless --after-task is given, which waits
  (up to --wait seconds, default 1500) for the task boundary first.
  --all restarts dispatch and every idle executor now, and each busy executor at its task
  boundary, as --after-task does; the planner is left alone unless --include-planner is given,
  which restarts it last when it is idle, has no pending operator question and its handoff is
  proven (never forced); otherwise it stays running and is named in skipped.
  register re-records an executor that is already running under a new pid, after checking
  its tmux pane, the ownership marker, the pane's launch environment and a live harness session.
  A mistake guard refuses any other caller (executors never); it is not authentication.

Options for demo:
  run | cut | render       One stage; with none, all three in order, stopping at the first failure
  --scenario <file>        run: the scenario JSON (request, task, decisions, brief, timeoutMinutes, pollSeconds)
  --out <dir>              run and render: output directory; cut: the cut cast file
  --cast <file>            cut and render: the cast to read
  --beats <file>           cut: the beats file written by run

Options for hold:
  --reason <text>          Why the board is held (required); shown by tick and executor-start

Options for pr-hold:
  <pr>                     PR number; adds the ai-sdlc/hold label and comments the reason
  --reason <text>          Why the PR is held (required unless --clear)
  --until <date>           ISO date or date-time the hold is expected to end; stored in the landing record, read by the watchdog; never lifts the label
  --clear                  Remove the label (and the date) so the pipeline may arm and merge the PR again

Options for scale:
  --max <n>                Ceiling on spawned executors; refused above executors.max (env AI_SDLC_EXECUTORS_MAX or <board>/config.json)
  --reason <text>          Why the ceiling is set (required with --max)
  --clear                  Remove the ceiling

Options for resume:
  --budget                 Override the budget pacer for the rest of the current windows (logged)

Options for tick:
  --worker <name>          Optional; when given it must equal the calling session's own roster name
  --report-every-ms <n>    Spacing of progress reports (default 900000)
  --retry-limit <n>        Re-queues allowed per failed task (default 2; a larger value is refused)
  --work-dir <path>        Repository root (default the current directory)
  --by scheduler           Used by the watch scheduler: ticks only when the host missed three intervals

Options for spawn:
  <task-id>                Task the executor serves; its session is ai-sdlc-executor-<task-id-lowercase>.
                           A live session of that name is reported and nothing is created.
  --model <m>              Executor model (default sonnet)

Options for executor-start:
  --wait <sec>             Refused (exit 1) under AI_SDLC_EXECUTOR_TASK, which claims only that task
                           and exits 1 with the reason when it is not claimable. Also refused when
                           this session has no hooks-module heartbeat; a repeat
                           call within 60 s with no new enqueue returns {"taskId":null,"repeat":true}.
  (none)                   Prints the identity line, then one JSON line: {name, project, dispatch,
                           taskId|null, manifest?}. Claims once and does not wait: the hierarchy
                           hooks module wakes an idle executor. Exit 1 when this is not an executor
                           session or the working directory is not the project's repository.

Options for handoff:
  write | read             write regenerates the file from board and catalog state; read
                           returns it, regenerating first when it is missing or stale
  --role <r>               planner, operator-dispatch (or dispatch), or executor
  --name <n>               Session name (default the calling session's roster name, else the role)
  --out <path>             Alternative file location
  --pin <path>             write (planner): the dated handoff path handoff mark recorded for this
                           rotation; midnight UTC cannot move the write to another day's file
  --reply <text>           verify (planner): the session's reply; a handoff path it names other than
                           the rotation's is refused
  --no-archive             write (planner): do not roll older notes blocks into <basename>_archive.md
  note                     append one outward action to the role's ledger (AISDLC-1049):
                           --kind filed|commented|opened|closed|sent --url <url> [--summary <text>]
                           --kind asked --ref <key> --summary <text>   (a pending ask)
                           --kind settled --ref <key>                  (closes it: answered)
                           --kind dropped --ref <key> [--summary <why>] (closes it: not answered)
  --full                   read: print the whole file. Default: the block without outward actions
                           and transcript, one line per open ask key, asks older than 7 days as a
                           count, then the last 8000 chars of prose

Options for transcript:
  recall                   Print a text digest (U/A/T/E lines) of the turns before the last /clear
  --role <r>               planner, operator-dispatch (or dispatch), or executor
  --since-clear            Window between the previous two clear markers (default)
  --last-turns <n>         The last n turns instead
  --previous               The previous transcript a \`## STALE HANDOFF\` notice names (its last turns
                           before the clear or restart; AISDLC-1466); --name <n> picks the session
  --file <path>            An archived copy under .claude/transcripts/ (whole file)
  --max-chars <n>          Output cap (default 12000); the oldest lines are dropped first

Options for send:
  --to <name>              Roster session name, as printed by status (refused when not listed)
  --text <message>         One line to type into that session; plain text, no newline

Options for playbook:
  --task <id>              Task whose failure record the step is run for
  --action <step>          rebase-push, retrigger-ci or requeue; refused when the role lacks the grant
  --worker <name>          Optional; when given it must equal the calling session's own roster name

Options for route-decision:
  --decision-id <id>       Decision Catalog id
  --route <name>           operational or design
  --to <name>              Session name or role that now owns the decision
  --task-id <id>           Task the decision belongs to (optional)
  --worker <name>          Optional; when given it must equal the calling session's own roster name

Common options:
  --board-dir <path>       Dispatch board directory (default ${DEFAULT_BOARD_DIR})
`;

/** Credential, endpoint and clock of the budget pacer; the real ones unless a test replaces them. */
function usageDepsOf(over: Partial<UsageDeps> | undefined, now: () => Date): UsageDeps {
  return {
    readToken: readKeychainToken,
    fetchImpl: (url, init) => fetch(url, init),
    now,
    ...over,
  };
}

/**
 * AISDLC-1592: an executor the host calls idle may still run a long `next-step` (a live process under
 * its pane) or hold a claim with a fresh heartbeat; dispatch must not send it `enqueue` then.
 */
function busyBeyondPane(
  deps: HierarchyDeps,
  entry: { name: string; tmuxSession: string; tmuxWindow: string },
): boolean {
  return executorLooksBusy(entry.name, listInflight(deps.boardDir), {
    hasLiveNextStep: () =>
      paneHasLiveNextStep(
        deps.run,
        paneInfo(deps.run, entry.tmuxSession, entry.tmuxWindow).panePid,
      ),
    now: deps.now,
  });
}

/** Largest handoff text `tick` hands back, in characters. */
const HANDOFF_MAX_CHARS = 8000;

/**
 * Ask a session's hooks module to rotate (AISDLC-1150): record the request so `status` can show its age.
 * AISDLC-1464: nothing is typed into a pane or written to a socket here. The dispatch module reads the
 * request from the tick result and delivers `rotate` with `$.session.send`, which the target's module
 * consumes; the module's own threshold check rotates it when no dispatch module runs.
 * @throws the roster refusal when the name is not addressable.
 */
function requestRotate(deps: HierarchyDeps, name: string): void {
  const { roster } = readRosterChecked(deps.boardDir);
  const check = checkSendTarget(roster.sessions, name);
  if (!check.ok) throw new Error(check.reason);
  // AISDLC-1448: the request carries the RESUME baseline the handoff proof compares against.
  const entry = roster.sessions.find((e) => e.name === name);
  if (entry && entry.role !== 'operator-dispatch') {
    markRotation(entry.role, name, { boardDir: deps.boardDir, now: deps.now });
  } else writeRotateRequest(deps.boardDir, name, deps.now());
}

/** File the one escalation for an unproven rotation, log it and raise a desktop notification (AISDLC-1448). */
function escalateRotation(deps: HierarchyDeps, repoRoot: string, name: string): string {
  const request = readRotateRequest(deps.boardDir, name);
  const entry = readRosterChecked(deps.boardDir).roster.sessions.find((e) => e.name === name);
  const reason =
    request && entry && entry.role !== 'operator-dispatch'
      ? checkHandoffProof(entry.role, name, request.at, { boardDir: deps.boardDir, now: deps.now })
          .reason
      : 'no rotation request is recorded';
  const id = escalateUnprovenRotation(repoRoot, name, reason, deps.now());
  const line = `handoff unproven; not restarting ${name} (${reason}); escalated ${id}`;
  appendRotationLog(deps.boardDir, deps.now(), line);
  try {
    desktopNotice(deps.run, `${name}: ${line}`);
  } catch {
    /* the notification is best effort; the escalation and the planner report carry it */
  }
  return id;
}

/**
 * The dispatch handoff, regenerated from board and catalog state after this tick's changes
 * (so it is never stale), or undefined when it cannot be written.
 */
function dispatchHandoff(deps: HierarchyDeps, name: string): string | undefined {
  try {
    const { content } = writeHandoff({
      role: 'operator-dispatch',
      name,
      boardDir: deps.boardDir,
      now: deps.now,
    });
    return content.length > HANDOFF_MAX_CHARS
      ? `${content.slice(0, HANDOFF_MAX_CHARS)}\n[truncated]`
      : content;
  } catch {
    return undefined;
  }
}

/**
 * Whether this session can clear itself. The clear is typed into a tmux pane, so a session
 * outside tmux cannot do it; it must stop instead of polling with a growing context.
 */
export function selfClearAvailability(env: NodeJS.ProcessEnv): {
  available: boolean;
  reason?: string;
} {
  if (env.TMUX_PANE) return { available: true };
  return {
    available: false,
    reason:
      'TMUX_PANE is unset, so this session cannot clear itself. Start the dispatch session with ' +
      '`cli-hierarchy up` (it runs in tmux). Without tmux, stop after this tick instead of looping.',
  };
}

/** `--role` as a hierarchy role; `dispatch` is an alias of `operator-dispatch`. */
/** `resolveBaseSha` without git's stderr: the canary step reports a missing base itself. */
function quietBaseSha(workDir: string): string {
  for (const ref of ['origin/main', 'HEAD']) {
    const r = spawnSync('git', ['rev-parse', ref], { cwd: workDir, encoding: 'utf-8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  throw new Error('cannot resolve a base commit');
}

function parseRoleFlag(raw: string | undefined): HierarchyRole | null {
  if (raw === 'dispatch') return 'operator-dispatch';
  return raw === 'planner' || raw === 'operator-dispatch' || raw === 'executor' ? raw : null;
}

/** Parse an optional whole-number flag; null (after writing an error) when malformed. */
function intFlag(flags: Record<string, string>, name: string): number | undefined | null {
  const raw = flags[name];
  if (raw === undefined) return undefined;
  if (!/^[0-9]+$/.test(raw)) {
    process.stderr.write(`cli-hierarchy: --${name} must be a whole number (got '${raw}')\n`);
    return null;
  }
  return Number.parseInt(raw, 10);
}

/**
 * AISDLC-1504: the default board is `<main checkout>/.ai-sdlc/dispatch`, whatever the current
 * directory (a subdirectory or a linked worktree). Outside a git checkout it falls back to cwd.
 */
export function defaultBoardDir(cwd: string): string {
  const root = mainCheckoutRoot(cwd);
  return path.resolve(root ?? cwd, DEFAULT_BOARD_DIR);
}

/**
 * AISDLC-1552: sessions start in the project root of the board. A process running outside that project
 * (a launchd job runs in `/`) takes the root as its directory; one inside it (a subdirectory or a
 * linked worktree) keeps its own.
 */
export function projectCwd(cwd: string, boardDir: string | undefined): string {
  const root = boardDir ? repoRootOfBoard(path.resolve(boardDir)) : undefined;
  if (root === undefined) return cwd;
  const rel = path.relative(root, cwd);
  return rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel) ? root : cwd;
}

/** Build the production dependencies. Tests pass overrides instead. */
export function defaultHierarchyDeps(flags: Record<string, string>): HierarchyDeps {
  const cwd = projectCwd(process.cwd(), flags['board-dir']);
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
  const run = createSystemRunner();
  return {
    run,
    boardDir: flags['board-dir'] ? path.resolve(flags['board-dir']) : defaultBoardDir(cwd),
    cwd,
    registryDir: path.join(configDir, 'sessions'),
    settingsFiles: [
      path.join(configDir, 'settings.json'),
      path.join(cwd, '.claude', 'settings.json'),
      path.join(cwd, '.claude', 'settings.local.json'),
      managedSettingsFile(),
    ],
    userSettingsFile: path.join(configDir, 'settings.json'),
    resources: () => systemResourceSnapshot(run),
    env: process.env,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (line) => process.stdout.write(line + '\n'),
    attach: attachTmuxSession,
    claudeBin: DEFAULT_HARNESS_BINARY,
    pollAttempts: 20,
    pollIntervalMs: 500,
    emit: createStreamEmitter(),
  };
}

/** AISDLC-1359: args of the finish verify; the bin is the installed one, not `<repo>/pipeline-cli`. */
export function finishVerifyArgs(headSha: string, baseSha: string): string[] {
  return [pipelineCliBin('cli-attestation.mjs'), 'verify', '--head', headSha, '--base', baseSha];
}

/** AISDLC-1359: options for the tick's usage ingest; the bin is the installed one. */
export function usageIngestOptions(repoRoot: string): { binPath: string; cwd: string } {
  return { binPath: pipelineCliBin('cli-usage.mjs'), cwd: repoRoot };
}

/** AISDLC-1359: the pre-spawn reconcile pass; one warning line when the bin is missing. */
export function reconcileBeforeSpawn(
  run: HierarchyDeps['run'],
  boardDir: string,
  repoRoot: string,
  log: (line: string) => void,
  bin: string = pipelineCliBin('cli-dispatch.mjs'),
): void {
  if (!existsSync(bin)) {
    log(`warning: reconcile skipped, ${bin} is missing`);
    return;
  }
  run(process.execPath, [bin, 'reconcile', '--board-dir', boardDir], { cwd: repoRoot });
}

/**
 * First argument after the subcommand that is neither a `--flag` nor a flag's
 * value (`parseArgv` treats every non-flag token as a value or drops it).
 */
export function firstPositional(argv: readonly string[]): string | undefined {
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i] as string;
    if (token.startsWith('--')) {
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith('--')) i++;
      continue;
    }
    return token;
  }
  return undefined;
}

/** The system-backed dependencies of `cli-hierarchy demo` (AISDLC-1079). */
function createDemoDeps(deps: HierarchyDeps, overrides: Partial<DemoDeps> = {}): DemoDeps {
  const run = createSystemRunner();
  const binDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin');
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  const err = (line: string): void => void process.stderr.write(`${line}\n`);
  return {
    run,
    out,
    err,
    now: () => clockNow().getTime(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    which: (tool) =>
      (process.env['PATH'] ?? '').split(path.delimiter).some((dir) => {
        try {
          accessSync(path.join(dir, tool), constants.X_OK);
          return true;
        } catch {
          return false;
        }
      }),
    idleExecutors: () =>
      hierarchyStatus(deps, { rosterOnly: true }).rows.filter(
        (r) => r.entry.role === 'executor' && r.state === 'idle',
      ).length,
    taskState: (taskId) => {
      const file = findTaskFileRelative(taskId, deps.cwd);
      if (!file) return null;
      const head = readFileSync(path.join(deps.cwd, file), 'utf-8').split('\n---')[0] ?? '';
      return {
        status: /^status:\s*(.+?)\s*$/m.exec(head)?.[1]?.replace(/^['"]|['"]$/g, '') ?? '',
        dispatchable: !/^dispatchable:\s*false\s*$/m.test(head),
      };
    },
    cleanCheckout: (ignore) => {
      const args = ['status', '--porcelain', '--untracked-files=all'];
      if (ignore) {
        const rel = path.relative(deps.cwd, path.resolve(deps.cwd, ignore));
        // A demo output directory inside the checkout must not dirty it on rerun.
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
          args.push('--', '.', `:(exclude)${rel}`);
        }
      }
      return run('git', args, { cwd: deps.cwd }).stdout.trim() === '';
    },
    record: (args) => spawnSync('asciinema', args, { stdio: 'inherit', cwd: deps.cwd }).status ?? 1,
    binDir,
    cwd: deps.cwd,
    media: {
      run: (cmd, args) => {
        const r = run(cmd, args, { cwd: deps.cwd });
        return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      },
      out,
      err,
    },
    ...overrides,
  };
}

/**
 * CLI entry point. Returns the intended exit code. Tests call this with
 * synthetic argv and injected dependencies.
 */
export async function runHierarchyCli(
  argv: readonly string[] = process.argv.slice(2),
  overrides: Partial<HierarchyDeps> = {},
  extras: {
    sendBrief?: BriefSender;
    sendSocket?: SocketSender;
    /** Test seams for the name-to-socket lookup of `send` (AISDLC-1392). */
    procStartOf?: (pid: number) => string | undefined;
    socketExists?: (address: string) => boolean;
    /** Replaces the policy file as the source of the operational grants (tests). */
    operational?: ReadonlySet<string>;
    /** Replaces the policy file as the source of the lease-push rules (tests). */
    lease?: {
      forcePushMode: ForcePushMode;
      protectedBranches: readonly string[];
      ownWorktree: (worktree: string) => string | null;
    };
    /** Replaces the roster and process lookups that identify the calling session (tests). */
    identity?: IdentityDeps;
    /** Replaces only the process lookups; the roster is still read from the trusted board (tests). */
    processLookup?: DispatchCallerInputs['processLookup'];
    /**
     * Replaces the git lookup of the main checkout and its board (tests). When
     * `identity` is injected without this, the board-location check is skipped.
     */
    trustedBoard?: { root: string; boardDir: string } | null;
    /** Replaces the install directory of the running module (tests). */
    installDir?: DispatchCallerInputs['installDir'];
    /** Replaces the git runner the unblocking playbook uses (tests). */
    gitRun?: CommandRunner | AsyncCommandRunner;
    /** Replaces the git lookup `check-repo` uses for the working directory's repository (tests). */
    repoGit?: GitRunner;
    /** Replaces the board enqueue (tests). */
    enqueue?: (entries: EnqueueEntry[]) => string[];
    /** Replaces the attestation verification of a repaired push (tests). */
    verifyAttestation?: RepairFinishDeps['verify'];
    /** Replaces the `gh` runner the mark-ready pass uses (tests). */
    ghRun?: CommandRunner;
    /** Replaces the landing pass of the `land-eligible-prs` action (tests). */
    landEligible?: () => Promise<LandReport>;
    /** Replaces the in-tick reconcile pass (tests). */
    reconcileNow?: () => void | Promise<void>;
    /** Replaces the parent upkeep pass of the tick (tests). */
    parentUpkeep?: () => Promise<ParentUpkeepResult>;
    /** Replaces the per-tick usage ingest launch (tests). */
    usageIngest?: () => void;
    /** Replaces the daily board backup the tick runs (tests). */
    boardBackup?: () => void;
    /** Replaces the capability liveness pass the tick runs (tests). */
    capabilityLiveness?: () => void;
    /** Replaces the operator digest producer the tick runs (tests). */
    operatorDigest?: () => void;
    /** Replaces the platform, the service lookup and the answer probe of `service` (tests). */
    service?: ServiceJobOptions & { probe?: (port: number) => Promise<boolean> };
    /** Replaces the watchdog's machine reads (tests). */
    watchdog?: Omit<NonNullable<Parameters<typeof runWatchdogLocked>[1]>, 'now'>;
    /** Replaces the liveness restarts and their evidence reads (tests). */
    componentRestarts?: { actuators?: ComponentActuators; readers?: ComponentReaders };
    /** Replaces the landed-task read of `origin/main` (tests). */
    completedOnMain?: () => ReadonlyMap<string, string> | undefined;
    /** Replaces the usage endpoint and credential reads (tests). */
    usage?: Partial<UsageDeps>;
    /** Replaces the demo's system dependencies (tests). */
    demo?: Partial<DemoDeps>;
    /** Replaces the ledger, the usage config and the decision log the turn-budget review uses (tests). */
    turnBudget?: Partial<
      Pick<TurnBudgetDeps, 'budget' | 'ticks' | 'hasOpenDecision' | 'fileDecision'>
    >;
  } = {},
): Promise<number> {
  let pluginScriptsWarned = false; // AISDLC-1328: the missing-plugin warning prints once per run
  const { subcommand, flags } = parseArgv(argv);
  if (
    subcommand === '' ||
    subcommand === 'help' ||
    subcommand === '--help' ||
    subcommand === '-h' ||
    flags.help === 'true'
  ) {
    process.stdout.write(USAGE);
    return 0;
  }
  const deps: HierarchyDeps = { ...defaultHierarchyDeps(flags), ...overrides };

  /**
   * The mistake guard: the caller should itself be the dispatch session, and
   * `--worker` is only compared with that result. Runs before anything is read,
   * written or sent. It is not authentication.
   */
  const dispatchCaller = (
    command: string,
    skipCallerIdentity = false,
    allowedRoles?: readonly string[],
  ): ReturnType<typeof checkDispatchCaller> =>
    checkDispatchCaller({
      skipCallerIdentity,
      ...(allowedRoles ? { allowedRoles } : {}),
      label: `cli-hierarchy ${command}`,
      cwd: deps.cwd,
      boardDir: deps.boardDir,
      boardDirDefaulted: flags['board-dir'] === undefined,
      workDir: flags['work-dir'],
      worker: flags.worker,
      identity: extras.identity,
      processLookup: extras.processLookup,
      trustedBoard: extras.trustedBoard,
      installDir: extras.installDir,
    });

  /** Policy, runners and playbook dependencies shared by `tick` and `playbook`. */
  const playbookSetup = (repoRoot: string, worker: string) => {
    let policy: OperationalPolicy | undefined;
    const readPolicy = (): OperationalPolicy =>
      (policy ??= loadOperationalPolicy(repoRoot, deps.cwd));
    const operational = extras.operational ?? readPolicy().operational;
    const lease = extras.lease ?? {
      forcePushMode: readPolicy().forcePushMode,
      protectedBranches: readPolicy().protectedBranches,
      ownWorktree: (worktree: string) => checkOwnWorktreeForOperator(repoRoot, worktree),
    };
    const gitRun = extras.gitRun ?? createGitRunner();
    const emit = deps.emit ?? (() => {});
    const playbookDeps = (retryLimit: number | undefined): PlaybookDeps => ({
      run: gitRun,
      repoRoot,
      operational,
      forcePushMode: lease.forcePushMode,
      protectedBranches: lease.protectedBranches,
      ownWorktree: lease.ownWorktree,
      prepareWorktree: (worktree, id) => prepareWorktreeForReuse(defaultRunner, worktree, id),
      requeue: (id) =>
        requeueFailed(deps.boardDir, id, retryLimit === undefined ? {} : { retryLimit }),
      emit,
      workerId: worker,
      correctBranch: (id, b) => void correctManifestBranch(deps.boardDir, id, b),
      finish: {
        verify:
          extras.verifyAttestation ??
          (({ worktree, headSha, baseSha }) => {
            const r = deps.run('node', finishVerifyArgs(headSha, baseSha), { cwd: worktree });
            const out = r?.stdout ?? '';
            const ok = r?.status === 0 && /^status=valid$/m.test(out);
            const reason = /^reason=(.*)$/m.exec(out)?.[1] ?? (r?.stderr ?? '').split('\n')[0];
            return { ok, ...(ok ? {} : { reason: reason || 'verifier failed' }) };
          }),
        markReady: (pr) => markPrReady(extras.ghRun ?? deps.run, repoRoot, pr),
        deliver: (delivered) => {
          archiveFailedVerdict(deps.boardDir, delivered.taskId, deps.now());
          writeVerdict(deps.boardDir, delivered);
        },
        now: deps.now,
      },
    });
    return { operational, emit, playbookDeps };
  };

  try {
    switch (subcommand) {
      case 'up': {
        const result = await up(deps, {
          executors: flags.executors ?? '0',
          ...(flags['planner-model'] === undefined ? {} : { plannerModel: flags['planner-model'] }),
          dispatchModel: flags['dispatch-model'] ?? 'sonnet',
          executorModel: flags['executor-model'] ?? 'sonnet',
          noPlanner: flags['no-planner'] === 'true',
          attach: flags.attach === 'true',
          ...(flags.project === undefined
            ? {}
            : { project: flags.project === 'true' ? '' : flags.project }),
          ...(flags['planner-permission-mode'] === undefined
            ? {}
            : { plannerPermissionMode: flags['planner-permission-mode'] }),
          allowPlannerBypass: flags['allow-planner-bypass'] === 'true',
          ...(flags.node === undefined ? {} : { node: flags.node === 'true' ? '' : flags.node }),
          vscodeTasks: flags['no-vscode-tasks'] !== 'true',
          rebuild: flags.rebuild === 'true',
          verifyModule: flags['no-module-check'] !== 'true',
        });
        return result.attachExitCode ?? 0;
      }
      case 'model-unavailable': {
        // AISDLC-1364: record (or clear) a model the account cannot use until its reset time.
        const model = firstPositional(argv);
        if (!model) {
          deps.log('cli-hierarchy model-unavailable: a model name is required');
          return 2;
        }
        if (flags.clear === 'true') {
          deps.log(
            clearModelMarker(deps.boardDir, model)
              ? `cleared the ${model} marker`
              : `no ${model} marker to clear`,
          );
          return 0;
        }
        const until = flags.until;
        if (!until || !Number.isFinite(Date.parse(until))) {
          deps.log('cli-hierarchy model-unavailable: --until <ISO time> is required');
          return 2;
        }
        writeModelMarker(deps.boardDir, {
          model,
          until: new Date(until).toISOString(),
          reason: flags.reason && flags.reason !== 'true' ? flags.reason : 'usage limit reached',
        });
        deps.log(`${model} marked unavailable until ${new Date(until).toISOString()}`);
        return 0;
      }
      case 'spawn': {
        const taskArg = firstPositional(argv);
        if (!taskArg) {
          process.stderr.write(`cli-hierarchy: spawn needs a task id\n\n${USAGE}`);
          return 2;
        }
        const spawned = await hierarchySpawn(
          { taskId: taskArg, ...(flags.model === undefined ? {} : { model: flags.model }) },
          deps,
        );
        for (const w of spawned.warnings) deps.log(`warning: ${w}`);
        deps.log(
          JSON.stringify({ name: spawned.name, taskId: spawned.taskId, created: spawned.created }),
        );
        return 0;
      }
      case 'pane-exited': {
        const session = firstPositional(argv);
        if (!session) {
          process.stderr.write(`cli-hierarchy: pane-exited needs a session name\n\n${USAGE}`);
          return 2;
        }
        deps.log(JSON.stringify(hierarchyPaneExited(session, deps)));
        return 0;
      }
      case 'status': {
        if (!existsSync(deps.boardDir)) {
          process.stderr.write(
            `cli-hierarchy: dispatch board not found; searched ${deps.boardDir}\n`,
          );
        }
        const result = hierarchyStatus(deps);
        // AISDLC-1523: the latest gap-watchdog report, when one was written
        const watchdogReport = readWatchdogReport(deps.boardDir);
        // AISDLC-1503: PRs carrying `ai-sdlc/hold`, merged or closed ones flagged stale
        const heldPrs = listHeldPrs(extras.ghRun ?? deps.run, deps.cwd, deps.boardDir);
        // AISDLC-1413: every slot and the exclusive marker, flagging stale and reused pids
        const slots = inspectVerifySlots(deps.boardDir, { now: () => deps.now().getTime() });
        // AISDLC-1414: commands, gates and waits over the slow threshold in the last hour
        const threshold = slowSpanMs();
        const slow = recentSlowSpans(readSpans(timingsFiles()), deps.now(), threshold);
        // AISDLC-1522: the last scheduled restart and its result
        const restartSchedule = loadPrLifecycleConfig(deps.cwd).hierarchy.scheduledRestart;
        const lastScheduledRun = readLastScheduledRun(deps.boardDir);
        if (flags.json === 'true') {
          deps.log(
            JSON.stringify({
              ...result,
              ...(lastScheduledRun ? { scheduledRestart: lastScheduledRun } : {}),
              ...(heldPrs.length > 0 ? { heldPrs } : {}),
              ...(watchdogReport ? { watchdog: boundWatchdogReport(watchdogReport) } : {}),
              ...(slots.length > 0 ? { verifySlots: slots } : {}),
              ...(slow.length > 0 ? { slowSpans: slow } : {}),
            }),
          );
        } else {
          const view = { ids: flags.ids === 'true' };
          for (const line of formatStatus(result, deps.now().getTime(), view)) deps.log(line);
          for (const line of formatHeldPrs(heldPrs, deps.now().getTime())) deps.log(line);
          for (const line of formatWatchdogStatus(deps.boardDir, deps.now())) deps.log(line);
          for (const line of formatChannelStatus(deps.boardDir)) deps.log(line);
          for (const line of formatBoardBackupStatus(backupDirFor(deps.cwd), deps.now()))
            deps.log(line);
          for (const line of formatScheduledRestartStatus(
            deps.boardDir,
            restartSchedule,
            deps.now(),
          ))
            deps.log(line);
          const stale = watchdogStaleLine(deps.boardDir, deps.now(), watchdogJobInstalled(deps));
          if (stale) deps.log(stale);
          const at = deps.now().getTime();
          for (const s of slots) deps.log(`verify ${describeHolder(s, at)}`);
          for (const line of formatSlowSpans(slow, threshold)) deps.log(line);
          const held = heldPlannerRouteCount(deps.boardDir);
          const addr = plannerSocketAddress(deps.boardDir);
          if (held > 0 && !(addr && socketExists(addr))) {
            deps.log(
              `held planner notices: ${held} (planner socket ${addr ?? 'unknown'} unreachable; retried on a later pass)`,
            );
          }
        }
        // AISDLC-1156: a failed verdict in no terminal state past stuckAfterMinutes fails the check.
        // AISDLC-1523: an open watchdog gap fails it too.
        return flags.check === 'true' &&
          (hasStuckViolation(result) || hasOpenWatchdogGap(deps.boardDir))
          ? 1
          : 0;
      }
      case 'stall-notice': {
        const minutes = intFlag(flags, 'minutes');
        if (minutes === null) return 2;
        if (minutes !== undefined && minutes < 1) {
          process.stderr.write('cli-hierarchy: --minutes must be at least 1\n');
          return 2;
        }
        deps.log(
          JSON.stringify(
            runStallNotice({
              boardDir: deps.boardDir,
              now: deps.now,
              run: deps.run,
              minutes: minutes ?? DEFAULT_STALL_NOTICE_MINUTES,
            }),
          ),
        );
        return 0;
      }
      case 'webhook': {
        const action = firstPositional(argv);
        let feed: ReturnType<typeof parseFeed>;
        try {
          feed = parseFeed(flags.feed, flags['feed-pid'], flags['feed-agent']);
        } catch (e) {
          process.stderr.write(`cli-hierarchy: ${(e as Error).message}\n`);
          return 2;
        }
        if (action === 'up') {
          try {
            webhookUp(deps, flags.port, undefined, feed);
          } catch (e) {
            process.stderr.write(`cli-hierarchy: ${(e as Error).message}\n`);
            return 1;
          }
        } else if (action === 'down') webhookDown(deps);
        else if (action === 'status') {
          const w = webhookStatus(deps);
          const h = deps.env.AI_SDLC_WEBHOOK_SECRET ? webhookHealth(deps) : undefined;
          const persisted = webhookPersistence(deps);
          deps.log(
            flags.json === 'true'
              ? JSON.stringify({ ...w, ...(h ? { health: h } : {}), persisted })
              : `${formatWebhookStatus(w, h)}\n${persisted}`,
          );
        } else if (action === 'serve')
          await webhookServe(deps, flags.port, feed, { scan: flags.scan === 'true' });
        else {
          process.stderr.write(`cli-hierarchy: webhook needs up, down or status\n\n${USAGE}`);
          return 2;
        }
        return 0;
      }
      case 'attach': {
        const name = firstPositional(argv);
        if (!name) {
          process.stderr.write(`cli-hierarchy: attach needs an agent name\n\n${USAGE}`);
          return 2;
        }
        return hierarchyAttach(name, deps);
      }
      case 'terminals': {
        if (flags.vscode === undefined) {
          process.stderr.write(`cli-hierarchy: terminals needs --vscode\n\n${USAGE}`);
          return 2;
        }
        hierarchyTerminals(
          {
            out: flags.out === 'true' ? undefined : flags.out,
            force: flags.force === 'true',
            print: flags.print === 'true',
          },
          deps,
        );
        return 0;
      }
      case 'brief': {
        const result = generateBrief(
          {
            tasks: flags.tasks === 'true' ? '' : flags.tasks,
            rfc: flags.rfc === 'true' ? '' : flags.rfc,
            out: flags.out === 'true' ? undefined : flags.out,
            force: flags.force === 'true',
            keepExisting: flags.notify === 'true',
          },
          deps,
        );
        deps.log(result.reused ? `kept existing ${result.file}` : `wrote ${result.file}`);
        if (flags.notify === 'true') {
          const send = extras.sendBrief ?? createTmuxBriefSender(deps.run);
          notifyDispatch(result.dispatch, result.file, deps.cwd, send);
          deps.log(`notified '${result.dispatch?.name}'`);
        }
        return 0;
      }
      case 'sweep-worktrees': {
        // AISDLC-1108: the same disposition rules as the dispatch tick sweep.
        const swept = await sweepMergedWorktrees({
          workDir: deps.cwd,
          runner: defaultRunner,
          boardDir: deps.boardDir,
          config: loadPrLifecycleConfig(deps.cwd).hierarchy.worktrees,
          dryRun: flags['dry-run'] === 'true',
          logger: { info: deps.log, warn: deps.log },
        });
        const verb = flags['dry-run'] === 'true' ? 'would remove' : 'removed';
        for (const s of swept.swept) deps.log(`${verb} ${s.worktreePath} (${s.disposition})`);
        for (const f of swept.failed ?? []) deps.log(`FAILED ${f.worktreePath}: ${f.reason}`);
        const ages = (swept.kept ?? []).map((k) => k.ageMs);
        deps.log(
          `unsaved work: ${formatKept(ages.length, ages.length > 0 ? Math.max(...ages) : undefined)}`,
        );
        deps.log(`${verb} ${swept.swept.length} worktree(s); branches are never deleted.`);
        return (swept.failed?.length ?? 0) > 0 ? 1 : 0;
      }
      case 'triage-worktrees': {
        // AISDLC-1645: the run the sweep dispatches; safe to repeat by hand.
        const repoRoot = path.resolve(flags['work-dir'] ?? deps.cwd);
        const boardDir = deps.boardDir;
        const report = await runWorktreeTriage({
          boardDir,
          repoRoot,
          sentinelMs: loadPrLifecycleConfig(repoRoot).hierarchy.worktrees.sentinelMs,
          // Awaited: this process exits right after, and an unsent line is never retried.
          notifyPlanner: async (text) => {
            let sent: void | Promise<void> = undefined;
            createPlannerNotifier(boardDir, deps.run, extras.sendBrief, (address, line) => {
              sent = (extras.sendSocket ?? createSocketSender)(address, line);
              return sent;
            })(text);
            await sent;
          },
          fileFix: (patterns) => {
            const task = gitignoreFixTask(patterns);
            const file = path.join(triageDir(boardDir), task.fileName);
            writeFileSync(file, task.markdown, 'utf-8');
            const bin = fileURLToPath(new URL('../../bin/cli-file.mjs', import.meta.url));
            const r = (extras.ghRun ?? deps.run)(process.execPath, [bin, 'task', file, '--pr'], {
              cwd: repoRoot,
            });
            if (r?.status !== 0) {
              throw new Error(`cli-file task failed: ${(r?.stderr ?? '').trim() || 'no output'}`);
            }
          },
          log: deps.log,
        });
        deps.log(JSON.stringify(report ?? { skipped: 'a triage run is already going' }));
        return 0;
      }
      case 'service': {
        // AISDLC-1561: the control service as an operating-system job; never started by `up`.
        const sub = argv[1];
        if (sub === 'install') {
          try {
            installControlServiceJob(deps, extras.service);
            registerCurrentProject(deps);
          } catch (err) {
            process.stderr.write(`cli-hierarchy service: ${(err as Error).message}\n`);
            return 1;
          }
          return 0;
        }
        if (sub === 'remove') {
          deps.log(
            removeControlServiceJob(deps)
              ? 'control service job removed; the project registry is kept'
              : 'control service job was not installed',
          );
          return 0;
        }
        if (sub === 'status') {
          const st = await controlServiceStatus(deps, extras.service?.probe);
          for (const line of formatControlServiceStatus(st)) deps.log(line);
          return 0;
        }
        process.stderr.write('cli-hierarchy service: usage: service install|remove|status\n');
        return 2;
      }
      case 'watchdog': {
        // AISDLC-1523: report only. The board directory is never resolved from the working directory.
        if (argv[1] !== 'run') {
          process.stderr.write(
            'cli-hierarchy watchdog: usage: watchdog run --board-dir <absolute path>\n',
          );
          return 2;
        }
        const problem = boardDirProblem(flags['board-dir']);
        if (problem) {
          process.stderr.write(`cli-hierarchy watchdog: ${problem}\n`);
          return 2;
        }
        // AISDLC-1527: liveness restarts run first and whatever the hold; the report carries their outcomes.
        const componentRestarts = await runComponentRestarts(
          { ...deps, boardDir: flags['board-dir'] as string },
          extras.componentRestarts?.actuators ??
            createComponentActuators({ ...deps, boardDir: flags['board-dir'] as string }),
          extras.componentRestarts?.readers,
        );
        // AISDLC-1642: the requeue repair's PR read shares the board's gh cache.
        useGhReadCacheDir(flags['board-dir'] as string);
        const report = runWatchdogLocked(flags['board-dir'] as string, {
          now: deps.now,
          componentRestarts,
          // AISDLC-1526: the closed repair catalogue; tests pass `extras.watchdog.repairs` to replace it.
          repairs: createRepairActuators(flags['board-dir'] as string, deps, { now: deps.now }),
          ...(extras.watchdog ?? {}),
        });
        if ('overlap' in report) {
          deps.log(`watchdog: a run is already going (pid ${report.overlap}); exiting`);
          return 0;
        }
        // AISDLC-1528: the channel above the planner; the watchdog process sends it.
        await sendChannel(flags['board-dir'] as string, report, {
          run: deps.run,
          now: deps.now(),
          env: deps.env,
        });
        deps.log(
          `watchdog: ${report.rows.length} row(s) evaluated in ${report.durationMs}ms, ${report.openGaps} open gap(s)`,
        );
        return 0;
      }
      case 'orient': {
        if (flags.role !== 'planner') {
          process.stderr.write(`cli-hierarchy orient: use 'orient --role planner'\n`);
          return 2;
        }
        const status = hierarchyStatus(deps);
        const prs = listLanding(deps.boardDir)
          .filter((r) => !r.landed && !r.closedUnlanded)
          .map((r) => {
            const row = rowFromRecord(r);
            const refused = readRefusalReason(deps.boardDir, row.pr);
            return refused ? { ...row, reason: `${row.reason}; merge refused: ${refused}` } : row;
          });
        const decisions = isDecisionCatalogEnabled()
          ? listDecisions({ workDir: deps.cwd })
              .decisions.filter((d) => !isSettledLifecycle(d.status.lifecycle))
              .map((d) => ({
                id: d.metadata.id,
                lifecycle: d.status.lifecycle,
                summary: d.spec.summary,
                tier: d.status.escalationTier ?? 'design',
              }))
          : [];
        const digestLine = isDecisionCatalogEnabled() ? digestReviewLine(deps.cwd) : null;
        for (const line of formatOrientation({
          status,
          prs,
          decisions,
          digestLine,
          briefs: briefStatus(deps.boardDir),
        }))
          deps.log(line);
        return 0;
      }
      case 'brief-status': {
        // `--json` has no JSON form here and keeps printing every brief (AISDLC-1537).
        const all = flags.all === 'true' || flags.json === 'true';
        for (const line of formatBriefStatus(briefStatus(deps.boardDir), { all })) deps.log(line);
        return 0;
      }
      case 'down': {
        const target = firstPositional(argv) ?? flags.role;
        const who = resolveCaller(
          extras.identity ?? createSystemIdentity(deps.boardDir, extras.processLookup),
        );
        if (who && !target) {
          process.stderr.write(
            `cli-hierarchy down: refusing a bare down from inside the hierarchy ('${who.name}' is a roster session); it would stop every session, including this one. Stop one session with 'down <name>' or recycle it with 'restart <name>'; a full teardown is an operator action from outside the roster\n`,
          );
          return 2;
        }
        const result = await down(deps, {
          ...(target ? { role: target } : {}),
          ...(who ? { callerName: who.name } : {}),
        });
        // A session left alone (not started by `up`, stale pane) is not a success.
        return result.refused.length > 0 ? 1 : 0;
      }
      case 'clear': {
        const caller = dispatchCaller('clear');
        if (!caller.ok) {
          process.stderr.write(`${caller.reason}\n`);
          return 1;
        }
        const target = firstPositional(argv);
        if (!target) {
          process.stderr.write('cli-hierarchy clear: a session name is required\n');
          return 2;
        }
        // AISDLC-1465: every role is rotated by its own module at the turn boundary (RFC-0058 OQ-1).
        try {
          requestRotate(deps, target);
        } catch (err) {
          process.stderr.write(`cli-hierarchy clear: ${(err as Error).message}\n`);
          return 1;
        }
        deps.log(JSON.stringify({ ok: true, rotateRequested: target }));
        return 0;
      }
      case 'scheduled-restart': {
        const action = firstPositional(argv);
        const schedule = loadPrLifecycleConfig(deps.cwd).hierarchy.scheduledRestart;
        if (action === 'install') return installScheduledRestart(deps, schedule);
        if (action === 'remove') return removeScheduledRestart(deps);
        if (action === 'show') {
          for (const line of showScheduledRestart(deps, schedule)) deps.log(line);
          return 0;
        }
        process.stderr.write(`cli-hierarchy: scheduled-restart needs install, remove or show\n`);
        return 2;
      }
      case 'restart':
      case 'register': {
        // `restart` is open to any roster session or the operator, guarded by a lock
        // (AISDLC-1110); `register` stays a dispatch-session command.
        let callerName: string | undefined;
        if (subcommand === 'register') {
          const caller = dispatchCaller(subcommand);
          if (!caller.ok) {
            process.stderr.write(`${caller.reason}\n`);
            return 1;
          }
        } else {
          callerName = resolveCaller(
            extras.identity ?? createSystemIdentity(deps.boardDir, extras.processLookup),
          )?.name;
        }
        // `--after-task executor-beta` reads the name as the flag's value.
        const afterTask = flags['after-task'];
        const session =
          firstPositional(argv) ??
          (afterTask !== undefined && afterTask !== 'true' ? afterTask : undefined);
        const all = subcommand === 'restart' && flags.all === 'true';
        if (!session && !all) {
          process.stderr.write(
            `cli-hierarchy ${subcommand}: ${subcommand === 'restart' ? 'a session name or --all' : 'an executor name'} is required\n`,
          );
          return 2;
        }
        if (subcommand === 'register') {
          deps.log(JSON.stringify(hierarchyRegister({ session: session as string }, deps)));
          return 0;
        }
        const waitSec = intFlag(flags, 'wait');
        if (waitSec === null) return 2;
        if (all) {
          const restartOpts = {
            ...(waitSec === undefined ? {} : { waitSec }),
            ...(callerName ? { callerName } : {}),
            ...(flags['include-planner'] === 'true' ? { includePlanner: true } : {}),
          };
          if (flags.scheduled === 'true') {
            // AISDLC-1522: the OS job; every run is logged and a failed one is reported.
            const notify = createPlannerNotifier(
              deps.boardDir,
              deps.run,
              extras.sendBrief,
              extras.sendSocket,
            );
            try {
              const res = await hierarchyRestartAll(restartOpts, deps);
              deps.log(JSON.stringify(res));
              const exitCode = res.failed.length === 0 ? 0 : 1;
              recordScheduledRun(deps, { result: res, exitCode }, notify);
              return exitCode;
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              process.stderr.write(`cli-hierarchy restart: ${error}\n`);
              recordScheduledRun(deps, { exitCode: 1, error }, notify);
              return 1;
            }
          }
          const res = (await restart(deps, { all: true, ...restartOpts })) as RestartAllResult;
          deps.log(JSON.stringify(res));
          return res.failed.length === 0 ? 0 : 1;
        }
        const result = await restart(deps, {
          session: session as string,
          afterTask: afterTask !== undefined,
          ...(flags.force === 'true' ? { force: true } : {}),
          ...(callerName ? { callerName } : {}),
          ...(waitSec === undefined ? {} : { waitSec }),
        });
        deps.log(JSON.stringify(result));
        return 0;
      }
      case 'hold':
      case 'resume': {
        // The planner (or a human at a shell, who is no roster session) pauses the drain;
        // dispatch and executors never do.
        const who = resolveCaller(
          extras.identity ?? createSystemIdentity(deps.boardDir, extras.processLookup),
        );
        if (who && who.role !== 'planner') {
          process.stderr.write(
            `cli-hierarchy ${subcommand}: only the planner or the operator may ${subcommand} the board; this session is '${who.name}' (${who.role}). Message the planner instead.\n`,
          );
          return 1;
        }
        const by = who?.name ?? 'unresolved';
        if (subcommand === 'hold') {
          const held = hold(
            { boardDir: deps.boardDir, now: deps.now },
            {
              reason: flags.reason ?? '',
              by,
            },
          );
          if (!held.ok) {
            process.stderr.write(`cli-hierarchy hold: ${held.reason}\n`);
            return 2;
          }
          deps.log(JSON.stringify(held));
        } else if (flags.budget === 'true') {
          overrideBudget(deps.boardDir, by, deps.now().toISOString());
          deps.log(JSON.stringify({ ok: true, budgetOverride: true }));
        } else {
          deps.log(JSON.stringify(resume({ boardDir: deps.boardDir, now: deps.now }, { by })));
        }
        return 0;
      }
      case 'pr-hold': {
        // AISDLC-1386: hold one PR for a human; planner or operator only, like `hold`.
        const who = resolveCaller(
          extras.identity ?? createSystemIdentity(deps.boardDir, extras.processLookup),
        );
        if (who && who.role !== 'planner') {
          process.stderr.write(
            `cli-hierarchy pr-hold: only the planner or the operator may hold a PR; this session is '${who.name}' (${who.role}). Message the planner instead.\n`,
          );
          return 1;
        }
        const pr = Number(firstPositional(argv));
        const clear = flags.clear === 'true';
        let reason = flags.reason && flags.reason !== 'true' ? flags.reason : undefined;
        // AISDLC-1529: `--until` is validated before anything is changed.
        const untilRaw = flags.until;
        let until: string | undefined;
        if (untilRaw !== undefined) {
          const parsed = clear
            ? ({ ok: false, error: '--until cannot be combined with --clear' } as const)
            : untilRaw === 'true'
              ? ({ ok: false, error: '--until needs a value' } as const)
              : parseHoldUntil(untilRaw, deps.now());
          if (!parsed.ok) {
            process.stderr.write(`cli-hierarchy pr-hold: ${parsed.error}\n`);
            return 2;
          }
          until = parsed.iso;
          reason ??= `hold date set to ${until}`;
        }
        if (!Number.isInteger(pr) || pr < 1 || (!clear && !reason)) {
          process.stderr.write(
            'cli-hierarchy pr-hold: usage: pr-hold <pr> --reason <text> [--until <date>] | pr-hold <pr> --until <date> | pr-hold <pr> --clear\n',
          );
          return 2;
        }
        const by = who?.name ?? 'the operator';
        const r = prHold(extras.ghRun ?? deps.run, deps.cwd, pr, {
          clear,
          by,
          ...(reason ? { reason } : {}),
        });
        if (r.ok && (clear || until !== undefined)) {
          setHoldUntil(deps.boardDir, pr, clear ? null : until!, deps.now().toISOString());
        }
        if (!r.ok) {
          process.stderr.write(`cli-hierarchy pr-hold: ${r.error ?? 'failed'}\n`);
          return 1;
        }
        deps.log(
          JSON.stringify({
            ok: true,
            pr,
            held: !clear,
            label: PR_HOLD_LABEL,
            by,
            ...(until === undefined ? {} : { until }),
            ...(r.disarmed === undefined ? {} : { disarmed: r.disarmed }),
          }),
        );
        return 0;
      }
      case 'scale': {
        const who = resolveCaller(
          extras.identity ?? createSystemIdentity(deps.boardDir, extras.processLookup),
        );
        if (who && who.role === 'executor') {
          process.stderr.write(
            `cli-hierarchy scale: only the planner, dispatch or the operator may scale the board; this session is '${who.name}' (${who.role}).\n`,
          );
          return 1;
        }
        const by = who?.name ?? 'unresolved';
        if (flags.clear === 'true') {
          const lifted = clearScaleCeiling(deps.boardDir, by, deps.now().toISOString());
          deps.log(JSON.stringify({ ok: true, cleared: lifted !== null }));
          return 0;
        }
        const max = Number(flags.max);
        const reason = flags.reason;
        if (!Number.isInteger(max) || max < 1 || !reason || reason === 'true') {
          process.stderr.write(
            'cli-hierarchy scale: --max <positive integer> and --reason <text> are required (or --clear)\n',
          );
          return 2;
        }
        const configMax = resolveExecutorsMax(deps.boardDir, deps.env);
        if (max > configMax) {
          process.stderr.write(
            `cli-hierarchy scale: --max ${max} is above executors.max ${configMax}; the runtime ceiling can only tighten. Raise executors.max (AI_SDLC_EXECUTORS_MAX or "executors": { "max" } in <board>/config.json) instead.\n`,
          );
          return 1;
        }
        writeScaleCeiling(deps.boardDir, { max, reason, since: deps.now().toISOString(), by });
        deps.log(JSON.stringify({ ok: true, ceiling: { max, reason, by } }));
        return 0;
      }
      case 'usage': {
        const usageDeps = usageDepsOf(extras.usage, deps.now);
        const result = await fetchUsage(usageDeps);
        const file = recordUsage(deps.boardDir, result, deps.now());
        deps.log(
          JSON.stringify(
            file.available
              ? { available: true, sample: file.sample }
              : { available: false, reason: file.reason },
          ),
        );
        return 0;
      }
      case 'gh-usage': {
        const sinceMs = parseSince(flags.since === 'true' ? undefined : flags.since);
        if (firstPositional(argv) !== 'report' || sinceMs === undefined) {
          process.stderr.write(
            'cli-hierarchy gh-usage: usage: gh-usage report [--since <n>d|<n>h|<n>m] [--ledger <file-or-dir,...>] [--json]\n',
          );
          return 2;
        }
        const extra =
          flags.ledger && flags.ledger !== 'true'
            ? flags.ledger.split(',').map((p) => path.resolve(deps.cwd, p.trim()))
            : [];
        const report = ghUsageReport(
          readLedgers([ghCallsPath(deps.boardDir), ...extra]),
          deps.now(),
          sinceMs,
        );
        if (flags.json === 'true') deps.log(JSON.stringify(report));
        else process.stdout.write(formatGhUsageReport(report));
        return 0;
      }
      case 'timings': {
        const sinceMs = parseSince(flags.since === 'true' ? undefined : flags.since);
        const top = flags.top === undefined ? 10 : Number(flags.top);
        if (sinceMs === undefined || !Number.isInteger(top) || top < 1) {
          process.stderr.write(
            'cli-hierarchy timings: usage: timings [--since <n>d|<n>h|<n>m] [--top <n>] [--json]\n',
          );
          return 2;
        }
        const report = timingsReport(readSpans(timingsFiles()), deps.now(), sinceMs, top);
        if (flags.json === 'true') deps.log(JSON.stringify(report));
        else process.stdout.write(formatTimingsReport(report));
        return 0;
      }
      case 'tick-failure': {
        // AISDLC-1577: the dispatch module reports a failed tick; consecutive failures share one record.
        const raw = flags.cause;
        let cause: TickFailureCause;
        try {
          cause = JSON.parse(raw && raw !== 'true' ? raw : '') as TickFailureCause;
          if (typeof cause.message !== 'string') throw new Error('no message');
        } catch {
          process.stderr.write(
            'cli-hierarchy tick-failure: --cause <json with message> is required\n',
          );
          return 2;
        }
        const step = runningTickStep(deps.boardDir);
        deps.log(
          JSON.stringify(
            recordTickFailure(deps.boardDir, { ...cause, ...(step ? { step } : {}) }, deps.now()),
          ),
        );
        return 0;
      }
      case 'close-tick-files': {
        deps.log(JSON.stringify(closeStaleTickFiles(deps.boardDir, deps.now())));
        return 0;
      }
      case 'escalation-file': {
        const taskId = flags['task-id'];
        const message = flags.message;
        if (!taskId || taskId === 'true' || !message || message === 'true') {
          process.stderr.write(
            'cli-hierarchy escalation-file: --task-id and --message are required\n',
          );
          return 2;
        }
        try {
          const { file, quiet } = writeEscalationFile({
            boardDir: deps.boardDir,
            taskId,
            message,
            now: deps.now(),
            run: extras.ghRun ?? deps.run,
          });
          // AISDLC-1655: a folded repeat inside the window reaches nobody.
          if (quiet) {
            deps.log(JSON.stringify({ file, notified: false, quiet }));
            return 0;
          }
          // AISDLC-1190: one planner line per new escalation; a send failure never fails the write.
          const notified = notifyEscalation(
            deps.boardDir,
            taskId,
            message,
            file,
            deps.now(),
            createPlannerNotifier(deps.boardDir, deps.run, extras.sendBrief, extras.sendSocket),
          );
          deps.log(JSON.stringify({ file, notified }));
          return 0;
        } catch (err) {
          process.stderr.write(
            `cli-hierarchy escalation-file: ${err instanceof Error ? err.message : String(err)}\n`,
          );
          return 1;
        }
      }
      case 'canary': {
        const sub = firstPositional(argv);
        if (sub !== 'run') {
          process.stderr.write('cli-hierarchy canary: usage: canary run --no-pr\n');
          return 2;
        }
        if (flags['no-pr'] !== 'true') {
          process.stderr.write(
            'cli-hierarchy canary run: --no-pr is required; the canary never opens a pull request\n',
          );
          return 2;
        }
        const repoRoot = path.resolve(flags['work-dir'] ?? deps.cwd);
        return await runLoopCanaryCommand({
          boardDir: deps.boardDir,
          workDir: repoRoot,
          baseSha: resolveBaseSha(repoRoot),
          dispatchedBy: 'canary',
          now: deps.now,
          sleep: deps.sleep,
          log: deps.log,
          notifyPlanner: (text) => {
            try {
              createPlannerNotifier(
                deps.boardDir,
                deps.run,
                extras.sendBrief,
                extras.sendSocket,
              )(text);
            } catch (err) {
              if (!/no running planner/.test((err as Error).message)) throw err;
            }
          },
        });
      }
      case 'tick': {
        // AISDLC-1096: the watch scheduler stands in for a silent host; it ticks only when the
        // host has missed three intervals, checked here, and runs as the roster's dispatch name.
        const byScheduler = flags.by === 'scheduler';
        let worker: string;
        if (byScheduler) {
          // Location checks (main checkout, board-dir, work-dir, install) still run; only the
          // dispatch-session identity requirement is skipped. work-dir must equal the trusted
          // root, so repoRoot below is pinned to it.
          const caller = dispatchCaller('tick', true);
          if (!caller.ok) {
            process.stderr.write(`${caller.reason}\n`);
            return 1;
          }
          if (!hostTickStale(deps.boardDir, deps.now())) {
            deps.log(JSON.stringify({ skipped: 'dispatch host is alive' }));
            return 0;
          }
          worker =
            readRosterChecked(deps.boardDir).roster.sessions.find(
              (e) => e.role === 'operator-dispatch' && e.status === 'running',
            )?.name ?? 'scheduler';
        } else {
          const caller = dispatchCaller('tick');
          if (!caller.ok) {
            process.stderr.write(`${caller.reason}\n`);
            return 1;
          }
          worker = caller.name;
        }
        const reportEveryMs = intFlag(flags, 'report-every-ms');
        const retryLimit = intFlag(flags, 'retry-limit');
        if (reportEveryMs === null || retryLimit === null) return 2;
        // Refused, not clamped; checked after the caller guard, like `cli-dispatch requeue`,
        // and before anything is read, written or sent.
        if (retryLimit !== undefined && retryLimit > DEFAULT_REQUEUE_RETRY_LIMIT) {
          process.stderr.write(
            `cli-hierarchy tick: --retry-limit may not exceed ${DEFAULT_REQUEUE_RETRY_LIMIT}; use ${DEFAULT_REQUEUE_RETRY_LIMIT} or less, or escalate with \`cli-decisions escalate\`\n`,
          );
          return 2;
        }
        const repoRoot = path.resolve(flags['work-dir'] ?? deps.cwd);
        const { operational, emit, playbookDeps } = playbookSetup(repoRoot, worker);
        // One PR snapshot per wake, shared by every consumer below (AISDLC-959).
        const wakeGh = createSnapshotRunner(extras.ghRun ?? deps.run, { boardDir: deps.boardDir });
        // AISDLC-1440: cached reads are shared with the reconcile child and later ticks.
        useGhReadCacheDir(deps.boardDir);
        // AISDLC-1577: one log line per tick with the duration of each step.
        const timer = createTickTimer(deps.boardDir, () => deps.now().getTime());
        let tickExit = 1;
        try {
          const result = await runDispatchTick({
            boardDir: deps.boardDir,
            workerId: worker,
            ...(byScheduler ? { tickedBy: 'scheduler' as const } : {}),
            openPrNumbers: () => {
              const r = wakeGh(
                'gh',
                ['pr', 'list', '--state', 'open', '--limit', '200', '--json', 'number'],
                { cwd: repoRoot },
              );
              if (r?.status !== 0) return undefined;
              try {
                const list = JSON.parse(r.stdout) as { number: number }[];
                // A full page may hide open PRs past the limit; skip the closed-PR prune.
                if (list.length >= 200) return undefined;
                return new Set(list.map((x) => x.number));
              } catch {
                return undefined;
              }
            },
            now: deps.now,
            heldTriage: {
              repoDir: repoRoot,
              notify: createPlannerNotifier(
                deps.boardDir,
                deps.run,
                extras.sendBrief,
                extras.sendSocket,
              ),
            },
            loopCanary: { workDir: repoRoot, baseSha: () => quietBaseSha(repoRoot) },
            schedulerHook: { workDir: repoRoot },
            enqueue:
              extras.enqueue ??
              ((entries) =>
                enqueueTasks(deps.boardDir, entries, {
                  baseSha: resolveBaseSha(repoRoot),
                  dispatchedBy: worker,
                  resolveTaskFile: (id) => findTaskFileRelative(id, repoRoot),
                  workDir: repoRoot,
                })),
            // AISDLC-1465: the executor's hooks module rotates itself; nothing is typed into its pane.
            clear: async (o) => {
              try {
                requestRotate(deps, o.executor);
                return { ok: true };
              } catch (err) {
                return { ok: false, reason: (err as Error).message };
              }
            },
            playbook: (verdict) => runPlaybook(verdict, playbookDeps(retryLimit)),
            operational,
            stall: {
              hasLiveNextStep: (name) => {
                const entry = readRosterChecked(deps.boardDir).roster.sessions.find(
                  (e) => e.name === name,
                );
                return (
                  entry !== undefined &&
                  paneHasLiveNextStep(
                    deps.run,
                    paneInfo(deps.run, entry.tmuxSession, entry.tmuxWindow).panePid,
                  )
                );
              },
              onSpared: (o) => emit({ type: 'StallSpared', ...o }),
              findPr: (id) => findOpenPrNumber(extras.ghRun ?? deps.run, repoRoot, id),
            },
            parentHead: () => readParentHead(repoRoot),
            sessions: () =>
              hierarchyStatus(deps, { rosterOnly: true }).rows.map((r) => ({
                name: r.entry.name,
                role: r.entry.role,
                // AISDLC-1448: an unanswered AskUserQuestion is busy, never idle.
                state:
                  r.overThreshold &&
                  r.state !== 'busy' &&
                  r.entry.role !== 'operator-dispatch' &&
                  pendingOperatorQuestion(
                    resolveTranscriptSource(deps, r.entry.role, r.entry.name).file,
                  )
                    ? 'busy'
                    : r.state,
                ...(r.inflightTask ? { inflightTask: r.inflightTask } : {}),
                ...(r.overThreshold ? { overThreshold: true } : {}),
              })),
            restartSession: async (name) => {
              try {
                await hierarchyRestart({ session: name, lockHolder: worker }, deps);
                return { ok: true };
              } catch (err) {
                return { ok: false, reason: (err as Error).message };
              }
            },
            // AISDLC-1150: ask the session's module to rotate before any hard restart.
            requestRotate: async (name) => {
              try {
                requestRotate(deps, name);
                return { ok: true };
              } catch (err) {
                return { ok: false, reason: (err as Error).message };
              }
            },
            escalateRotation: (name) => escalateRotation(deps, repoRoot, name),
            idleExecutors: () =>
              hierarchyStatus(deps, { rosterOnly: true })
                .rows.filter(
                  (r) =>
                    r.entry.role === 'executor' &&
                    r.state === 'idle' &&
                    !r.inflightTask &&
                    !busyBeyondPane(deps, r.entry),
                )
                .map((r) => r.entry.name),
            usage: usageDepsOf(extras.usage, deps.now),
            // RFC-0059: one executor per eligible claim, downed on its verdict.
            // AI_SDLC_EPHEMERAL_EXECUTORS=0 keeps standing executors only.
            ...(deps.env.AI_SDLC_EPHEMERAL_EXECUTORS === '0'
              ? {}
              : {
                  ephemeral: {
                    down: async (name: string) => {
                      const r = await hierarchyDown({ role: name }, deps);
                      const refusal = r.refused.find((x) => x.name === name);
                      return refusal ? { ok: false, reason: refusal.reason } : { ok: true };
                    },
                    spawn: async (taskId: string) => {
                      await hierarchySpawn({ taskId }, deps);
                    },
                    reapOrphans: () => reapOrphanExecutorSessions(deps),
                    // AISDLC-1487: an entry whose session is gone is downed, freeing its slot.
                    sessionGone: (entry) => executorSessionGone(deps, entry),
                    // AISDLC-1076: min(executors.max, budget pacer allowance), read every tick.
                    cap: (live) =>
                      executorCap(deps.boardDir, deps.now().getTime(), deps.env, undefined, {
                        resources: deps.resources(),
                        live: live ?? 0,
                      }).cap,
                  },
                }),
            // AISDLC-1243: a failed verdict whose task landed anyway is retired.
            completedOnMain: extras.completedOnMain ?? (() => completedTaskIdsOnMain(repoRoot)),
            // AISDLC-1130: once a day the board is tarred under ~/.ai-sdlc/board-backups/.
            // AISDLC-1644: detached, so a slow tar never counts against the tick's run limit.
            boardBackup:
              extras.boardBackup ??
              (() => {
                launchBoardBackupDetached(
                  deps.boardDir,
                  repoRoot,
                  backupDirFor(repoRoot),
                  deps.now(),
                );
              }),
            // AISDLC-1442: RFC-0049 section 9.3 runs on the live dispatch path, once per tick.
            capabilityLiveness:
              extras.capabilityLiveness ??
              (() => {
                runCapabilityLiveness({
                  workDir: repoRoot,
                  artifactsDir: resolveArtifactsDir(repoRoot),
                  emit: (event) => emit(event as HierarchyEvent),
                  nextId: () => nextDecisionIdDurable({ workDir: repoRoot }),
                  persist: () =>
                    persistBoardDecisionLog({ workDir: repoRoot, boardDir: deps.boardDir }),
                });
              }),
            // AISDLC-1446 (RFC-0049 OQ-9): deliver the digest of questions settled without the operator.
            operatorDigest:
              extras.operatorDigest ??
              (() => {
                const windowResetsAt = readUsage(deps.boardDir).sample?.fiveHour?.resetsAt;
                runDigestProducer({
                  workDir: repoRoot,
                  boardDir: deps.boardDir,
                  now: deps.now(),
                  ...(windowResetsAt ? { windowResetsAt } : {}),
                  channels: {
                    pane: createPlannerNotifier(
                      deps.boardDir,
                      deps.run,
                      extras.sendBrief,
                      extras.sendSocket,
                    ),
                    notify: notifyChannel((cmd, args) => deps.run(cmd, args)),
                  },
                });
              }),
            // AISDLC-1122: every tick ingests what is new; detached, so the tick never waits.
            usageIngest:
              extras.usageIngest ??
              (() => {
                // AISDLC-1191: spaced against the Stop hook and single-instance (see usage/launch.ts).
                launchUsageIngestDetached(usageIngestOptions(repoRoot));
              }),
            // AISDLC-981: the tick owns the parent; the open-PR list is the wake's snapshot.
            parentUpkeep: timer.timed(
              'parentUpkeep',
              extras.parentUpkeep ??
                (async () => {
                  // AISDLC-1108: sweep every N ticks (hierarchy.worktrees.sweepEveryTicks, default 1).
                  const wtConfig = loadPrLifecycleConfig(repoRoot).hierarchy.worktrees;
                  const skipSweep = !sweepDue(repoRoot, wtConfig.sweepEveryTicks);
                  const open = new Set<string>();
                  const listed = wakeGh(
                    'gh',
                    [
                      'pr',
                      'list',
                      '--state',
                      'open',
                      '--limit',
                      '100',
                      '--json',
                      'number,headRefName',
                    ],
                    { cwd: repoRoot },
                  );
                  try {
                    const rows = listed.status === 0 ? JSON.parse(listed.stdout) : [];
                    for (const r of rows as { headRefName?: string }[]) {
                      if (r.headRefName) open.add(r.headRefName);
                    }
                  } catch {
                    /* unreadable list: the sweep asks gh for every branch */
                  }
                  let pluginScriptsDir = '';
                  let exists: (p: string) => boolean = existsSync;
                  try {
                    pluginScriptsDir = resolvePluginScriptsDir(deps.env, repoRoot);
                  } catch (err) {
                    if (!(err instanceof PluginScriptsNotFoundError)) throw err;
                    exists = () => false;
                    if (!pluginScriptsWarned) {
                      pluginScriptsWarned = true;
                      deps.log(
                        `warning: parent upkeep skipped the orchestrator-state check: ${err.message}`,
                      );
                    }
                  }
                  // AISDLC-1653: before the upkeep, so a parent recovery cannot drop unpushed events.
                  retryDecisionSync({
                    workDir: repoRoot,
                    boardDir: deps.boardDir,
                    openBranches: open,
                  });
                  return runParentUpkeep({
                    workDir: repoRoot,
                    runner: defaultRunner,
                    pluginScriptsDir,
                    exists,
                    knownOpenBranches: open,
                    worktreeConfig: wtConfig,
                    skipSweep,
                    // AISDLC-1645: a sweep that kept worktrees may dispatch one triage run.
                    onSwept: (kept) => {
                      // AISDLC-1646: hourly disk figures for the watchdog's disk-growth row.
                      try {
                        refreshDiskReport({
                          repoRoot,
                          boardDir: deps.boardDir,
                          home: deps.env.HOME || os.homedir(),
                          now: deps.now(),
                          ps: () =>
                            deps.run('ps', ['-axo', 'pid=,command='], { cwd: repoRoot })?.stdout ??
                            '',
                        });
                      } catch (err) {
                        timer.note(`disk report not refreshed: ${(err as Error).message}`);
                      }
                      dispatchTriageIfDue({
                        boardDir: deps.boardDir,
                        repoRoot,
                        kept,
                        threshold: wtConfig.triageThreshold,
                        now: () => deps.now().getTime(),
                        log: timer.note,
                      });
                    },
                    // AISDLC-1577: upkeep lines go to the tick log; stdout holds the JSON result only.
                    logger: { info: timer.note, warn: timer.note },
                  });
                }),
            ),
            // AISDLC-1440: the ledger's latest reading; the tick never polls `gh api rate_limit`.
            quota: () => ledgerQuota(readGhCallsTail(ghCallsPath(deps.boardDir)), deps.now()),
            quotaFloor: parseQuotaFloor(process.env.AI_SDLC_GH_QUOTA_FLOOR),
            listPrs: timer.timed('listPrs', () =>
              fetchHumanAttentionPrs(wakeGh, repoRoot, deps.boardDir),
            ),
            listAllPrs: timer.timed('listAllPrs', () => fetchClosedUnmergedPrs(wakeGh, repoRoot)),
            markReady: timer.timed('markReady', () =>
              markReadyAfterCodeql(wakeGh, repoRoot, {
                hasCodeql: codeqlRunsOnPullRequests(repoRoot),
              }),
            ),
            landEligible: timer.timed(
              'landEligible',
              extras.landEligible ??
                (() =>
                  landEligiblePrs({
                    boardDir: deps.boardDir,
                    repoRoot,
                    run: wakeGh,
                    mergeAuthors: readMergeAuthors(
                      repoRoot,
                      (y) => resolveGovernanceFromYaml(y).mergeAuthors,
                    ),
                    land: createLander({ repoRoot }),
                  })),
            ),
            // AISDLC-1189: one reconcile pass before the spawn step, so repairs queue ahead of new tasks.
            reconcileNow: timer.timed(
              'reconcileNow',
              extras.reconcileNow ??
                (() => reconcileBeforeSpawn(deps.run, deps.boardDir, repoRoot, deps.log)),
            ),
            // AISDLC-1023: a red pipeline canary files its hotfix through cli-file.
            fileHotfix: ({ sha, detail }) => {
              const id = hotfixTaskId(sha);
              const dir = path.join(deps.boardDir, 'hotfix');
              mkdirSync(dir, { recursive: true });
              const file = path.join(
                dir,
                `${id.toLowerCase()} - pipeline canary red at ${sha.slice(0, 8)}.md`,
              );
              writeFileSync(file, hotfixTaskMarkdown(id, sha, detail), 'utf-8');
              const bin = fileURLToPath(new URL('../../bin/cli-file.mjs', import.meta.url));
              const r = (extras.ghRun ?? deps.run)(process.execPath, [bin, 'task', file, '--pr'], {
                cwd: repoRoot,
              });
              if (r?.status !== 0) {
                throw new Error(`cli-file task failed: ${(r?.stderr ?? '').trim() || 'no output'}`);
              }
              return id;
            },
            recordTick: (marker) => emit({ type: 'DispatchTick', ...marker }),
            watchdogExpected: () => watchdogJobInstalled(deps),
            webhookHealth: {
              health: () => {
                if (!deps.env.AI_SDLC_WEBHOOK_SECRET) return undefined;
                trackPrActivity(deps.boardDir, deps.now());
                return webhookHealth(deps);
              },
              notify: stallChannelNotifier(deps.boardDir, deps.run, deps.now),
              repair: makeWebhookRepair(deps),
              ...(isDecisionCatalogEnabled()
                ? catalogWebhookEscalation(repoRoot, deps.boardDir)
                : {}),
            },
            ...(isDecisionCatalogEnabled()
              ? {
                  kpiEpisodes: { workDir: repoRoot },
                  kpiPlannerNotify: createPlannerNotifier(
                    deps.boardDir,
                    deps.run,
                    extras.sendBrief,
                    extras.sendSocket,
                  ),
                  kpiNotify: (notice: { key: string; text: string }) =>
                    sendNotice(deps.boardDir, notice, {
                      run: deps.run,
                      now: deps.now(),
                      env: deps.env,
                    }),
                }
              : {}),
            ...(isDecisionCatalogEnabled()
              ? {
                  reviewTurnBudget: () =>
                    reviewTurnBudget({
                      budget:
                        extras.turnBudget?.budget ??
                        loadUsageConfig({ workDir: repoRoot }).dispatchTurnsPerTickBudget,
                      ticks:
                        extras.turnBudget?.ticks ??
                        (() =>
                          loadDispatchTicks({
                            repoRoot,
                            artifactsDir: resolveArtifactsDir(repoRoot),
                          })),
                      hasOpenDecision:
                        extras.turnBudget?.hasOpenDecision ??
                        (() => hasOpenTurnBudgetDecision(repoRoot)),
                      fileDecision:
                        extras.turnBudget?.fileDecision ??
                        ((input) => fileTurnBudgetDecision(repoRoot, input)),
                    }),
                }
              : {}),
            stuckPr: {
              fileDecision: (r) =>
                isDecisionCatalogEnabled()
                  ? fileStuckPrDecision(
                      repoRoot,
                      buildStuckPrDecision(r, resolveStuckTimeboxHours(deps.boardDir)),
                      deps.now(),
                    )
                  : '',
              notify: (r) =>
                desktopNotice(
                  deps.run,
                  `PR #${r.pr} (${r.taskId}) is stuck after a failed verdict (${r.cause}) with no repair, decision or delivery`,
                ),
            },
            promoteExpired: () =>
              isDecisionCatalogEnabled()
                ? promoteExpiredDecisions(
                    () => ({
                      boardDir: deps.boardDir,
                      identity: extras.identity ?? createSystemIdentity(deps.boardDir),
                      sessions: () => readRosterChecked(deps.boardDir).roster.sessions,
                      send: extras.sendBrief ?? createTmuxBriefSender(deps.run),
                      emit,
                    }),
                    {
                      workDir: repoRoot,
                      persist: () =>
                        persistBoardDecisionLog({ workDir: repoRoot, boardDir: deps.boardDir }),
                    },
                  )
                : [],
            ...(reportEveryMs === undefined ? {} : { reportEveryMs }),
          });
          const planner = readRosterChecked(deps.boardDir).roster.sessions.find(
            (e) => e.role === 'planner' && e.status === 'running',
          );
          deps.log(
            JSON.stringify({
              ...result,
              holdLifted: result.holdLifted === true,
              eligibleQueued: result.held ? [] : peekQueueOrder(deps.boardDir).map((e) => e.taskId),
              idleExecutors: hierarchyStatus(deps, { rosterOnly: true })
                .rows.filter(
                  // AISDLC-1543: a dynamic executor serves its own task only; never wake it for another.
                  (r) =>
                    r.entry.role === 'executor' &&
                    r.entry.taskId === undefined &&
                    r.state === 'idle' &&
                    !r.inflightTask &&
                    !busyBeyondPane(deps, r.entry),
                )
                .map((r) => r.entry.name),
              // AISDLC-1464: the dispatch module delivers these as `rotate` through $.session.send.
              rotateRequests: readRotateRequests(deps.boardDir),
              // AISDLC-1446: queued peer messages (a digest veto) the module delivers through $.session.send.
              messageRequests: settleMessageRequests(deps.boardDir),
              webhookGate: webhookGate(deps),
              identity: { name: worker, planner: planner?.name ?? '' },
              handoff: dispatchHandoff(deps, worker),
              selfClear: selfClearAvailability(deps.env),
            }),
          );
          // AISDLC-1577: the first good tick closes the open "ticks are failing" record.
          recordTickRecovered(deps.boardDir, deps.now());
          tickExit = 0;
          return 0;
        } finally {
          timer.finish(tickExit);
        }
      }
      case 'executor-start': {
        const startWait = intFlag(flags, 'wait');
        if (startWait === null) return 2;
        try {
          const result = await executorStart(
            {
              boardDir: deps.boardDir,
              cwd: deps.cwd,
              ...(startWait === undefined ? {} : { waitSec: startWait }),
            },
            {
              identity:
                extras.identity ?? createSystemIdentity(deps.boardDir, extras.processLookup),
              ...(extras.repoGit ? { repoGit: extras.repoGit } : {}),
              log: deps.log,
            },
          );
          deps.log(JSON.stringify(result));
          return 0;
        } catch (err) {
          process.stderr.write(`cli-hierarchy executor-start: ${(err as Error).message}\n`);
          return 1;
        }
      }
      case 'check-repo': {
        const { roster } = readRosterChecked(deps.boardDir);
        const project = rosterProject(roster.sessions);
        if (!project.ok) {
          process.stderr.write(`cli-hierarchy check-repo: ${project.reason}\n`);
          return 1;
        }
        const check = checkRepoMatch({
          cwd: deps.cwd,
          boardDir: deps.boardDir,
          project: project.project,
          ...(extras.repoGit ? { git: extras.repoGit } : {}),
        });
        if (!check.ok) {
          process.stderr.write(`cli-hierarchy check-repo: ${check.reason}\n`);
          return 1;
        }
        deps.log(JSON.stringify({ ok: true, project: check.project }));
        return 0;
      }
      case 'handoff': {
        const action = firstPositional(argv);
        const role = parseRoleFlag(flags.role);
        const actions = ['write', 'read', 'note', 'mark', 'verify', 'unproven', 'asking'];
        if (!actions.includes(action ?? '') || !role) {
          process.stderr.write(
            `cli-hierarchy handoff: use 'handoff write|read|note|mark|verify|unproven|asking --role planner|operator-dispatch|executor'\n`,
          );
          return 2;
        }
        const caller = resolveCaller(
          extras.identity ?? createSystemIdentity(deps.boardDir, extras.processLookup),
        );
        const name =
          flags.name && flags.name !== 'true'
            ? flags.name
            : caller?.role === role
              ? caller.name
              : undefined;
        const opts = {
          role,
          boardDir: deps.boardDir,
          now: deps.now,
          ...(name ? { name } : {}),
          ...(flags.out && flags.out !== 'true' ? { file: flags.out } : {}),
          ...(flags['no-archive'] === 'true' ? { archive: false } : {}),
          ...(flags.pin && flags.pin !== 'true' ? { pin: flags.pin } : {}),
          transcript: resolveTranscriptSource(deps, role, name),
        };
        if (action === 'asking') {
          // AISDLC-1448: an unanswered AskUserQuestion makes the session busy (exit 0 = pending).
          const pending = pendingOperatorQuestion(opts.transcript.file);
          deps.log(JSON.stringify({ pending }));
          return pending ? 0 : 1;
        }
        if (action === 'mark' || action === 'verify' || action === 'unproven') {
          // AISDLC-1448: the rotation baseline, the one proof predicate, and the unproven alert record.
          const session = name ?? role;
          const proofOpts = {
            boardDir: deps.boardDir,
            now: deps.now,
            ...(flags.out && flags.out !== 'true' ? { file: flags.out } : {}),
            ...(flags.reply && flags.reply !== 'true' ? { reply: flags.reply } : {}),
          };
          if (action === 'mark') {
            const r = markRotation(role, session, proofOpts);
            deps.log(JSON.stringify({ ok: true, ...r }));
            return 0;
          }
          if (action === 'unproven') {
            const reason = flags.reason && flags.reason !== 'true' ? flags.reason : 'unknown';
            const line = `handoff unproven; not clearing ${session} (${reason})`;
            appendRotationLog(deps.boardDir, deps.now(), line);
            try {
              desktopNotice(deps.run, `${session}: ${line}`);
            } catch {
              /* best effort; the module also prints the line in the session pane */
            }
            if (role !== 'planner') {
              try {
                createPlannerNotifier(
                  deps.boardDir,
                  deps.run,
                  extras.sendBrief,
                  extras.sendSocket,
                )(`${session}: ${line}`);
              } catch {
                /* no reachable planner: the log line and the notification stand */
              }
            }
            deps.log(JSON.stringify({ ok: true, line }));
            return 0;
          }
          const since = flags.since && flags.since !== 'true' ? flags.since : '';
          if (!since) {
            process.stderr.write('cli-hierarchy handoff verify: --since <iso> is required\n');
            return 2;
          }
          const r = checkHandoffProof(role, session, since, proofOpts);
          if (r.proven) {
            // The session is about to be cleared: its transcript becomes the archived copy.
            try {
              recordDyingTranscript(deps.boardDir, session, opts.transcript, deps.now());
            } catch {
              /* a clear keeps the transcript file; the record only helps a restart */
            }
          }
          deps.log(JSON.stringify(r));
          return r.proven ? 0 : 1;
        }
        if (action === 'note') {
          try {
            const r = noteLedger(opts, {
              kind: flags.kind ?? '',
              url: flags.url ?? '',
              ...(flags.ref && flags.ref !== 'true' ? { ref: flags.ref } : {}),
              ...(flags.summary && flags.summary !== 'true' ? { summary: flags.summary } : {}),
            });
            deps.log(JSON.stringify({ ok: true, file: r.file, entry: r.entry }));
          } catch (e) {
            process.stderr.write(`cli-hierarchy handoff note: ${(e as Error).message}\n`);
            return 2;
          }
        } else if (action === 'write') {
          const r = writeHandoff(opts);
          // AISDLC-1466: an explicit write supersedes any stale-handoff finding for this session.
          try {
            recordHandoffWritten(deps.boardDir, name ?? role, opts.transcript, deps.now());
          } catch {
            /* the record only feeds the stale-handoff notice; the write itself succeeded */
          }
          deps.log(
            JSON.stringify({
              ok: true,
              file: r.file,
              stateHash: r.stateHash,
              ...(r.archivedBlocks === undefined
                ? {}
                : { archivedBlocks: r.archivedBlocks, archiveFile: r.archiveFile }),
            }),
          );
        } else {
          // AISDLC-1466: a clear or restart with no handoff written after the last work is named first.
          const session = name ?? role;
          const stale = staleHandoffForRead(deps.boardDir, session, opts.transcript, deps.now());
          // Taken before the read: a regenerating read rewrites the file and would date it now.
          const newerBefore =
            role === 'planner' && !opts.file
              ? newerResumeElsewhere(handoffPath(opts, deps.now()))
              : undefined;
          const r = readGeneratedHandoff(opts);
          const view = argv.includes('--full')
            ? `${r.content.trimEnd()}\n\n${r.file}`
            : briefHandoffView(opts, r);
          // AISDLC-1575: another day's planner handoff may hold a newer RESUME HERE block.
          const newer = newerBefore;
          const newerNote = newer
            ? `## STALE HANDOFF: a newer RESUME HERE block is in ${newer.file} (modified ${newer.mtime}); the file below is ${r.file}. Read ${newer.file} before acting.\n\n`
            : '';
          deps.log(
            `${newerNote}${stale ? `${renderStaleSection(stale, role, session)}\n\n${view}` : view}`,
          );
          if (r.regenerated) {
            process.stderr.write(
              `cli-hierarchy handoff: ${r.file} (was missing or stale; regenerated from live state)\n`,
            );
          }
        }
        return 0;
      }
      case 'transcript': {
        const role = parseRoleFlag(flags.role);
        if (firstPositional(argv) !== 'recall' || !role) {
          process.stderr.write(
            `cli-hierarchy transcript: use 'transcript recall --role <r> [--since-clear | --last-turns N] [--file <path>] [--max-chars N]'\n`,
          );
          return 2;
        }
        const lastTurns = intFlag(flags, 'last-turns');
        const maxChars = intFlag(flags, 'max-chars');
        if (lastTurns === null || maxChars === null) return 2;
        if (flags.previous === 'true') {
          // AISDLC-1466: the transcript a `## STALE HANDOFF` section names.
          const session = flags.name && flags.name !== 'true' ? flags.name : role;
          let rec;
          try {
            rec = readStaleRecord(deps.boardDir, session);
          } catch (err) {
            process.stderr.write(`cli-hierarchy transcript recall: ${(err as Error).message}\n`);
            return 2;
          }
          if (!rec) {
            deps.log(`notice: no stale-handoff record names a previous transcript for ${session}`);
            return 0;
          }
          deps.log(`notice: previous transcript ${rec.previousTranscript}`);
          const r = recallPrevious(rec, lastTurns, maxChars);
          for (const n of r.notices) deps.log(`notice: ${n}`);
          if (r.digest) deps.log(r.digest);
          return 0;
        }
        const src = resolveTranscriptSource(deps, role, flags.name);
        let file = src.file;
        if (flags.file && flags.file !== 'true') {
          file = path.resolve(deps.cwd, flags.file);
          const rel = path.relative(src.archiveDir, file);
          if (rel.startsWith('..') || path.isAbsolute(rel)) {
            process.stderr.write(
              `cli-hierarchy transcript recall: --file must be under ${src.archiveDir}\n`,
            );
            return 2;
          }
        }
        if (!file) {
          deps.log(`notice: no live transcript is registered for ${role}`);
          return 0;
        }
        const r = recallTranscript({
          file,
          window: flags.file
            ? { mode: 'whole' }
            : lastTurns !== undefined
              ? { mode: 'last-turns', turns: lastTurns }
              : { mode: 'pre-clear' },
          ...(maxChars === undefined ? {} : { maxChars }),
        });
        for (const n of r.notices) deps.log(`notice: ${n}`);
        if (r.digest) deps.log(r.digest);
        return 0;
      }
      case 'send': {
        const restartTarget = flags.restart;
        if (restartTarget !== undefined) {
          if (restartTarget === 'true' || !restartTarget) {
            process.stderr.write('cli-hierarchy send: --restart <session> needs a session name\n');
            return 2;
          }
          const by =
            resolveCaller(
              extras.identity ?? createSystemIdentity(deps.boardDir, extras.processLookup),
            )?.name ?? 'operator';
          try {
            writeRestartRequest(deps.boardDir, restartTarget, by, deps.now());
          } catch (err) {
            process.stderr.write(`cli-hierarchy send: ${(err as Error).message}\n`);
            return 1;
          }
          deps.log(JSON.stringify({ ok: true, restartRequested: restartTarget, by }));
          return 0;
        }
        const to = flags.to === 'true' ? '' : (flags.to ?? '');
        const text = flags.text === 'true' ? '' : (flags.text ?? '');
        if (!to || !text) {
          process.stderr.write('cli-hierarchy send: --to and --text are required\n');
          return 2;
        }
        const { roster } = readRosterChecked(deps.boardDir);
        const registry = readSessionRegistry(deps.registryDir);
        const resolveDeps = {
          procStartOf: extras.procStartOf ?? defaultResolveDeps.procStartOf,
          socketExists: extras.socketExists ?? defaultResolveDeps.socketExists,
        };
        try {
          // AISDLC-1464: resolve the target, then refuse: the CLI has no delivery path of its own.
          const target = resolveDeliveryTarget({
            sessions: roster.sessions,
            to,
            text,
            received: readReceivedSenders(deps.boardDir),
            registry,
            deps: resolveDeps,
          });
          process.stderr.write(`cli-hierarchy send: ${noDeliveryPathMessage(target)}\n`);
          deps.log(JSON.stringify({ ok: false, sent: false, ...target }));
        } catch (err) {
          // a received address whose sender no longer resolves is dead: stop accepting it (AISDLC-1392)
          if (err instanceof DeadAddressError) pruneReceivedLog(deps.boardDir, err.deadAddress);
          process.stderr.write(`cli-hierarchy send: ${(err as Error).message}\n`);
        }
        return 1;
      }
      case 'route-decision': {
        const caller = dispatchCaller('route-decision');
        if (!caller.ok) {
          process.stderr.write(`${caller.reason}\n`);
          return 1;
        }
        const route = flags.route;
        const decisionId = flags['decision-id'];
        const to = flags.to;
        if (!decisionId || decisionId === 'true' || !to || to === 'true') {
          process.stderr.write(
            'cli-hierarchy route-decision: --decision-id and --to are required\n',
          );
          return 2;
        }
        if (!DECISION_ID_RE.test(decisionId)) {
          process.stderr.write(
            'cli-hierarchy route-decision: --decision-id must look like DEC-0000\n',
          );
          return 2;
        }
        if (flags['task-id'] !== undefined && !TASK_ID_RE.test(flags['task-id'])) {
          process.stderr.write('cli-hierarchy route-decision: --task-id is not a valid task id\n');
          return 2;
        }
        if (!SAFE_SESSION_NAME.test(to)) {
          process.stderr.write('cli-hierarchy route-decision: --to is not a valid session name\n');
          return 2;
        }
        if (route !== 'operational' && route !== 'design') {
          process.stderr.write(
            'cli-hierarchy route-decision: --route must be operational or design\n',
          );
          return 2;
        }
        deps.emit?.({
          type: 'DecisionRouted',
          decisionId,
          route,
          routedTo: to,
          ...(flags['task-id'] ? { taskId: flags['task-id'] } : {}),
          workerId: caller.name,
        });
        deps.log(JSON.stringify({ ok: true, decisionId, route, routedTo: to }));
        return 0;
      }
      case 'playbook': {
        const caller = dispatchCaller('playbook');
        if (!caller.ok) {
          process.stderr.write(`${caller.reason}\n`);
          return 1;
        }
        const taskId = flags['task'];
        const action = flags['action'];
        if (!taskId || !TASK_ID_RE.test(taskId)) {
          process.stderr.write('cli-hierarchy playbook: --task <task-id> is required\n');
          return 2;
        }
        if (!NAMED_STEPS.includes(action as (typeof NAMED_STEPS)[number])) {
          process.stderr.write(
            `cli-hierarchy playbook: --action must be one of ${NAMED_STEPS.join(', ')}\n`,
          );
          return 2;
        }
        const step = action as (typeof NAMED_STEPS)[number];
        const failure = collectVerdicts(deps.boardDir)
          .filter((v) => v.taskId === taskId && v.outcome !== 'success')
          .at(-1);
        if (!failure) {
          process.stderr.write(
            `cli-hierarchy playbook: ${taskId} has no failure record on the board\n`,
          );
          return 1;
        }
        const repoRoot = path.resolve(flags['work-dir'] ?? deps.cwd);
        const { playbookDeps } = playbookSetup(repoRoot, caller.name);
        const outcome = await runPlaybook(
          sanitizeVerdict(failure).verdict,
          playbookDeps(undefined),
          step,
        );
        deps.log(JSON.stringify({ ok: outcome.result === 'done', outcome }));
        return outcome.result === 'done' ? 0 : 1;
      }
      case 'demo': {
        return await runDemo(firstPositional(argv), flags, createDemoDeps(deps, extras.demo));
      }
      default:
        process.stderr.write(`cli-hierarchy: unknown command '${subcommand}'\n\n${USAGE}`);
        return 2;
    }
  } catch (err) {
    process.stderr.write(`cli-hierarchy: ${(err as Error).message}\n`);
    return 1;
  }
}
