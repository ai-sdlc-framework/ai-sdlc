/**
 * @ai-sdlc/pipeline-cli — public entry point.
 *
 * Re-exports the public surface (types, runtime, step functions, composite
 * `executePipeline`) so consumers import one place:
 *
 *   import {
 *     executePipeline,
 *     MockSpawner,
 *     validateTask,
 *     // ... etc
 *   } from '@ai-sdlc/pipeline-cli';
 */

export * from './types.js';
export * from './runtime/index.js';
export * from './steps/index.js';
export * from './routing/index.js';
export * from './deps/index.js';
export { executePipeline } from './execute-pipeline.js';

// RFC-0049 - judgment layer context builder (log, cache, events sinks).
export * from './judgment/index.js';

// Staged review: plan schema validation, baseline checklist, fallback plan, base-ref limits.
export * from './review-plan/index.js';

// Staged review: risk map (deterministic facts, structural facts, judgment request).
export * from './review-risk-map/index.js';

// Staged review: planner and synthesizer prompts, rank budgets, finding grounding.
export * from './review-synth/index.js';

// Staged review set: phases, production probe adapters and their file-scope sandbox, leaves.
export * from './review-staged/index.js';

// RFC-0015 Phase 1 — autonomous-pipeline orchestrator (AISDLC-169.1).
export {
  buildOrchestratorStatus,
  defaultOrchestratorConfig,
  DEFAULT_MAX_CONCURRENT as ORCHESTRATOR_DEFAULT_MAX_CONCURRENT,
  DEFAULT_TICK_INTERVAL_SEC as ORCHESTRATOR_DEFAULT_TICK_INTERVAL_SEC,
  isOrchestratorEnabled,
  ORCHESTRATOR_FLAG,
  orchestratorDisabledMessage,
  OrchestratorDisabledError,
  runOrchestratorLoop,
  runOrchestratorTick,
  type DispatchFn as OrchestratorDispatchFn,
  type EscalateFn as OrchestratorEscalateFn,
  type EscalationRecord as OrchestratorEscalationRecord,
  type FrontierFn as OrchestratorFrontierFn,
  type OrchestratorAdapters,
  type OrchestratorConfig,
  type OrchestratorStatus,
  type OrchestratorTickResult,
  type TaskDispatchOutcome,
} from './orchestrator/index.js';

// AISDLC-142 — incremental review primitives (skip / delta-only / full).
// AISDLC-146 — HMAC-signed v2 markers (Layer 2 defense-in-depth).
export {
  buildAutoApprovedVerdict,
  collectChangedFileDeltaEntries,
  computeContentHashV3,
  decideIncrementalReview,
  DEFAULT_MAX_DELTA_LINES,
  findMarkerInComments,
  formatMarker,
  MARKER_HMAC_SECRET_ENV,
  MARKER_PREFIX,
  MARKER_SUFFIX,
  parseMarker,
  parseNumstatForDelta,
  type ChangedFileDeltaEntry,
  type DecideInputs,
  type DeltaStats,
  type IncrementalDecision,
  type IncrementalReason,
  type MarkerPayload,
  type MarkerVersion,
  type RunGit,
} from './incremental-review/incremental.js';

// AISDLC-141 — conditional review classifier (RFC-0010 §12).
export {
  ALL_REVIEWERS,
  appendCalibrationEntry,
  decideFromInvocationFailure,
  decideFromRulesetOutput,
  defaultRulesetDecision,
  parseNumstat,
  parsePathsFile,
  parseUnifiedDiff,
  type CalibrationLogEntry,
  type ClassifierDecision,
  type ClassifierOutput,
  type DiffSummary,
  type FellOpenReason,
  type ReviewerName,
} from './classifier/classifier.js';

// AISDLC-147 patch 2 — Anthropic API budget-exhaustion classifier.
export {
  BUDGET_EXHAUSTED_SUBSTRINGS,
  classifyOneReviewer,
  classifyReviewerOutputs,
  type AggregateDecision,
  type BudgetClassification,
  type ClassifiedReviewer,
  type ReviewerClassification,
  type ReviewerRawOutput,
} from './classifier/budget-classifier.js';

// RFC-0035 Phase 1 — Decision Catalog substrate (AISDLC-285).
export {
  appendDecisionEvent,
  DECISION_CATALOG_FLAG,
  decisionCatalogDisabledMessage,
  DECISION_EVENT_TYPES,
  DECISION_LIFECYCLES,
  DECISION_SOURCES,
  DECISION_TIERS,
  formatDecisionId,
  isDecisionCatalogEnabled,
  isValidDecisionId,
  listDecisions,
  makeDecisionOpenedEvent,
  nextDecisionId,
  projectAll as projectAllDecisions,
  projectDecision,
  readDecisionEvents,
  resolveDecisionsDir,
  resolveEventLogPath,
  validateDecisionEvent,
  type Decision,
  type DecisionCapacity,
  type DecisionEvent,
  type DecisionEventEnvelope,
  type DecisionEventType,
  type DecisionLifecycle,
  type DecisionMetadata,
  type DecisionOpenedEvent,
  type DecisionOption,
  type DecisionRouting,
  type DecisionSource,
  type DecisionSpec,
  type DecisionStatus,
  type DecisionTier,
} from './decisions/index.js';

// RFC-0011 Phase 2a — Definition-of-Ready Stage A.
export {
  evaluateIssue,
  STAGE_A_PERF_BUDGET_MS,
  EVALUATOR_VERSION,
  DEFAULT_RESOLVERS,
  resolveReference,
  extractReferences,
  fileExistenceResolver,
  githubIssueResolver,
  urlHeadResolver,
  type IssueInput,
  type StageAVerdict,
  type GateEvaluation,
  type GateId,
  type GateVerdict,
  type GateConfidence,
  type GateSeverity,
  type GateStage,
  type OverallVerdict,
  type Reference,
  type ResolveResult,
  type Resolver,
  type ResolverOpts,
} from './dor/index.js';

// RFC-0041 Phase 1 (AISDLC-377.1) — Dispatch Board protocol + in-session-agent Worker.
// RFC-0041 Phase 1.5 (AISDLC-377.2) — iteration mechanism (resume signal + budget enforcement).
// RFC-0041 Phase 2 (AISDLC-377.3) — Worker Supervisor + cost-warning hook.
export {
  acquirePidLock as dispatchAcquirePidLock,
  buildClaudeArgv as dispatchBuildClaudeArgv,
  buildManifestPrompt as dispatchBuildManifestPrompt,
  CALIBRATION_FLOOR as DISPATCH_COST_CALIBRATION_FLOOR,
  claimNext as dispatchClaimNext,
  collectVerdicts as dispatchCollectVerdicts,
  createCostWarningState as dispatchCreateCostWarningState,
  createSupervisorState as dispatchCreateSupervisorState,
  DEFAULT_BOARD_DIR as DISPATCH_DEFAULT_BOARD_DIR,
  DEFAULT_HEARTBEAT_STALE_MS as DISPATCH_DEFAULT_HEARTBEAT_STALE_MS,
  DEFAULT_ITERATION_BUDGET as DISPATCH_DEFAULT_ITERATION_BUDGET,
  DEFAULT_PER_TASK_USD as DISPATCH_DEFAULT_PER_TASK_USD,
  ensureBoardDirs as dispatchEnsureBoardDirs,
  estimateClaudePShellCost as dispatchEstimateClaudePShellCost,
  formatCostWarning as dispatchFormatCostWarning,
  isProcessAlive as dispatchIsProcessAlive,
  isSupervisorMissing as dispatchIsSupervisorMissing,
  maybeEmitCostWarning as dispatchMaybeEmitCostWarning,
  peekQueue as dispatchPeekQueue,
  probeIterationBudget as dispatchProbeIterationBudget,
  readHeartbeat as dispatchReadHeartbeat,
  readPidFile as dispatchReadPidFile,
  readResumeSignal as dispatchReadResumeSignal,
  releaseInflight as dispatchReleaseInflight,
  releasePidLock as dispatchReleasePidLock,
  removeResumeSignal as dispatchRemoveResumeSignal,
  removeVerdict as dispatchRemoveVerdict,
  runSupervisorTick as dispatchRunSupervisorTick,
  sweepStaleHeartbeats as dispatchSweepStaleHeartbeats,
  writeDiagnostic as dispatchWriteDiagnostic,
  writeHeartbeat as dispatchWriteHeartbeat,
  writeIterationExhaustedDiagnostic as dispatchWriteIterationExhaustedDiagnostic,
  writeManifest as dispatchWriteManifest,
  writeResumeSignal as dispatchWriteResumeSignal,
  writeVerdict as dispatchWriteVerdict,
  buildClaudePInitialArgv as dispatchBuildClaudePInitialArgv,
  buildClaudePResumeArgv as dispatchBuildClaudePResumeArgv,
  DEFAULT_RESUME_AGENT as DISPATCH_DEFAULT_RESUME_AGENT,
  extractSessionIdFromClaudeOutput as dispatchExtractSessionIdFromClaudeOutput,
  type BuildClaudePInitialArgvOpts as DispatchBuildClaudePInitialArgvOpts,
  type BuildClaudePResumeArgvOpts as DispatchBuildClaudePResumeArgvOpts,
  type BoardSubdir as DispatchBoardSubdir,
  type ClaimResult as DispatchClaimResult,
  type CostEstimate as DispatchCostEstimate,
  type CostWarningState as DispatchCostWarningState,
  type DispatchManifest,
  type DispatchVerdict,
  type InflightHeartbeat as DispatchInflightHeartbeat,
  type ManifestWorkerKind as DispatchManifestWorkerKind,
  type MaybeEmitOptions as DispatchMaybeEmitOptions,
  type PidLockResult as DispatchPidLockResult,
  type QueueCounts as DispatchQueueCounts,
  type ResumeSignal as DispatchResumeSignal,
  type SupervisorMissingProbe as DispatchSupervisorMissingProbe,
  type SupervisorSpawn as DispatchSupervisorSpawn,
  type SupervisorState as DispatchSupervisorState,
  type SupervisorTickOptions as DispatchSupervisorTickOptions,
  type SupervisorTickResult as DispatchSupervisorTickResult,
  type SweepResult as DispatchSweepResult,
  type VerdictOutcome as DispatchVerdictOutcome,
  type VerificationStatus as DispatchVerificationStatus,
  type WorkerKind as DispatchWorkerKind,
} from './dispatch/index.js';

// Follow-up rule for completed backlog tasks — shared by the pre-push script
// (`scripts/check-followups.mjs`) and the plugin's `task_complete` tool.
export {
  checkFollowups,
  formatFollowupViolations,
  type FollowupCheckOptions,
  type FollowupCheckResult,
  type FollowupViolation,
} from './backlog/followup-rule.js';

// RFC-0061 clean-replay carry-forward rule, consumed by the verdict check (AISDLC-1170).
export {
  cleanReplayCarriesForward,
  findCarriedVerdict,
  GitTooOldError,
  type CarryForwardResult,
  type ReplaySubject,
} from './attestation/clean-replay.js';

// Required consumer configuration manifest: init, execute preflight, doctor and
// SessionStart share one list (AISDLC-910).
export {
  CONFIG_VERSION_PATH,
  INIT_COMMAND,
  REQUIRED_CONFIG_MANIFEST,
  compareVersions,
  configPreflight,
  configVersionNotice,
  formatMissingConfig,
  formatMissingEntry,
  missingConfigEntries,
  newestConfigVersion,
  readConfigVersion,
  scaffoldConfig,
  writeConfigVersion,
  type ConfigEntry,
  type ConfigPrompt,
  type ScaffoldOptions,
  type ScaffoldResult,
} from './config-manifest/manifest.js';

// RFC-0033 — the readers the orchestrator's governance report reuses.
export * as governanceInputs from './governance-inputs.js';

// RFC-0074 — the Codex preflight `doctor` runs now and the task run later.
export * from './codex/preflight.js';
