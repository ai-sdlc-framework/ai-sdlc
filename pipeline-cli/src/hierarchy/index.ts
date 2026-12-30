/**
 * Public surface of the session-hierarchy bootstrap.
 */

export { attachEntry, hierarchyAttach, insideTmux } from './attach.js';
export {
  buildVscodeTasks,
  hierarchyTerminals,
  OPEN_ALL_LABEL,
  type TerminalsOptions,
  type TerminalsResult,
} from './terminals.js';
export {
  generateBrief,
  isTrustSensitivePath,
  planBrief,
  renderBrief,
  selectTasks,
  type BriefOptions,
  type BriefPlan,
  type BriefResult,
  type BriefSelection,
  type BriefTask,
  type SequenceGroup,
} from './brief.js';
export {
  BRIEF_BLOCK_KEY,
  GROUP_PATTERN,
  MAX_BRIEF_BYTES,
  MAX_BRIEF_ENTRIES,
  parseBrief,
  renderBriefBlock,
  type BriefEntry,
  type ParsedBrief,
} from './brief-format.js';
export { briefStatus, formatBriefStatus, type BriefProgress } from './brief-status.js';
export {
  briefMessage,
  createTmuxBriefSender,
  notifyDispatch,
  type BriefSender,
} from './brief-notify.js';
export {
  briefToEnqueueEntries,
  findUnresolvedAfter,
  DEFAULT_REPORT_EVERY_MS,
  LOOP_STATE_FILENAME,
  readLoopState,
  runDispatchTick,
  computeNextWake,
  WAKE_ACTIVE_SEC,
  WAKE_IDLE_SEC,
  WAKE_PENDING_SEC,
  readParentHead,
  type WakeReason,
  type ClearReport,
  type LoopDeps,
  type TurnBudgetReview,
  type LoopState,
  type PlannerReport,
  type TickResult,
  type VerdictReport,
} from './dispatch-loop.js';
export {
  classifyHumanAttention,
  fetchHumanAttentionPrs,
  type HumanAttentionRow,
} from './human-attention.js';
export {
  createLander,
  landEligiblePrs,
  readMergeAuthors,
  type LandReport,
} from './land-eligible.js';
export {
  markPrReady,
  markReadyAfterCodeql,
  codeqlRunsOnPullRequests,
  type MarkReadyReport,
} from './mark-ready.js';
export {
  checkStuckPrs,
  listStuckPrs,
  resolveStuckAfterMinutes,
  resolveStuckTimeboxHours,
  type StuckPrRecord,
  type StuckPrRow,
} from './drain-stall.js';
export { buildStuckPrDecision, fileStuckPrDecision } from './stuck-pr-decision.js';
export {
  checkSendTarget,
  createSocketSender,
  pruneReceivedLog,
  readReceivedAddresses,
  readReceivedSenders,
  sendToRoster,
  type SendCheck,
  type SocketSender,
} from './send.js';
export {
  DeadAddressError,
  defaultResolveDeps,
  processStartOf,
  noDeliveryPathMessage,
  resolveDeliveryTarget,
  resolveSessionSocket,
  type ResolvedTarget,
} from './send-resolve.js';
export { resolveThresholds, DEFAULT_CONTEXT_THRESHOLDS } from './thresholds.js';
export {
  boundedHandoffView,
  briefHandoffView,
  collectHandoffState,
  handoffPath,
  readHandoff,
  writeHandoff,
  noteLedger,
  RESUME_COMMANDS,
  type HandoffOptions,
  type HandoffResult,
} from './handoff.js';
export {
  pendingOperatorQuestion,
  recallTranscript,
  recordDyingTranscript,
  resolveTranscriptSource,
} from './transcript-recall.js';
export {
  appendRotationLog,
  checkHandoffProof,
  escalateUnclearedRotation,
  newerResumeElsewhere,
  escalateUnprovenRotation,
  handoffWrittenSince,
  lastResumeHash,
  markRotation,
  resumeBlocks,
  resumeHash,
  rotationBaseline,
  rotationScope,
} from './handoff-proof.js';
export { hierarchyDown, stopSessionWindow, type DownOutcome, type DownResult } from './down.js';
export {
  clearRotateRequest,
  readRotateRequest,
  readRotateRequests,
  writeRotateRequest,
} from './rotate-request.js';
export {
  MESSAGE_REQUEST_DIR,
  settleMessageRequests,
  writeMessageRequest,
  type MessageRequest,
} from './message-request.js';
export {
  acquireRestartLock,
  takeRestartRequests,
  writeRestartRequest,
  type RestartRequest,
} from './restart-lock.js';
export {
  DEFAULT_AFTER_TASK_WAIT_SEC,
  hierarchyApplyLoadout,
  hierarchyRegister,
  hierarchyRestart,
  hierarchyRestartAll,
  holdsInflight,
  type RestartOptions,
  type RestartResult,
} from './restart.js';
export {
  checkDispatchCaller,
  defaultInstallDir,
  defaultInstallGit,
  type DispatchCallerInputs,
  type GitProbe,
  type InstallGit,
} from './dispatch-caller.js';
export { stripGitRedirects } from './git-env.js';
export { createStreamEmitter, type EventEmitter, type HierarchyEvent } from './emit.js';
export { listInflight, type InflightItem } from './inflight.js';
export {
  checkCrossSessionInbound,
  evaluateResourceGate,
  MIN_AVAILABLE_BYTES,
  parseMemInfo,
  parseVmStat,
  managedSettingsFile,
  readSettingsView,
  REQUIRED_INBOUND_VALUE,
  systemResourceSnapshot,
  type InboundCheck,
  type SettingsView,
} from './preflight.js';
export {
  DEFAULT_PROTECTED_BRANCHES,
  checkOwnWorktree,
  checkOwnWorktreeForOperator,
  checkOwnWorktreeStrict,
  isProtectedBranch,
  type ForcePushMode,
} from './lease-policy.js';
export {
  loadOperational,
  loadOperationalPolicy,
  OPERATIONAL_ACTIONS,
  parseOperational,
  parseOperationalPolicy,
  type OperationalAction,
  type OperationalPolicy,
} from './operational.js';
export {
  EXECUTOR_EXITED_CAUSE,
  hierarchyPaneExited,
  installPaneExitHook,
  removePaneExitHook,
  type PaneExitResult,
} from './pane-exit.js';
export {
  hierarchySpawn,
  reapOrphanExecutorSessions,
  executorSessionGone,
  type SpawnOptions,
  type SpawnResult,
} from './spawn.js';
export {
  DEFAULT_EMPTY_QUEUE_HIBERNATE_SEC,
  executorStart,
  type ExecutorStartDeps,
  type ExecutorStartOptions,
  type ExecutorStartResult,
} from './executor-start.js';
export {
  createSystemIdentity,
  assertClaimOwner,
  resolveCallerRole,
  isClaudeCommand,
  requireDispatchCaller,
  resolveCaller,
  CALLER_NEXT_STEP,
  SAFE_SESSION_NAME,
  type CallerCheck,
  type CallerIdentity,
  type CallerSession,
  type IdentityDeps,
} from './caller-identity.js';
export {
  classifyFailure,
  isOwnTaskBranch,
  isSafeTaskPush,
  MECHANICAL_SHAPES,
  REQUEUEABLE_CAUSES,
  REQUIRED_GRANTS,
  runPlaybook,
  STALE_MERGE_REF_CAUSE,
  type Classification,
  type PlaybookAction,
  type PlaybookDeps,
  type RepairFinishDeps,
  NAMED_STEPS,
  type PlaybookOutcome,
} from './playbook.js';
export { checkRepoMatch, rosterProject, type RepoCheck } from './peer-guard.js';
export { findStartedSession, readSessionRegistry, reconcileStartingEntries } from './registry.js';
export {
  mainCheckoutRoot,
  realpathLoose,
  resolveTrustedBoard,
  safeReal,
  trustedPolicyRoot,
  verifiedMainRoot,
  type GitRunner,
} from './trusted-root.js';
export {
  emptyRoster,
  isLegacyLayoutEntry,
  readRoster,
  defaultProjectForBoard,
  readRosterChecked,
  ROSTER_FILENAME,
  rosterPath,
  unsafeEntryReason,
  writeRoster,
} from './roster.js';
export {
  formatAge,
  formatStatus,
  hasStuckViolation,
  hierarchyStatus,
  type LiveState,
  type StatusResult,
  type StatusRow,
} from './status.js';
export {
  attachTmuxSession,
  buildGitEnv,
  createGitRunner,
  createSystemRunner,
  DEFAULT_GIT_PUSH_TIMEOUT_MS,
  DEFAULT_GIT_TIMEOUT_MS,
  killProcessGroup,
  type GitRunnerOptions,
} from './system-runner.js';
export {
  HIERARCHY_TMUX_SESSION,
  type AsyncCommandRunner,
  type CommandResult,
  type CommandRunner,
  type HierarchyDeps,
  type HierarchyRole,
  type RegistrySession,
  type ResourceSnapshot,
  type Roster,
  type RoleLoadout,
  type RosterEntry,
  type RosterStatus,
} from './types.js';
export {
  buildCatalogue,
  changedSettings,
  loadoutArgs,
  loadoutDeps,
  readSessionsSection,
  resolveLoadout,
  type ResolvedLoadout,
} from './loadout.js';
export {
  EXTENSION_KINDS,
  listExtensions,
  showExtension,
  type ExtensionDetail,
  type ExtensionItem,
  type ExtensionList,
} from './extensions.js';
export {
  buildClaudeCommand,
  DEFAULT_PLANNER_MODE,
  findForeignSessions,
  hasLaunchEnv,
  hierarchyUp,
  type UpOptions,
  type UpResult,
} from './up.js';
export {
  executorNames,
  GREEK_LETTERS,
  isValidSessionName,
  isValidTaskId,
  MAX_EXECUTORS,
  parseExecutorCount,
  PROJECT_SEPARATOR,
  qualifiedName,
  roleOfDefaultName,
  sanitizeProject,
  shellQuote,
  splitSessionName,
} from './validate.js';

export {
  IDLE_WITH_CLAIM_CAUSE,
  findOpenPrNumber,
  paneHasLiveNextStep,
  reapStalledClaims,
  type StalledReport,
} from './stall.js';
export {
  DEFAULT_STALL_NOTICE_MINUTES,
  runStallNotice,
  desktopNotice,
  type StallNoticeResult,
} from './stall-notice.js';
export { paneInfo, paneTail } from './tmux.js';
export {
  DEFAULT_WEBHOOK_PORT,
  WEBHOOK_PORT_ENV,
  WEBHOOK_SECRET_ENV,
  formatWebhookStatus,
  parseFeed,
  trackPrActivity,
  webhookDown,
  webhookGate,
  webhookHealth,
  webhookPersistence,
  webhookServe,
  webhookStatus,
  webhookUp,
  type WebhookHealth,
  type WebhookStatus,
} from './webhook.js';
export { catalogWebhookEscalation, stallChannelNotifier } from './webhook-health.js';
export { makeWebhookRepair } from './webhook-repair.js';
export { resolveWebhookSecret, webhookSecretPath } from './webhook-secret.js';
export { rotateWebhookSecret } from './webhook-rotate.js';

export { HOLD_FILENAME, clearHold, readHold, writeHold, type Hold } from './hold.js';
export {
  formatLastTick,
  hostTickStale,
  hostWatchCheck,
  lastTickInfo,
  startHostWatch,
} from './host-liveness.js';
export {
  DEFAULT_SCHEDULER_TIMEOUT_MS,
  type SchedulerBoardView,
  type SchedulerConfig,
  type SchedulerPlugin,
  type SchedulerTickContext,
} from './scheduler-hook.js';

// RFC-0066 phase 1 (AISDLC-1554): the read seam, also published as `@ai-sdlc/pipeline-cli/hierarchy`.
export {
  readBoardCounts,
  readBoardItems,
  readHeldPrs,
  readPaneTail,
  readRoster as readRosterPage,
  readSessionStatus,
  readWatchdogSummary,
  type BoardItem,
  type BoardItemState,
  type BoardItemsOptions,
  type Page,
  type PageOptions,
  type ReadTarget,
} from './read.js';
export { formatKept, readHierarchyStatus, repairHierarchy } from './status.js';
