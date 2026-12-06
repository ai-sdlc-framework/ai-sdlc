/**
 * Orchestrator polling loop — RFC-0015 Phase 1 (bare loop) + Phase 3
 * (pre-dispatch admission filters).
 *
 * Polling driver that reads the dispatch frontier (AISDLC-117 / RFC-0014),
 * runs the three §4.3 admission filters against each candidate, dispatches
 * the survivors via `executePipeline()` (RFC-0012 Tier 2), and escalates
 * unknown failures by tagging the relevant PR with `needs-human-attention`
 * (RFC-0015 §13 Q1 layer A + Q8 catch-all).
 *
 * Phase 1 shipped the bare loop. Phase 3 (this revision) adds:
 *   - Three pre-dispatch filters (dependency / DoR / external-deps) per
 *     RFC §4.3 — see `./filters/`.
 *   - Filter-trace logging on every evaluated candidate (Part B of the
 *     Phase 3 task spec).
 *   - `OrchestratorAwaitingExternal` + sibling `OrchestratorBlockedBy*`
 *     events on the tick result (Part C; Phase 4 / AISDLC-169.4 plumbs
 *     these into `events.jsonl`).
 *   - In-memory stuck-candidate counter (>5 ticks of the same skip → emit
 *     `OrchestratorStuckCandidate`). Persistence to
 *     `$ARTIFACTS_DIR/_orchestrator/state.json` is deferred to Phase 4
 *     alongside the events.jsonl writer; v1 resets the counter on restart.
 *   - Exponential-backoff sleep cadence (Q3 + Q5 resolution): base
 *     `tickIntervalSec` doubled per consecutive idle tick, capped at 5min,
 *     reset on dispatch OR new-task arrival. Idle reasons distinguished by
 *     event type (`OrchestratorIdleNoWork` vs `OrchestratorIdleAllFiltered`).
 *
 * Out of scope (deferred):
 *   - No catalogued failure-recovery handlers (Phase 2 / AISDLC-169.2 —
 *     in-flight on PR #224).
 *   - No events.jsonl writer or `cli-status --orchestrator` view
 *     (Phase 4 / AISDLC-169.4).
 *
 * What Phase 1 DOES guarantee:
 *   1. The loop honors `AI_SDLC_AUTONOMOUS_ORCHESTRATOR=experimental` — when
 *      the flag is unset the loop refuses to start and exits cleanly.
 *   2. Every dispatch flows through `executePipeline()` so it inherits the
 *      worktree allocation, sentinel write, finalize sequence (idempotent per
 *      RFC §13 Q2), and cleanup hook from RFC-0010 / RFC-0012 — no parallel
 *      worktree management code.
 *   3. Any exception escaping `executePipeline()` is captured, the failing
 *      task ID + error is recorded as an `UnknownFailureMode` escalation,
 *      and the PR (if one was opened before the throw) is tagged via the
 *      injected `EscalateFn`. The loop continues to the next tick — a
 *      single bad task never crashes the loop.
 *   4. SIGINT / SIGTERM drain the in-flight dispatch and exit cleanly.
 *
 * Adapters (`DispatchFn`, `FrontierFn`, `EscalateFn`) are dependency-injected
 * so unit tests can drive the loop without git/gh/spawner side effects.
 *
 * @module orchestrator/loop
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  dispatchResultToSubagentResult,
  readDispatchResult,
  type DispatchResult,
} from '../runtime/spawners/dispatch-result.js';

import { buildDependencyGraph, frontier, type DependencyGraph } from '../deps/dependency-graph.js';
import { sortFrontierByEffectivePriority } from '../deps/dispatch.js';
import { executePipeline } from '../execute-pipeline.js';
import { resolveArtifactsDir } from '../routing/artifacts-dir.js';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { defaultSpawner } from '../runtime/default-spawner.js';
import { runExecuteCommand, type ExecuteCommandResult, type SpawnerKind } from '../cli/execute.js';
import { findTaskFile, parseSimpleYaml } from '../steps/01-validate.js';
import { sweepMergedWorktrees } from '../steps/00-sweep.js';
import {
  DEFAULT_LOGGER,
  type PipelineLogger,
  type PipelineOutcome,
  type PipelineResult,
  type SubagentSpawner,
} from '../types.js';
import { writeEvent, type OrchestratorEvent } from './events.js';
import { computeDurationMs } from './profiling.js';
import { isOrchestratorEnabled, orchestratorDisabledMessage } from './feature-flag.js';
import {
  applyHcCost,
  extractMaxBudgetUsd,
  formatHcCostAdmissionLine,
  loadHcCostConfig,
  type HcCostConfig,
} from './hc-cost.js';
import { formatFilterTrace, runFilterChain } from './filters/index.js';
import { readLatestVerdictForTask } from './filters/dor-readiness.js';
import { emitDorDecisions } from '../decisions/dor-bridge.js';
import type { FilterChainResult } from './filters/types.js';
import {
  claimInFlight,
  isInFlight,
  makeInFlightMap,
  reconstructInFlightFromWorktrees,
  releaseInFlight,
  type InFlightMap,
} from './in-flight.js';
import {
  loadFailurePatternCatalogue,
  runPlaybook,
  WorkerStateTracker,
  type FailurePatternCatalogue,
  type FailureSignal,
  type PlaybookEvent,
  type WorkerContext,
} from './playbook/index.js';
import { rollbackDispatch, type RollbackResult } from './rollback.js';
// RFC-0025 §13 OQ-6 / Phase 5 (AISDLC-306) — when the playbook falls through
// to UnknownFailureMode, the framework has hit a `framework-coverage-gap`.
// Record an RFC-0024 capture (`triage: tbd`) so the operator triages via the
// standard RFC-0024 rubric; auto-quarantine is delegated to `maybeRollback()`.
import { recordFrameworkCoverageGap } from '../tui/analytics/coverage-gap.js';
import { loadQualityMonitoringConfig } from '../tui/analytics/quality-monitoring-config.js';
import { buildJudgmentContext } from '../judgment/context.js';
import { attachAdvisoryFailureClass } from '../judgment/failure-class.js';
import type { FailureClass } from '../tui/analytics/quality-classifier.js';
import type { EvaluateJudgmentContext } from '@ai-sdlc/reference';
import {
  countCheckpointCommits,
  countCommitsBeyondMain,
  detectRecoverableWorktree,
} from './checkpoint.js';
import type {
  DispatchFn,
  EscalateFn,
  EscalationRecord,
  FrontierFn,
  OrchestratorBlockedByBlastRadiusOverlapEvent,
  OrchestratorBlockedByDispatchabilityEvent,
  OrchestratorBlockedByOpenPullRequestEvent,
  OrchestratorBlockedEvent,
  OrchestratorConfig,
  OrchestratorFilterEvent,
  OrchestratorTaskResumedEvent,
  PipelineFailureDetail,
  PipelineOutcomeDetail,
  RichDispatchResult,
  UmbrellaDispatchFn,
  OrchestratorIdleEvent,
  OrchestratorStatus,
  OrchestratorStuckCandidateEvent,
  OrchestratorTaskAlreadyInFlightEvent,
  OrchestratorTaskBlockedEvent,
  OrchestratorTickResult,
  TaskDispatchOutcome,
} from './types.js';

export const DEFAULT_TICK_INTERVAL_SEC = 30;
export const DEFAULT_MAX_CONCURRENT = 1;
export const ORCHESTRATOR_SPAWNER_ENV = 'AI_SDLC_ORCHESTRATOR_SPAWNER';
/** RFC-0015 Phase 3 (Q3/Q5) — exponential backoff caps the idle sleep at 5min. */
export const MAX_IDLE_SLEEP_SEC = 5 * 60;
/** RFC-0015 §4.3 — emit `OrchestratorStuckCandidate` after this many consecutive skips. */
export const STUCK_CANDIDATE_THRESHOLD = 5;

/**
 * AISDLC-177 — pipeline outcomes that left a Step 4 side-effect on disk
 * (status flip + sentinel + worktree) AND require the orchestrator to
 * roll the side-effects back. Outcomes NOT in this set either never
 * dispatched (`task-already-in-flight`, filter rejection) or completed
 * successfully (`approved`, `needs-human-attention` — the latter parks
 * the PR for a human and INTENTIONALLY leaves the worktree in place so
 * the operator can iterate from where the dev stopped).
 *
 * AISDLC-242 — `aborted` is intentionally EXCLUDED from this set.
 * An `aborted` outcome (killed by SIGTERM/SIGKILL/watchdog or network
 * blip) is classified as a RECOVERABLE abort: the worktree is preserved
 * so the next tick can resume from the dev's partial work. The matching
 * `OrchestratorTaskAbortedRecoverable` event is emitted in its place.
 * Use `UNRECOVERABLE_OUTCOMES` for the set that DOES include `aborted`
 * only when you explicitly want to roll back killed sessions.
 */
export const ROLLBACK_OUTCOMES: ReadonlySet<PipelineOutcome | 'unknown-failure'> = new Set([
  'developer-failed',
  'developer-json-contract-violated',
  'unknown-failure',
]);

/**
 * AISDLC-242 — the `aborted` outcome is classified as RECOVERABLE by
 * default (the worktree is preserved for resume). This set is exported for
 * callers that need to check whether a given outcome should trigger the
 * recoverable-abort path rather than a full rollback.
 */
export const RECOVERABLE_ABORT_OUTCOMES: ReadonlySet<PipelineOutcome | 'unknown-failure'> = new Set(
  ['aborted'],
);

/** Build the default config — callers can override individual fields. */
export function defaultOrchestratorConfig(
  overrides: Partial<OrchestratorConfig> = {},
): OrchestratorConfig {
  return {
    workDir: process.cwd(),
    tickIntervalSec: DEFAULT_TICK_INTERVAL_SEC,
    maxConcurrent: DEFAULT_MAX_CONCURRENT,
    maxTicks: null,
    dryRun: false,
    ...overrides,
  };
}

export interface OrchestratorAdapters {
  /**
   * Judgment-layer context for advisory labels. When omitted the loop builds one
   * from the repo config; a disabled layer abstains and changes nothing.
   */
  judgment?: EvaluateJudgmentContext;
  /** Frontier source — defaults to a `cli-deps frontier`-equivalent in-process call. */
  frontier?: FrontierFn;
  /** Dispatcher — defaults to a real `executePipeline()` call. */
  dispatch?: DispatchFn;
  /**
   * AISDLC-229 — umbrella dispatcher. When set, overrides `dispatch`. The
   * tick loop calls this and populates `outcomes[i].pipeline` and
   * `outcomes[i].failure` from the richer return type. Tests that inject a
   * plain `dispatch` adapter use the legacy path and leave `pipeline` /
   * `failure` undefined. Production uses `buildDefaultUmbrellaDispatch()`.
   */
  umbrellaDispatch?: UmbrellaDispatchFn;
  /** Escalation hook — defaults to a REST `needs-human-attention` label shell-out. */
  escalate?: EscalateFn;
  /** Sleeper — defaults to `setTimeout`. Tests inject a synchronous resolve. */
  sleep?: (ms: number) => Promise<void>;
  /** Logger — defaults to console. */
  logger?: PipelineLogger;
  /**
   * Usage-ledger ingestion trigger, called once at the start of every tick.
   * Must return immediately (production launches a detached, time-limited
   * child). Failures are swallowed. Left unset in tests so no tick reads the
   * real transcripts directory.
   */
  usageIngest?: () => void;
  /**
   * Optional injected `SubagentSpawner` for the default dispatcher. Tests
   * usually override `dispatch` directly instead of going through this.
   */
  spawner?: SubagentSpawner;
  /**
   * AISDLC-229 / AISDLC-352 — spawner kind for the umbrella dispatcher.
   * Defaults to `'claude'` (subscription billing via `claude -p`, AISDLC-352).
   * Override via the `AI_SDLC_ORCHESTRATOR_SPAWNER` env var or by injecting
   * this field directly (tests).
   *
   * RFC-0041 Phase 3.3 (AISDLC-377.6) removed the legacy `claude-cli` inline-
   * manifest spawner kind. The supported kinds are now `mock`, `api-key`,
   * `claude`, and `codex`.
   */
  umbrellaSpawnerKind?: SpawnerKind;
  /**
   * AISDLC-229 — umbrella executor. When provided, overrides the default
   * `runExecuteCommand` call. Tests inject a stub to avoid spawning a real
   * process. The function receives the task ID, spawner kind, and an optional
   * options bag carrying per-dispatch overrides (e.g. AISDLC-373
   * `taskFilePathOverride` from `--task-from-file`) and returns an
   * `ExecuteCommandResult`. The third argument is OPTIONAL so existing tests
   * with the legacy `(taskId, spawnerKind) =>` signature continue to type-check.
   */
  umbrellaExecutor?: (
    taskId: string,
    spawnerKind: SpawnerKind,
    opts?: { taskFilePathOverride?: string },
  ) => Promise<ExecuteCommandResult>;
  /** Optional injected `Runner` for the default frontier + escalate paths. */
  runner?: Runner;
  /**
   * RFC-0015 Phase 2 — failure-pattern catalogue. Defaults to the
   * on-disk `.ai-sdlc/orchestrator-failure-patterns.yaml` (or the bundled
   * default catalogue when the file is missing). Tests inject a
   * synthetic catalogue with overridden budgets.
   */
  catalogue?: FailurePatternCatalogue;
  /**
   * RFC-0015 Phase 2 — when true, the loop persists per-worker state
   * files to `$ARTIFACTS_DIR/_orchestrator/workers/<id>.state.json` for
   * forensic + Phase 4 `cli-status --orchestrator` consumption. Tests
   * set false to keep state in memory.
   */
  persistWorkerState?: boolean;
  /**
   * RFC-0015 Phase 4 — orchestrator session UUID. Stable across all
   * ticks within a single `runOrchestratorLoop()` invocation; stamped
   * onto every emitted `OrchestratorEvent` so consumers can correlate
   * events from one process even when the date-rotated events file
   * rolls over mid-run. Tests inject a deterministic value;
   * `runOrchestratorLoop()` mints one via `crypto.randomUUID()` when
   * unset.
   */
  runId?: string;
  /**
   * RFC-0015 Phase 4 — events sink. Defaults to the on-disk
   * date-rotated `events.jsonl` writer (`writeEvent()` from `./events.js`).
   * Tests inject a synchronous capturer to assert the per-tick event
   * sequence without touching the filesystem.
   *
   * Best-effort by contract: a thrown sink is swallowed so the
   * orchestrator hot loop is never crashed by an observability hiccup.
   */
  emitEvent?: (event: OrchestratorEvent) => void;
  /**
   * RFC-0015 Phase 3 + Phase 4 — artifacts directory override. Used by:
   *   - the default events writer (Phase 4) for the JSONL rotation root.
   *   - the DoR + external-deps filters (Phase 3) to scope the calibration
   *     log + clearance file.
   * Falls back to `$ARTIFACTS_DIR` env then `<workDir>/artifacts`. Tests
   * point this at a tmpdir to keep filter state + events out of the
   * operator's real `./artifacts/`.
   */
  artifactsDir?: string;
  /**
   * RFC-0015 Phase 3 — graph loader for the pre-dispatch filter chain.
   * Defaults to building a fresh graph from disk on every tick (matches the
   * baseline frontier loader). Tests inject a pre-built graph so they
   * don't have to materialise backlog/ files.
   */
  graphLoader?: () => DependencyGraph;
  /**
   * RFC-0015 Phase 3 — frontmatter `labels:` loader for the DoR filter's
   * `dor-bypass` check. Defaults to reading the on-disk task file. Tests
   * inject a pure map so they don't have to materialise backlog files.
   */
  taskLabelsLoader?: (taskId: string) => readonly string[];
  /**
   * AISDLC-243 — frontmatter `dispatchable:` loader for the Dispatchability
   * filter. Defaults to reading the on-disk task file. Tests inject a pure
   * map so they don't have to materialise backlog files. Returns undefined
   * when the field is absent (backward-compatible with tasks predating this
   * field — absent means dispatchable:true). Returns a pair of
   * `[dispatchable, dispatchableReason]` so both values can be loaded in one
   * file read.
   */
  taskDispatchableLoader?: (taskId: string) => {
    dispatchable: boolean | undefined;
    dispatchableReason: string | undefined;
  };
  /**
   * AISDLC-223 — frontmatter `blocked:` loader for the Blocked filter.
   * Defaults to reading the on-disk task file. Tests inject a pure map
   * so they don't have to materialise backlog files. Returns undefined
   * when the field is absent (backward-compatible).
   */
  taskBlockedLoader?: (
    taskId: string,
  ) => import('./filters/blocked.js').BlockedFrontmatter | undefined;
  /**
   * AISDLC-231 — options forwarded to the `BlastRadiusOverlap` filter.
   * Tests inject stubs (`computeBlastRadiusFiles`, `listOpenPRs`,
   * `repoRoot`) to drive the filter without filesystem or network access.
   * When undefined the filter uses defaults (reads `references:` frontmatter
   * from `<workDir>/backlog/`, scans `.worktrees/` sentinels, calls `gh`).
   *
   * Typed as `Omit<..., 'taskId'>` so the adapter cannot supply a stray
   * `taskId` that would override the per-candidate id injected by the loop.
   * The chain spreads these opts BEFORE setting `taskId` so the candidate's
   * own id always wins (enforced in chain.ts).
   */
  blastRadiusOverlapOpts?: Omit<
    import('./filters/blast-radius-overlap.js').CheckBlastRadiusOverlapOpts,
    'taskId'
  >;
  /**
   * AISDLC-283 — options forwarded to the `AlreadyInFlight` filter.
   * Tests inject `{ detectSubprocess: false, listOpenPRs: () => [] }` to
   * keep the filter hermetic (no real `ps` or `gh` calls). When undefined the
   * filter uses defaults (reads `AI_SDLC_ORCHESTRATOR_DETECT_SUBPROCESS` env,
   * calls `gh pr list`, and runs `ps -ax` on Darwin/Linux).
   *
   * Typed as `Omit<..., 'taskId'>` so the adapter cannot supply a stray
   * `taskId` that would override the per-candidate id injected by the chain.
   */
  alreadyInFlightOpts?: Omit<
    import('./filters/already-in-flight.js').CheckAlreadyInFlightOpts,
    'taskId'
  >;
  /**
   * AISDLC-361 — options forwarded to the `OpenPullRequestExists` filter.
   * Tests inject `listOpenPRsByBranch` and a pre-populated `prListCache` to
   * stay hermetic (no real `gh pr list` calls). Production leaves this
   * undefined and the filter calls `gh pr list --head <branch> --state open`.
   *
   * `prListCache` is the tick-scoped cache: a Map keyed by branch name,
   * pre-populated by the test or empty at tick start. The loop creates a
   * fresh empty cache when `prListCache` is not injected, ensuring at most
   * one gh call per branch per tick (AC #2).
   *
   * Typed as `Omit<..., 'taskId' | 'taskTitle' | 'workDir'>` so the adapter
   * does not need to know which task is being evaluated — the loop injects
   * `taskId`, `taskTitle`, and `workDir` per-candidate.
   */
  openPRExistsOpts?: Pick<
    import('./filters/open-pull-request-exists.js').CheckOpenPullRequestExistsOpts,
    'listOpenPRsByBranch' | 'prListCache'
  >;
  /** RFC-0015 Phase 3 — wall-clock for event timestamps. Defaults to `Date.now()`. */
  now?: () => Date;
  /**
   * RFC-0015 Phase 3 — pre-loaded operator clearance set for external deps
   * (`<artifactsDir>/_orchestrator/cleared-external-deps.json` content as a
   * pre-built `Set<'<taskIdLower>::<externalDepId>'>`). When undefined the
   * external-deps filter walks the file directly.
   */
  clearedExternalKeys?: ReadonlySet<string>;
  /**
   * RFC-0015 Phase 3 — explicit calibration log path used by the DoR
   * filter. When undefined the DoR filter resolves
   * `<artifactsDir>/_dor/calibration.jsonl` per the conventional layout.
   */
  calibrationLogPath?: string;
  /**
   * AISDLC-225 — consumer-bridge continuation path. When set, the tick loop
   * reads the dispatch-result.json at this path and uses it as the dispatch
   * result for the admitted task instead of re-dispatching. This is the
   * second half of the inline-spawner protocol: the slash command body writes
   * the Agent result, then re-invokes `cli-orchestrator tick
   * --continue-from-result <path>` to advance the pipeline to Steps 6+.
   *
   * The path is passed by the CLI's `--continue-from-result` flag. When
   * undefined (the common case), the tick dispatches normally.
   */
  continueFromResultPath?: string;
  /**
   * RFC-0015 Phase 3 — per-task stuck-candidate counter shared across ticks.
   * The loop increments per skip + emits `OrchestratorStuckCandidate` once
   * the count crosses `STUCK_CANDIDATE_THRESHOLD`. Reset on the candidate's
   * next admission (or removal from the frontier). v1 keeps this in memory;
   * Phase 4 will persist to `$ARTIFACTS_DIR/_orchestrator/state.json`.
   */
  stuckCounters?: Map<string, StuckCounterEntry>;
  /**
   * RFC-0015 Phase 3 — global polling cadence state shared across ticks.
   * Tracks the current sleep interval + the previous frontier task IDs
   * (so a fresh task arrival can reset the backoff). v1 in-memory.
   */
  cadenceState?: CadenceState;
  /**
   * RFC-0015 / AISDLC-179 — in-flight dispatch tracker shared across
   * ticks. Pre-dispatch filter consults this map to reject any candidate
   * already mid-dispatch (prevents the original-bug witness where tick 2
   * re-dispatches AISDLC-178.1 while tick 1's dev subagent is still
   * running and trips "branch already exists" at Step 3).
   *
   * `runOrchestratorLoop()` reconstructs the map from
   * `<workDir>/.worktrees/&star;/.active-task` sentinels on cold start so
   * a restart after a crash doesn't re-dispatch tasks whose worktrees
   * are still around. Tests that drive `runOrchestratorTick` directly
   * pre-populate via this adapter to assert the filter fires.
   */
  inFlight?: InFlightMap;
  /**
   * AISDLC-358 — parent-branch guard called at the start of every tick,
   * BEFORE the frontier scan. In production, `runParentBranchGuard()`
   * reads the parent working tree's current branch and auto-recovers or
   * refuses when the parent is not on `main` (Pattern-C contract
   * enforcement).
   *
   * Tests inject `async () => {}` to skip the guard entirely so they
   * don't require the parent to be on `main` (or any real git state).
   * AISDLC-363: all test files MUST inject this no-op to prevent
   * `gh-readonly-queue/` CI branches from triggering the guard.
   *
   * When undefined, the production `runParentBranchGuard()` is called.
   */
  parentBranchGuard?: () => Promise<void>;
  /**
   * RFC-0050 A6 - daily model price refresh. Called once per tick with the
   * tick's event emitter; the implementation decides whether it is due (the
   * production one runs at most once per calendar day). Non-fatal: a throw or
   * rejection is swallowed. Unset in tests, so ticks never reach the network.
   */
  priceRefresh?: (emit: (event: Omit<OrchestratorEvent, 'ts'>) => void) => Promise<unknown>;
  /**
   * RFC-0050 B5 - weekly model routing proposal. Called once per tick; the
   * implementation decides whether it is due (the production one runs at most
   * once per calendar week). Non-fatal: a throw or rejection is logged as a
   * warning. Unset in tests.
   */
  routingProposal?: (ctx: { workDir: string; artifactsDir: string }) => Promise<unknown>;
  /**
   * RFC-0050 B5 - automatic routing revert. Called once per tick with the
   * tick's event emitter; drops overrides whose table cell changed and moves a
   * cell back to its previous model when the changed model measures worse.
   * Non-fatal: a throw or rejection is logged as a warning. Unset in tests.
   */
  routingRevert?: (
    ctx: { workDir: string; artifactsDir: string },
    emit: (event: Omit<OrchestratorEvent, 'ts'>) => void,
  ) => Promise<unknown>;
  /**
   * RFC-0049 section 9.3 - capability liveness. Called once per tick with the
   * tick's event emitter; files one Decision per required capability that is
   * degraded (at most daily, never a duplicate of an open one). Informational
   * only: a throw or rejection is logged as a warning and nothing is blocked.
   * Unset in tests.
   */
  capabilityLiveness?: (
    ctx: { workDir: string; artifactsDir: string },
    emit: (event: Omit<OrchestratorEvent, 'ts'>) => void,
  ) => unknown;
  /**
   * AISDLC-373 — single-PR operator-driven path. When set to true, the
   * §4.3 admission filter chain (DependencyReadiness, Blocked, DoR, etc.)
   * is skipped and every frontier candidate flows straight to dispatch.
   *
   * The in-flight pre-filter (claim guard) still runs — that's a
   * correctness invariant, not a §4.3 filter. The parent-branch guard
   * and worktree sweep still run.
   *
   * Set by `cli-orchestrator tick --task-from-file <path>` when the
   * operator has manually chosen a single worktree-local task. The
   * autonomous frontier scan path (no `--task-from-file`) is unchanged.
   */
  bypassFilters?: boolean;
  /**
   * AISDLC-318 (RFC-0009 §7.4) — pre-resolved HC_cost config override.
   * When provided, the tick skips the disk + env reads and uses this
   * config directly. Tests inject a synthetic config to drive the
   * HC_cost channel without filesystem or env side effects.
   */
  hcCostConfig?: HcCostConfig;
  /**
   * AISDLC-318 (RFC-0009 §7.4) — `maxBudgetUsd` frontmatter loader for
   * the HC_cost channel. When provided, the loop calls this per admitted
   * candidate to determine cost-sensitivity. Tests inject a pure map
   * so they don't have to materialise backlog files.
   *
   * Returns the numeric `maxBudgetUsd` value when present, or `undefined`
   * when the task is not cost-sensitive (no budget cap declared).
   */
  maxBudgetUsdLoader?: (taskId: string) => number | undefined;
}

/**
 * RFC-0015 Phase 3 — per-task stuck counter row. Tracks how many
 * consecutive ticks the candidate has been skipped + the most recent
 * skip reason (for the `OrchestratorStuckCandidate` event payload).
 * Reset to zero (entry deleted) on the next admission or a removal from
 * the frontier.
 */
export interface StuckCounterEntry {
  /** Number of consecutive ticks the candidate has been skipped. */
  ticks: number;
  /** Most recent skip reason — usually the failing filter name. */
  reason: string;
  /** Whether `OrchestratorStuckCandidate` already fired for this streak. */
  emittedStuckEvent: boolean;
}

/**
 * RFC-0015 Phase 3 — global polling cadence state. Mutated in place by
 * `runOrchestratorTick` so the loop can compute the next sleep without
 * re-deriving the streak from prior tick results.
 */
export interface CadenceState {
  /** Current sleep interval in seconds (next inter-tick pause). */
  currentIntervalSec: number;
  /** Idle ticks since the last dispatch. Reset to 0 on dispatch. */
  idleStreak: number;
  /**
   * Frontier IDs as of the previous tick — used to reset the backoff
   * when a NEW task lands in the queue (Q3 wake condition).
   */
  lastFrontierIds: ReadonlySet<string>;
}

/** Run a single tick. Exposed so `cli-orchestrator tick` can call it directly. */
export async function runOrchestratorTick(
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters,
  tickNumber: number,
): Promise<OrchestratorTickResult> {
  const logger = adapters.logger ?? DEFAULT_LOGGER;
  // RFC-0015 Phase 4 — events sink. The default writer is feature-flag
  // gated + best-effort (swallows write errors); the helper wraps it in
  // a try/catch so a thrown injected sink never crashes the tick.
  // Built early so the sweep block below can emit events with runId + tick.
  const emit = buildEmitter(config, adapters, tickNumber);

  // Usage-ledger ingestion: fire-and-forget at tick start; never delays or
  // fails the tick.
  try {
    adapters.usageIngest?.();
  } catch {
    // ingestion is best effort
  }

  // AISDLC-358 — parent-branch guard: enforce Pattern-C contract that the
  // parent working tree is on `main` before any frontier work begins.
  // Tests inject `parentBranchGuard: async () => {}` to skip the git check.
  // Production uses `runParentBranchGuard` which auto-recovers clean trees
  // and refuses dirty ones. AISDLC-363 adds skip logic for gh-readonly-queue/
  // branches and shallow-clone environments.
  const branchGuardFn =
    adapters.parentBranchGuard ??
    (() => runParentBranchGuard(config.workDir, adapters.runner, logger));
  await branchGuardFn();

  if (adapters.priceRefresh) {
    try {
      await adapters.priceRefresh(emit);
    } catch {
      // Price refresh is advisory; it never blocks a tick.
    }
  }

  if (adapters.routingProposal) {
    try {
      await adapters.routingProposal({
        workDir: config.workDir,
        artifactsDir: resolveArtifactsDir(config.workDir, adapters.artifactsDir),
      });
    } catch (err) {
      logger.warn(
        `[orchestrator] routing proposal failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (adapters.routingRevert) {
    try {
      await adapters.routingRevert(
        {
          workDir: config.workDir,
          artifactsDir: resolveArtifactsDir(config.workDir, adapters.artifactsDir),
        },
        emit,
      );
    } catch (err) {
      logger.warn(
        `[orchestrator] routing revert failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (adapters.capabilityLiveness) {
    try {
      await adapters.capabilityLiveness(
        {
          workDir: config.workDir,
          artifactsDir: resolveArtifactsDir(config.workDir, adapters.artifactsDir),
        },
        emit,
      );
    } catch (err) {
      logger.warn(
        `[orchestrator] capability liveness failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // AISDLC-256 — self-clean merged worktrees before frontier scan so stale
  // worktrees don't accumulate across autonomous-loop ticks. Try/catch ensures
  // sweep failure NEVER aborts the tick — the orchestrator continues even if
  // the gh network is unreachable.
  //
  // Kill switch (security review minor): set `AI_SDLC_SWEEP_DISABLED=1` to
  // disable the auto-sweep entirely for the tick. Use when investigating a
  // suspected spurious-MERGED incident or while running with a known-stale
  // gh API. The dirty-worktree guard inside sweepMergedWorktrees() is the
  // first line of defense; this env var is the operator escape hatch.
  const sweepDisabled = ['1', 'true', 'yes', 'on'].includes(
    (process.env['AI_SDLC_SWEEP_DISABLED'] ?? '').toLowerCase(),
  );
  if (sweepDisabled) {
    logger.info(
      `[orchestrator] sweep disabled via AI_SDLC_SWEEP_DISABLED — skipping per-tick worktree cleanup`,
    );
  } else {
    try {
      const swept = await sweepMergedWorktrees({
        workDir: config.workDir,
        runner: adapters.runner,
      });
      for (const entry of swept.swept) {
        logger.info(
          `[orchestrator] swept merged worktree: ${entry.worktreePath} (branch=${entry.branch}, mergedAt=${entry.mergedAt})`,
        );
        emit({
          type: 'OrchestratorWorktreeSwept',
          worktreePath: entry.worktreePath,
          branch: entry.branch,
          mergedAt: entry.mergedAt,
        });
        // AISDLC-493 — emit DispatchToMergeCompleted when we have enough
        // data to compute the full lifecycle (dispatchedAt + totalLifecycleMs).
        if (entry.taskId && entry.dispatchedAt && entry.totalLifecycleMs !== undefined) {
          emit({
            type: 'DispatchToMergeCompleted',
            taskId: entry.taskId,
            dispatchedAt: entry.dispatchedAt,
            mergedAt: entry.mergedAt,
            totalLifecycleMs: entry.totalLifecycleMs,
            ciWaitMs: entry.ciWaitMs ?? null,
          });
        }
      }
    } catch (err) {
      logger.warn(`[orchestrator] sweep failed: ${err}; continuing tick`);
    }
  }

  const frontierFn = adapters.frontier ?? buildDefaultFrontier(config);
  const escalateFn = adapters.escalate ?? buildDefaultEscalate(config, adapters);
  // RFC-0015 Phase 2 — load the catalogue once per tick. The loader is a
  // small file read + in-process validation; doing it per tick keeps
  // operator edits to the YAML hot-reloadable without a daemon restart.
  const catalogue = adapters.catalogue ?? loadFailurePatternCatalogue({ workDir: config.workDir });
  // AISDLC-176 — the default dispatcher needs the per-tick emit so it
  // can forward `DeveloperContractRetry` payloads from
  // `executePipeline()` to the events.jsonl bus. Tests injecting their
  // own dispatch adapter bypass this entirely.
  //
  // AISDLC-229 — build a unified rich dispatcher that always returns a
  // `RichDispatchResult`. Priority order:
  //   1. `adapters.umbrellaDispatch` — injected by tests that exercise the
  //      new umbrella path directly.
  //   2. `adapters.dispatch` (legacy `DispatchFn`) — used by existing tests
  //      that haven't migrated to the umbrella shape yet. Wrapped to fill
  //      the `RichDispatchResult` envelope with `pipeline: undefined` and
  //      `failure: undefined` so the tick loop has a single code path.
  //   3. Default — production behaviour:
  //      - Default to the LEGACY direct-spawner path (`buildDefaultDispatch`)
  //        wrapped in the rich envelope. This uses `ShellClaudePSpawner`
  //        directly, the same path that successfully drove AISDLC-178.5,
  //        178.6, and 229 itself through the queue.
  //      - Opt INTO the umbrella path with `AI_SDLC_ORCHESTRATOR_USE_UMBRELLA=1`.
  //        AISDLC-352 promoted `claude` (shell-out `claude -p`) to the
  //        umbrella's default spawner, and AISDLC-377.6 removed the legacy
  //        `claude-cli` inline-manifest path entirely. The default direct-
  //        spawner path still uses `ShellClaudePSpawner`, the same backing
  //        implementation `--spawner claude` resolves to.
  const envUmbrellaSpawner = resolveEnvUmbrellaSpawnerKind();
  const useUmbrella =
    (process.env.AI_SDLC_ORCHESTRATOR_USE_UMBRELLA ?? '').trim() === '1' ||
    adapters.umbrellaSpawnerKind !== undefined ||
    envUmbrellaSpawner !== undefined;
  // AISDLC-240 — `adapters.umbrellaExecutor` is the test-injection hook for
  // stubbing the umbrella's internal `runExecuteCommand` call. Its presence
  // means the test is exercising the umbrella path, so opt INTO the umbrella
  // even when the env flag is absent. Without this special-case the umbrella
  // tests fail because `buildDefaultUmbrellaDispatch` is no longer the default.
  const testWantsUmbrella = adapters.umbrellaExecutor !== undefined;
  // AISDLC-373 — per-task file-path map for the single-PR `--task-from-file`
  // flow. Populated below AFTER `frontierFn()` returns (the synthetic
  // frontier entry carries the resolved `filePath`); the closure passed to
  // the dispatch builders reads from this map at dispatch time, so we can
  // build the dispatchers up-front (preserving existing ordering) while still
  // looking up the operator-supplied path per task.
  const taskFilePathByTaskId = new Map<string, string>();
  const lookupTaskFilePath = (taskId: string): string | undefined =>
    taskFilePathByTaskId.get(taskId) ?? taskFilePathByTaskId.get(taskId.toUpperCase());
  const richDispatchFn: UmbrellaDispatchFn = (() => {
    if (adapters.umbrellaDispatch) return adapters.umbrellaDispatch;
    // AISDLC-225 — consumer-bridge continuation. When `continueFromResultPath`
    // is set, the slash command body has already run the Agent and written the
    // dispatch-result.json. The tick reads that file and forwards the result to
    // `executePipeline()` Steps 6+ without re-dispatching. This is the second
    // half of the inline-spawner handshake.
    if (adapters.continueFromResultPath !== undefined) {
      const resultPath = adapters.continueFromResultPath;
      return buildContinuationDispatch(resultPath, config, adapters, emit);
    }
    if (adapters.dispatch) {
      const legacyFn = adapters.dispatch;
      return async (taskId: string) => ({ result: await legacyFn(taskId) });
    }
    if (useUmbrella || testWantsUmbrella) {
      return buildDefaultUmbrellaDispatch(config, adapters, emit, lookupTaskFilePath);
    }
    const legacyFn = buildDefaultDispatch(config, adapters, emit, lookupTaskFilePath);
    return async (taskId: string) => ({ result: await legacyFn(taskId) });
  })();
  // NOTE: `tryPlaybookOnError` builds its own dispatchFn from
  // `args.adapters.dispatch ?? buildDefaultDispatch(...)` at call time.
  // No need to construct a separate alias here.
  // RFC-0015 Phase 3 — wall-clock + per-task stuck counter + cadence
  // state are shared across ticks via the adapters bag (see
  // `adaptersWithSharedState` in `runOrchestratorLoop`).
  const now = adapters.now ?? (() => new Date());
  const stuckCounters = adapters.stuckCounters ?? new Map<string, StuckCounterEntry>();
  const cadenceState = adapters.cadenceState ?? makeInitialCadenceState(config.tickIntervalSec);
  // RFC-0015 / AISDLC-179 — in-flight tracker. Direct-tick callers (tests,
  // `cli-orchestrator tick`) get a fresh map per call; the loop driver
  // (`runOrchestratorLoop`) injects a shared one + pre-warms it from
  // worktree sentinels on cold start.
  const inFlight = adapters.inFlight ?? makeInFlightMap();

  const candidates = frontierFn();
  // AISDLC-373 — populate the per-task file-path map BEFORE any dispatch so
  // the closure baked into the dispatch builders above can look up the
  // operator-supplied task-file path at dispatch time. Autonomous-frontier
  // candidates have `filePath: undefined` and contribute nothing to the map
  // (preserving the default `findTaskFile()` scan behaviour).
  for (const c of candidates) {
    if (typeof c.filePath === 'string' && c.filePath.length > 0) {
      taskFilePathByTaskId.set(c.id, c.filePath);
      taskFilePathByTaskId.set(c.id.toUpperCase(), c.filePath);
    }
  }
  logger.progress(
    'orchestrator-tick',
    `tick=${tickNumber} frontier=${candidates.length} maxConcurrent=${config.maxConcurrent}`,
  );
  emit({
    type: 'OrchestratorTick',
    candidates: candidates.length,
    dispatched: 0,
  });

  if (candidates.length === 0) {
    pruneStuckCounters(stuckCounters, []);
    const idleEvent = recordIdleTick(cadenceState, config, 'OrchestratorIdleNoWork', 0, now);
    // RFC-0015 Phase 3 + Phase 4 — surface the idle event on the
    // events.jsonl bus so downstream consumers (cli-status, dashboards)
    // see the same signal the in-process tickResult.idleEvent already
    // carries. Single events.jsonl path per the merged Phase plan.
    emit({
      type: idleEvent.type,
      idleStreak: idleEvent.idleStreak,
    });
    return {
      tick: tickNumber,
      candidates: 0,
      dispatched: [],
      outcomes: [],
      escalations: [],
      empty: true,
      filterEvents: [],
      idleEvent,
      nextSleepSec: cadenceState.currentIntervalSec,
      alreadyInFlight: [],
    };
  }

  // Reset the backoff streak when ANY new task has appeared since the last
  // tick (Q3 wake condition). The streak is also reset on dispatch below.
  applyNewTaskWakeIfApplicable(cadenceState, config, candidates);

  const budget = Math.max(0, config.maxConcurrent);
  const candidateIds = candidates.map((c) => c.id);
  pruneStuckCounters(stuckCounters, candidateIds);

  if (config.dryRun) {
    const idleEvent = recordIdleTick(cadenceState, config, 'OrchestratorIdleNoWork', 0, now);
    emit({ type: idleEvent.type, idleStreak: idleEvent.idleStreak });
    return {
      tick: tickNumber,
      candidates: candidates.length,
      dispatched: [],
      outcomes: [],
      escalations: [],
      empty: false,
      filterEvents: [],
      idleEvent,
      nextSleepSec: cadenceState.currentIntervalSec,
      alreadyInFlight: [],
    };
  }

  // ── Pre-dispatch filter chain (RFC-0015 Phase 3 §4.3) ─────────────────
  const graphLoader = adapters.graphLoader ?? buildDefaultGraphLoader(config);
  const labelsLoader = adapters.taskLabelsLoader ?? buildDefaultLabelsLoader(config.workDir);
  const blockedLoader = adapters.taskBlockedLoader ?? buildDefaultBlockedLoader(config.workDir);
  const dispatchableLoader =
    adapters.taskDispatchableLoader ?? buildDefaultDispatchableLoader(config.workDir);

  // ── HC_cost channel (RFC-0009 §7.4 / AISDLC-318) ──────────────────────
  // Load the config once per tick — env reads + calibration.yaml disk read are
  // cheap but we don't want N reads per candidate. Tests inject `hcCostConfig`
  // directly to stay hermetic. The maxBudgetUsdLoader is per-candidate.
  const hcCostConfig =
    adapters.hcCostConfig ??
    loadHcCostConfig({ workDir: config.workDir, artifactsDir: adapters.artifactsDir });
  const maxBudgetUsdLoader =
    adapters.maxBudgetUsdLoader ?? buildDefaultMaxBudgetUsdLoader(config.workDir);
  const graph = graphLoader();
  const filterEvents: OrchestratorFilterEvent[] = [];
  const alreadyInFlightEvents: OrchestratorTaskAlreadyInFlightEvent[] = [];
  const picks: string[] = [];

  // AISDLC-361 — per-tick cache for the OpenPullRequestExists filter. Shared
  // across all filter evaluations in one tick so each branch is queried via
  // `gh pr list` at most once regardless of candidate count (AC #2). The Map
  // is keyed by the exact canonical branch name; the filter itself populates
  // it on first access. Tests pre-populate via `adapters.openPRExistsOpts.prListCache`.
  const openPRListCache =
    adapters.openPRExistsOpts?.prListCache ??
    new Map<string, import('./filters/open-pull-request-exists.js').OpenPREntry[]>();

  // RFC-0015 / AISDLC-179 — in-flight pre-filter. Before running the
  // (potentially expensive) §4.3 filter chain we drop any candidate that's
  // already mid-dispatch. Original-bug witness: with `maxConcurrent: 1` and
  // a 30s tick interval, every tick re-picked the same task while tick 1's
  // dev subagent was still running — wasting dispatches and tripping
  // "branch already exists" at Step 3. Forwarding `OrchestratorTaskAlreadyInFlight`
  // to both the in-process accumulator + events bus gives operators a
  // forensic trace of the rejection.
  //
  // AISDLC-242 fix (Major 2) — recoverable-abort bypass: when a cold-start
  // reconstruction added the task to the in-flight map (dispatchPromise ===
  // null, meaning the originating process is dead) AND the worktree has a
  // recoverable abort sentinel + partial commits, we allow the candidate
  // through so it reaches `picks` and `detectAndEmitResumes` can emit
  // `OrchestratorTaskResumed`. Without this bypass, the in-flight entry from
  // `reconstructInFlightFromWorktrees` permanently blocks the task, leaving
  // the preserved worktree stuck and `OrchestratorTaskResumed` never emitting.
  // Note: entries with a live dispatchPromise (from the CURRENT process) are
  // still blocked — only dead-process sentinel entries are eligible for bypass.
  const dispatchableCandidates: typeof candidates = [];
  for (const candidate of candidates) {
    const existing = isInFlight(inFlight, candidate.id);
    if (existing) {
      // Recoverable-abort bypass: if the entry comes from a prior dead process
      // (dispatchPromise === null) and the worktree has partial commits, allow
      // this candidate through for resumption rather than blocking it forever.
      if (
        existing.dispatchPromise === null &&
        detectRecoverableWorktree(config.workDir, candidate.id) !== null
      ) {
        // Remove the stale sentinel entry so claimInFlight below can create a
        // fresh live entry for the new dispatch.
        inFlight.delete(candidate.id.toLowerCase());
        dispatchableCandidates.push(candidate);
        continue;
      }
      const ts = now().toISOString();
      const event: OrchestratorTaskAlreadyInFlightEvent = {
        type: 'OrchestratorTaskAlreadyInFlight',
        ts,
        taskId: candidate.id,
        startedAt: existing.startedAt,
      };
      alreadyInFlightEvents.push(event);
      emit({
        type: 'OrchestratorTaskAlreadyInFlight',
        taskId: candidate.id,
        startedAt: existing.startedAt,
      });
      continue;
    }
    dispatchableCandidates.push(candidate);
  }

  for (const candidate of dispatchableCandidates) {
    if (picks.length >= budget) break;
    // AISDLC-373 — single-PR operator-driven path: skip the §4.3 admission
    // filter chain entirely when `bypassFilters: true` is set. Used by
    // `cli-orchestrator tick --task-from-file <path>` where the operator has
    // already chosen the task by name and the dependency graph hasn't
    // observed the worktree-local task file yet.
    if (adapters.bypassFilters === true) {
      logger.info(`[orchestrator] bypass-filters candidate=${candidate.id} (operator-chosen)`);
      picks.push(candidate.id);
      continue;
    }
    const labels = labelsLoader(candidate.id);
    const blockedFm = blockedLoader(candidate.id);
    const dispatchableFm = dispatchableLoader(candidate.id);
    const chainResult = runFilterChain({
      graph,
      taskId: candidate.id,
      taskLabels: labels,
      // AISDLC-361 — pass open-PR-exists options: the tick-scoped cache
      // prevents N+1 gh calls, and the task title (from the frontier node)
      // is needed to compute the canonical branch slug. Tests inject
      // `listOpenPRsByBranch` + a pre-populated `prListCache` to stay hermetic.
      openPRExistsOpts: {
        workDir: config.workDir,
        taskTitle: candidate.title || undefined,
        prListCache: openPRListCache,
        ...(adapters.openPRExistsOpts?.listOpenPRsByBranch !== undefined
          ? { listOpenPRsByBranch: adapters.openPRExistsOpts.listOpenPRsByBranch }
          : {}),
      },
      // AISDLC-243 — pass the pre-loaded dispatchable flag + reason so the
      // Dispatchability filter doesn't need to re-read the task file.
      ...(dispatchableFm.dispatchable !== undefined
        ? { taskDispatchable: dispatchableFm.dispatchable }
        : {}),
      ...(dispatchableFm.dispatchableReason !== undefined
        ? { taskDispatchableReason: dispatchableFm.dispatchableReason }
        : {}),
      ...(blockedFm !== undefined ? { taskBlocked: blockedFm } : {}),
      ...(adapters.clearedExternalKeys !== undefined
        ? { clearedExternalKeys: adapters.clearedExternalKeys }
        : {}),
      ...(adapters.artifactsDir !== undefined ? { artifactsDir: adapters.artifactsDir } : {}),
      ...(adapters.calibrationLogPath !== undefined
        ? { calibrationLogPath: adapters.calibrationLogPath }
        : {}),
      // AISDLC-231 — pass blast-radius overlap options when provided.
      // Tests inject stubs via `adapters.blastRadiusOverlapOpts`; production
      // leaves this undefined and the filter uses defaults (reads frontmatter
      // `references:`, scans `.worktrees/` sentinels, calls `gh`).
      ...(adapters.blastRadiusOverlapOpts !== undefined
        ? { blastRadiusOverlapOpts: adapters.blastRadiusOverlapOpts }
        : {}),
      // AISDLC-283 — pass already-in-flight options when provided.
      // Tests inject `{ detectSubprocess: false, listOpenPRs: () => [] }` so
      // the filter stays hermetic (no live `ps -ax` or `gh` calls). Production
      // leaves this undefined and the filter reads env + real `gh`/`ps`.
      ...(adapters.alreadyInFlightOpts !== undefined
        ? { alreadyInFlightOpts: adapters.alreadyInFlightOpts }
        : {}),
    });
    logger.info(formatFilterTrace(candidate.id, chainResult));
    const event = recordFilterEvent({
      taskId: candidate.id,
      chainResult,
      stuckCounters,
      now,
    });
    filterEvents.push(event);
    // RFC-0015 Phase 3 + Phase 4 — forward the structured filter
    // rejection + stuck-streak signals to the events.jsonl bus so
    // operators only have to grep one stream. The in-process
    // `tickResult.filterEvents[]` continues to carry the same data for
    // the cli-orchestrator status surface.
    if (event.blockedEvent) {
      emit(toEmittableBlockedEvent(event.blockedEvent));

      // AISDLC-395 (RFC-0035 Phase 5) — when the DorReadiness filter blocks
      // a candidate, auto-file Decision records for each blocking question so
      // the operator can route them asynchronously via cli-decisions or the TUI
      // decisions pane. Gated on the Decision Catalog feature flag (AC-2);
      // idempotent by scope+summary dedup so repeated ticks don't re-file
      // the same Decision (AC-4). Best-effort: a thrown error is swallowed so
      // a catalog I/O hiccup never crashes the orchestrator hot loop.
      if (event.blockedEvent.type === 'OrchestratorBlockedByDor') {
        try {
          const dorOpts = {
            ...(adapters.calibrationLogPath !== undefined
              ? { calibrationLogPath: adapters.calibrationLogPath }
              : {}),
            ...(adapters.artifactsDir !== undefined ? { artifactsDir: adapters.artifactsDir } : {}),
            taskId: candidate.id,
          };
          const verdict = readLatestVerdictForTask(dorOpts);
          if (verdict && (verdict.questions ?? []).length > 0) {
            const decisionOpts = {
              workDir: config.workDir,
              // skipDuplicates defaults to true — idempotency across ticks.
            };
            const decisionResult = emitDorDecisions(verdict, decisionOpts);
            if (decisionResult.enabled && decisionResult.emitted > 0) {
              // AC-5 — emit the audit-trail link between "DoR blocked task X"
              // and "Decision DEC-NNN exists for it" on the orchestrator events bus.
              emit({
                type: 'OrchestratorEmittedDecision',
                taskId: candidate.id,
                decisionIds: decisionResult.decisionIds,
                emitted: decisionResult.emitted,
                scope: `issue:${candidate.id}`,
                skippedDuplicates: decisionResult.skippedDuplicates,
              });
            }
          }
        } catch (err) {
          // Best-effort: swallow catalog write errors so the orchestrator
          // hot loop is never crashed by a transient disk hiccup.
          logger.warn(
            `[orchestrator] emitDorDecisions failed for ${candidate.id}: ${err}; continuing`,
          );
        }
      }
    }
    if (event.stuckEvent) {
      emit({
        type: 'OrchestratorStuckCandidate',
        taskId: event.stuckEvent.taskId,
        reason: event.stuckEvent.reason,
        ticksSinceFirstSkip: event.stuckEvent.ticksSinceFirstSkip,
      });
    }
    if (chainResult.passed) {
      picks.push(candidate.id);
    }
  }

  if (picks.length === 0) {
    // Nothing dispatched — emit the matching idle event. If we evaluated
    // candidates and rejected them all, that's `OrchestratorIdleAllFiltered`
    // (a distinct cause from `OrchestratorIdleNoWork` so operators can grep
    // by type — Phase 4's events.jsonl writer surfaces it on the bus).
    const reason: OrchestratorIdleEvent['type'] =
      filterEvents.length > 0 ? 'OrchestratorIdleAllFiltered' : 'OrchestratorIdleNoWork';
    const idleEvent = recordIdleTick(cadenceState, config, reason, filterEvents.length, now);
    if (idleEvent.type === 'OrchestratorIdleAllFiltered') {
      emit({
        type: 'OrchestratorIdleAllFiltered',
        idleStreak: idleEvent.idleStreak,
        rejectedCount: idleEvent.rejectedCount,
      });
    } else {
      emit({ type: 'OrchestratorIdleNoWork', idleStreak: idleEvent.idleStreak });
    }
    return {
      tick: tickNumber,
      candidates: candidates.length,
      dispatched: [],
      outcomes: [],
      escalations: [],
      empty: false,
      filterEvents,
      idleEvent,
      nextSleepSec: cadenceState.currentIntervalSec,
      alreadyInFlight: alreadyInFlightEvents,
    };
  }

  // ── HC_cost channel post-filter application (RFC-0009 §7.4 / AISDLC-318)
  // Apply the HC_cost multiplier to admitted candidates' effective priority and
  // re-sort `picks` so cost-sensitive tasks are de-prioritized when HC_cost < 1.0.
  // Tracks how many cost-sensitive candidates were affected for the event payload.
  {
    let hcCostAffectedCount = 0;
    let hcCostTotalPriorityDelta = 0;

    if (hcCostConfig.enabled && hcCostConfig.weight !== 1.0) {
      // Annotate each pick with its HC_cost-adjusted priority, then re-sort.
      const annotated = picks.map((taskId) => {
        const maxBudgetUsd = maxBudgetUsdLoader(taskId);
        const application = applyHcCost(
          /* base priority 1.0 — we only need relative ranking between picks */
          1.0,
          maxBudgetUsd,
          hcCostConfig,
        );
        if (application.isCostSensitive && application.priorityDelta !== 0) {
          hcCostAffectedCount++;
          hcCostTotalPriorityDelta += application.priorityDelta;
        }
        return { taskId, adjustedPriority: application.adjustedPriority };
      });
      // Sort: higher adjustedPriority first (non-cost-sensitive tasks with
      // adjustedPriority=1.0 stay at the front; cost-sensitive tasks with
      // adjustedPriority=hcCostWeight sink to the back within the budget window).
      annotated.sort((a, b) => b.adjustedPriority - a.adjustedPriority);
      picks.length = 0;
      for (const { taskId } of annotated) picks.push(taskId);
    } else {
      // Even when weight === 1.0, count affected candidates for the admission line.
      for (const taskId of picks) {
        const maxBudgetUsd = maxBudgetUsdLoader(taskId);
        if (maxBudgetUsd !== undefined) hcCostAffectedCount++;
      }
    }

    // Emit OrchestratorCostPolicyApplied when HC_cost ≠ 1.0 and channel enabled.
    if (hcCostConfig.enabled && hcCostConfig.weight !== 1.0 && hcCostAffectedCount > 0) {
      emit({
        type: 'OrchestratorCostPolicyApplied',
        hcCostWeight: hcCostConfig.weight,
        affectedCount: hcCostAffectedCount,
        totalPriorityDelta: hcCostTotalPriorityDelta,
        calibrationTier: hcCostConfig.calibrationTier,
      });
    }

    // Always emit the admission line so operators can see HC_cost status.
    logger.info(formatHcCostAdmissionLine(hcCostConfig, hcCostAffectedCount));
  }

  const outcomes: TaskDispatchOutcome[] = [];
  const escalations: EscalationRecord[] = [];

  // AISDLC-242 — detect recoverable worktrees for the picked tasks BEFORE
  // dispatching. When a picked task has a preserved worktree from a prior
  // aborted session, emit `OrchestratorTaskResumed` so operators know the
  // dispatch is continuing from partial work rather than starting fresh.
  // The actual resumption is transparent to the dispatcher — it finds the
  // existing worktree + branch and continues where the dev left off.
  detectAndEmitResumes(picks, config, emit, logger, now);

  // Phase 1 default `maxConcurrent: 1`. We still use Promise.all so Phase 2
  // can bump the cap without touching this code path. Each dispatch is
  // wrapped in its own try/catch so one task's escape never crashes the loop.
  //
  // RFC-0015 / AISDLC-179 — every dispatch is also wrapped in
  // `claimInFlight`/`releaseInFlight` so concurrent ticks don't re-dispatch
  // the same task while it's mid-flight. Claim happens BEFORE the
  // `OrchestratorDispatched` emit so a tick that races in between two ticks
  // (theoretically impossible since runOrchestratorTick is awaited
  // sequentially per loop, but defensive against future concurrency) still
  // sees the entry. Release runs in `finally` so the slot is freed on
  // success AND failure paths.
  //
  // AISDLC-177 — capture the pre-dispatch task status BEFORE Step 4 flips
  // it inside the dispatcher. The captured value is the rollback target if
  // the dispatch fails (`developer-failed`, `developer-json-contract-violated`,
  // `aborted`, or a thrown error that surfaces as `unknown-failure`). We
  // read it here rather than inside the dispatcher because by the time
  // executePipeline returns, Step 4 has already mutated the file to
  // "In Progress".
  const settled = await Promise.allSettled(
    picks.map(async (taskId) => {
      const startedAt = now().toISOString();
      const preDispatchStatus = readTaskStatus(config.workDir, taskId) ?? '';
      const claim = claimInFlight(inFlight, taskId, {
        startedAt,
        worktreePath: join(config.workDir, '.worktrees', taskId.toLowerCase()),
        dispatchPromise: null,
      });
      // RFC-0015 Phase 4 — pre-dispatch event. Emitting BEFORE the
      // dispatch (rather than after) means a dispatch that hard-crashes
      // the orchestrator (theoretically impossible per the catch below,
      // but defensive) still leaves a forensic trace of "this task
      // started" on the events bus.
      emit({ type: 'OrchestratorDispatched', taskId });
      try {
        const richResult = await richDispatchFn(taskId);
        // AISDLC-493 minor-3 fix: capture completedAt inside the async closure
        // so parallel tasks each get their own wall-clock timestamp rather than
        // sharing the post-allSettled serial-loop clock (which would make every
        // task in a batch report the slowest sibling's duration).
        const completedAt = now().toISOString();
        // Normalise: the rich result carries the PipelineResult + optional
        // pipeline/failure extras. Pass all three so the settled-value
        // aggregator can populate the full TaskDispatchOutcome.
        return {
          taskId,
          result: richResult.result,
          pipeline: richResult.pipeline,
          failure: richResult.failure,
          preDispatchStatus,
          startedAt,
          completedAt,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const completedAt = now().toISOString();
        return { taskId, error: message, preDispatchStatus, startedAt, completedAt };
      } finally {
        // Only release the slot if THIS call won the claim — otherwise we'd
        // free a slot owned by a concurrent claimer (defensive; today's
        // single-threaded tick means `claim.claimed` is always true here
        // because the in-flight pre-filter already rejected duplicates).
        if (claim.claimed) {
          releaseInFlight(inFlight, taskId);
        }
      }
    }),
  );

  // Aggregate playbook events so the tick result carries a forensic
  // trail (Phase 4 will surface this via events.jsonl).
  const playbookEvents: PlaybookEvent[] = [];

  for (const s of settled) {
    if (s.status !== 'fulfilled') {
      // Promise.allSettled never rejects the outer promise, so this branch
      // is defensive — a future refactor that throws synchronously inside
      // the inner async still surfaces here as a clean escalation.
      const reason = s.reason instanceof Error ? s.reason.message : String(s.reason);
      escalations.push(
        await pushEscalation(escalateFn, {
          taskId: '(unknown)',
          ts: new Date().toISOString(),
          event: 'UnknownFailureMode',
          reason,
          prUrl: null,
        }),
      );
      emit({
        type: 'OrchestratorFailed',
        taskId: '(unknown)',
        mode: 'UnknownFailureMode',
        reason,
        prUrl: null,
      });
      continue;
    }
    const value = s.value as DispatchSettledValue;

    if ('error' in value && value.error) {
      // Phase 2: try the playbook before falling through to the catch-all.
      // The playbook's redispatch path (e.g. RebaseConflict handler) needs
      // the worktree intact; we defer rollback until the playbook gives up
      // (escalated / unknown) so we don't pull the rug out from a recovery
      // attempt mid-flight.
      const playbook = await tryPlaybookOnError({
        taskId: value.taskId,
        reason: value.error,
        config,
        adapters,
        catalogue,
        escalateFn,
        logger,
      });
      playbookEvents.push(...playbook.events);
      // Phase 4: forward each playbook state-machine transition to the
      // events bus so the cli-status view + future dashboard see the
      // same per-worker forensic trail the in-memory `playbookEvents`
      // array already carries.
      for (const ev of playbook.events) {
        if (ev.event === 'WorkerStateTransition') {
          emit({
            type: 'WorkerStateTransition',
            taskId: ev.taskId,
            workerId: ev.workerId,
            from: ev.from,
            to: ev.to,
            duration_ms: ev.duration_ms,
            context: ev.context,
          });
        }
      }
      if (playbook.outcome === 'recovered' && playbook.result) {
        outcomes.push({
          taskId: playbook.result.taskId,
          outcome: playbook.result.outcome,
          prUrl: playbook.result.prUrl,
          notes: playbook.result.notes,
        });
        emit({
          type: 'OrchestratorRecovered',
          taskId: playbook.result.taskId,
          mode: playbook.matchedMode ?? undefined,
          outcome: playbook.result.outcome,
          prUrl: playbook.result.prUrl,
        });
        continue;
      }
      if (playbook.outcome === 'escalated' && playbook.matchedMode) {
        escalations.push({
          taskId: value.taskId,
          ts: new Date().toISOString(),
          event: playbook.matchedMode,
          reason: playbook.note ?? value.error,
          prUrl: null,
        });
        outcomes.push({
          taskId: value.taskId,
          outcome: 'unknown-failure',
          prUrl: null,
          error: playbook.note ?? value.error,
          notes: `playbook handled ${playbook.matchedMode}`,
        });
        emit({
          type: 'OrchestratorFailed',
          taskId: value.taskId,
          mode: playbook.matchedMode,
          reason: playbook.note ?? value.error,
          prUrl: null,
        });
        // AISDLC-177 — playbook gave up; sweep the worktree + revert
        // status so the next tick can re-pick cleanly.
        await maybeRollback({
          taskId: value.taskId,
          outcome: 'unknown-failure',
          preDispatchStatus: value.preDispatchStatus,
          config,
          adapters,
          emit,
          logger,
          now,
        });
        continue;
      }
      // Fall-through: no catalogued mode matched → Phase 1 catch-all.
      const record: EscalationRecord = {
        taskId: value.taskId,
        ts: new Date().toISOString(),
        event: 'UnknownFailureMode',
        reason: value.error,
        prUrl: null,
      };
      escalations.push(await pushEscalation(escalateFn, record));
      // failure.class: advisory label beside the unchanged outcome, only for
      // failures the playbook left unmatched. Nothing is derived from it.
      const advisoryFailureClass = await advisoryClassForUnmatched(
        value.taskId,
        value.error,
        config,
        adapters,
      );
      outcomes.push({
        taskId: value.taskId,
        outcome: 'unknown-failure',
        prUrl: null,
        error: value.error,
        ...(advisoryFailureClass ? { advisoryFailureClass } : {}),
      });
      emit({
        type: 'OrchestratorFailed',
        taskId: value.taskId,
        mode: 'UnknownFailureMode',
        reason: value.error,
        prUrl: null,
      });
      // RFC-0025 §13 OQ-6 — UnknownFailureMode IS a framework-coverage-gap.
      // File an RFC-0024 capture so the operator triages via the standard
      // rubric. Capture failures are swallowed inside the helper.
      maybeRecordCoverageGap({
        taskId: value.taskId,
        reason: value.error,
        sourceHint: 'orchestrator-loop:no-handler',
        config,
        ...(adapters.artifactsDir !== undefined ? { artifactsDir: adapters.artifactsDir } : {}),
        logger,
      });
      // AISDLC-177 — uncatalogued failure; same sweep as the escalated
      // branch above (auto-quarantine per OQ-6 resolution).
      await maybeRollback({
        taskId: value.taskId,
        outcome: 'unknown-failure',
        preDispatchStatus: value.preDispatchStatus,
        config,
        adapters,
        emit,
        logger,
        now,
      });
      continue;
    }
    if (!value.result) {
      // Result missing without an explicit error — defensive escalation so we
      // surface the gap rather than silently dropping the task.
      const record: EscalationRecord = {
        taskId: value.taskId,
        ts: new Date().toISOString(),
        event: 'UnknownFailureMode',
        reason: 'dispatch returned no result',
        prUrl: null,
      };
      escalations.push(await pushEscalation(escalateFn, record));
      outcomes.push({
        taskId: value.taskId,
        outcome: 'unknown-failure',
        prUrl: null,
        error: record.reason,
      });
      emit({
        type: 'OrchestratorFailed',
        taskId: value.taskId,
        mode: 'UnknownFailureMode',
        reason: record.reason,
        prUrl: null,
      });
      // RFC-0025 §13 OQ-6 — UnknownFailureMode IS a framework-coverage-gap.
      // File an RFC-0024 capture so the operator triages via the standard
      // rubric. Capture failures are swallowed inside the helper.
      maybeRecordCoverageGap({
        taskId: value.taskId,
        reason: record.reason,
        sourceHint: 'orchestrator-loop:no-result',
        config,
        ...(adapters.artifactsDir !== undefined ? { artifactsDir: adapters.artifactsDir } : {}),
        logger,
      });
      // AISDLC-177 — pathological no-result branch still left Step 4's
      // side-effects on disk. Roll them back.
      await maybeRollback({
        taskId: value.taskId,
        outcome: 'unknown-failure',
        preDispatchStatus: value.preDispatchStatus,
        config,
        adapters,
        emit,
        logger,
        now,
      });
      continue;
    }
    const result = value.result;
    // AISDLC-229 — build the outcome entry. When the rich umbrella path
    // was taken, `value.pipeline` and `value.failure` carry the extra fields.
    // When the legacy `dispatch` adapter was injected (tests), both are
    // `undefined` — the outcome shape is unchanged for existing consumers.
    const outcomeEntry: TaskDispatchOutcome = {
      taskId: result.taskId,
      outcome: result.outcome,
      prUrl: result.prUrl,
      notes: result.notes,
    };
    if (value.pipeline !== undefined) outcomeEntry.pipeline = value.pipeline;
    if (value.failure !== undefined) {
      outcomeEntry.failure = value.failure;
    } else if (result.outcome === 'rebase-conflict') {
      // AISDLC-232 — when the legacy `dispatch` adapter is used (tests or
      // older callers), the `failure` field isn't populated by the umbrella.
      // Surface a synthetic `rebase-conflict` failure detail so
      // `outcomes[i].failure` is always set when the outcome is `rebase-conflict`.
      outcomeEntry.failure = {
        type: 'rebase-conflict',
        message: result.notes ?? 'late-rebase hit semantic conflicts before push',
      };
    }
    outcomes.push(outcomeEntry);
    // AISDLC-493: fix AISDLC-479 dead wiring — compute and include durationMs so
    // the profiling aggregator and calibration writer receive actual wall-clock data.
    // AISDLC-493 minor-3: use value.completedAt (captured per-task inside the
    // async closure) rather than now() which accumulates sibling wait time in
    // parallel batches.
    const completedEventPayload: Omit<OrchestratorEvent, 'ts'> & { ts?: string } = {
      type: 'OrchestratorCompleted',
      taskId: result.taskId,
      outcome: result.outcome,
      prUrl: result.prUrl,
    };
    if (value.startedAt && value.completedAt) {
      const durationMs = computeDurationMs(value.startedAt, value.completedAt);
      if (durationMs !== undefined) {
        completedEventPayload.durationMs = durationMs;
      }
    }
    emit(completedEventPayload);
    // AISDLC-177 — failure outcomes from `executePipeline()` (the
    // witness case: `developer-failed` from a dev subagent that returned
    // commitSha:null, plus the AISDLC-176 `developer-json-contract-violated`)
    // all left Step 4's side-effects on disk. Roll them back so the task is
    // re-dispatchable cleanly.
    //
    // AISDLC-242 — `aborted` is now RECOVERABLE (excluded from
    // ROLLBACK_OUTCOMES): instead of tearing down the worktree, we preserve
    // it and emit `OrchestratorTaskAbortedRecoverable` so the next tick can
    // resume from the dev's partial work. Full rollback still fires for
    // `developer-failed` and `developer-json-contract-violated`.
    if (ROLLBACK_OUTCOMES.has(result.outcome)) {
      await maybeRollback({
        taskId: result.taskId,
        outcome: result.outcome,
        preDispatchStatus: value.preDispatchStatus,
        config,
        adapters,
        emit,
        logger,
        now,
        branch: result.branch,
        worktreePath: result.worktreePath,
      });
    } else if (RECOVERABLE_ABORT_OUTCOMES.has(result.outcome)) {
      // Recoverable abort — preserve the worktree and emit the matching event.
      emitRecoverableAbort({
        taskId: result.taskId,
        outcome: result.outcome,
        reason: result.notes ?? `aborted (${result.outcome})`,
        config,
        emit,
        logger,
        now,
        branch: result.branch,
        worktreePath: result.worktreePath,
      });
    }
    // Phase 1 also escalates the executePipeline native `needs-human-attention`
    // outcome — that flag means the task is parked for a human anyway and
    // benefits from the durable PR label per RFC §13 Q1 layer A. The label
    // is idempotent (adding an attached label is a no-op).
    if (result.outcome === 'needs-human-attention') {
      escalations.push(
        await pushEscalation(escalateFn, {
          taskId: result.taskId,
          ts: new Date().toISOString(),
          event: 'UnknownFailureMode',
          reason: result.notes ?? 'needs-human-attention from executePipeline',
          prUrl: result.prUrl,
        }),
      );
      emit({
        type: 'OrchestratorFailed',
        taskId: result.taskId,
        mode: 'UnknownFailureMode',
        reason: result.notes ?? 'needs-human-attention from executePipeline',
        prUrl: result.prUrl,
      });
    }
  }

  // Successful dispatch resets the backoff curve immediately (Q3 + Q5
  // resolution). Even if every dispatch escalated, the loop made forward
  // progress this tick — no need to slow polling.
  resetCadence(cadenceState, config);

  return {
    tick: tickNumber,
    candidates: candidates.length,
    dispatched: picks,
    outcomes,
    escalations,
    empty: false,
    playbookEvents,
    filterEvents,
    idleEvent: null,
    nextSleepSec: cadenceState.currentIntervalSec,
    alreadyInFlight: alreadyInFlightEvents,
  };
}

// ── AISDLC-177 rollback bridge ───────────────────────────────────────

/**
 * AISDLC-177 — settled-promise payload returned by the per-pick async
 * lambda. Carries the pre-dispatch status the orchestrator captured
 * BEFORE Step 4 flipped it, so the rollback target is known regardless
 * of whether the dispatcher succeeded, failed cleanly, or threw.
 */
type DispatchSettledValue =
  | {
      taskId: string;
      preDispatchStatus: string;
      startedAt: string;
      /** AISDLC-493 minor-3: per-task completion time captured inside the async closure. */
      completedAt: string;
      result: PipelineResult;
      pipeline?: PipelineOutcomeDetail;
      failure?: PipelineFailureDetail;
    }
  | {
      taskId: string;
      preDispatchStatus: string;
      startedAt: string;
      /** AISDLC-493 minor-3: per-task completion time captured inside the async closure. */
      completedAt: string;
      error: string;
      result?: undefined;
    };

interface MaybeRollbackArgs {
  taskId: string;
  outcome: PipelineOutcome | 'unknown-failure';
  preDispatchStatus: string;
  config: OrchestratorConfig;
  adapters: OrchestratorAdapters;
  emit: (event: Omit<OrchestratorEvent, 'ts'> & { ts?: string }) => void;
  logger: PipelineLogger;
  now: () => Date;
  /** Branch name from the dispatcher's result (when available). */
  branch?: string;
  /** Worktree path from the dispatcher's result (when available). */
  worktreePath?: string;
}

/**
 * failure.class: advisory label for a failure the playbook did not match. Returns
 * undefined whenever the layer is disabled, abstains or errors; never throws.
 */
async function advisoryClassForUnmatched(
  taskId: string,
  error: string,
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters,
): Promise<FailureClass | undefined> {
  try {
    const judgment =
      adapters.judgment ??
      buildJudgmentContext({
        workDir: config.workDir,
        sourceKind: 'orchestrator',
        taskId,
      });
    if (!judgment.config.provider) return undefined;
    const result = await attachAdvisoryFailureClass(
      { stderr: error, exitCode: null },
      'UnknownFailureMode',
      judgment,
    );
    return result.advisoryClass;
  } catch {
    return undefined;
  }
}

/**
 * RFC-0025 §13 OQ-6 / Phase 5 (AISDLC-306) — record a `framework-coverage-gap`
 * capture for an UnknownFailureMode escalation.
 *
 * Best-effort by design (matches `maybeRollback()`): any failure inside
 * `recordFrameworkCoverageGap()` is swallowed by that module's internal
 * try/catch and a `warn` line is emitted via the supplied logger. The
 * orchestrator hot loop continues regardless of capture outcome.
 *
 * Returns the operator-configured `shouldQuarantine` signal so the caller
 * can decide whether to invoke `maybeRollback()` — under default config
 * (autoQuarantine: true) this is always true and preserves the existing
 * AISDLC-177 sweep behavior.
 */
function maybeRecordCoverageGap(args: {
  taskId: string;
  reason: string;
  prUrl?: string | null;
  sourceHint?: string;
  config: OrchestratorConfig;
  artifactsDir?: string;
  logger: PipelineLogger;
}): boolean {
  // Load the per-org config; if the config file is malformed (throws
  // QualityMonitoringConfigError) fall back to the shipping defaults so
  // the orchestrator never crashes on a yaml typo.
  let coverageGapConfig;
  try {
    coverageGapConfig = loadQualityMonitoringConfig({ workDir: args.config.workDir }).coverageGap;
  } catch (err) {
    args.logger.warn(
      `[coverage-gap] failed to load quality-monitoring.yaml (using defaults): ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    coverageGapConfig = undefined;
  }

  const result = recordFrameworkCoverageGap({
    taskId: args.taskId,
    reason: args.reason,
    prUrl: args.prUrl ?? null,
    sourceHint: args.sourceHint,
    artifactsDir: args.artifactsDir,
    config: coverageGapConfig,
    logger: args.logger,
  });
  return result.shouldQuarantine;
}

/**
 * AISDLC-177 — undo Step 3 + Step 4 side-effects for a failed dispatch
 * and emit the matching `OrchestratorRollback` (+ optional
 * `OrchestratorWorkQuarantined`) events.
 *
 * Best-effort by design: any failure inside `rollbackDispatch()`
 * accumulates in `result.warnings` rather than throwing — observability
 * must not crash the orchestrator hot loop.
 *
 * The branch + worktree path can be derived from the canonical task ID
 * (`ai-sdlc/<id-lower>` and `<workDir>/.worktrees/<id-lower>`), but we
 * accept overrides from the dispatcher's result so a future change to
 * the branch-naming convention (e.g. RFC-0010's tier-aware names)
 * doesn't desync.
 */
async function maybeRollback(args: MaybeRollbackArgs): Promise<void> {
  const idLower = args.taskId.toLowerCase();
  const branch = args.branch ?? `ai-sdlc/${idLower}`;
  const worktreePath = args.worktreePath ?? join(args.config.workDir, '.worktrees', idLower);

  let result: RollbackResult;
  try {
    result = await rollbackDispatch({
      workDir: args.config.workDir,
      taskId: args.taskId,
      fromStatus: args.preDispatchStatus,
      worktreePath,
      branch,
      runner: args.adapters.runner,
      logger: args.logger,
      now: args.now,
    });
  } catch (err) {
    // Defensive: rollbackDispatch is best-effort internally, but a
    // programming error (e.g. a future refactor that throws) must not
    // crash the loop. Log + continue.
    const reason = err instanceof Error ? err.message : String(err);
    args.logger.error(`[orchestrator-rollback] threw for ${args.taskId}: ${reason}`);
    return;
  }

  // AISDLC-186 — `statusReverted` is the forensic source of truth for
  // whether the task file's `status:` line was actually patched back to
  // `fromStatus`. `toStatus` continues to mirror `fromStatus` for the
  // common (success) case, but operators reading events.jsonl after a
  // partial rollback (e.g. task file disappeared mid-run) need this
  // boolean to know the file write never happened — the pre-186 payload
  // claimed `toStatus: <fromStatus>` regardless and the warning only
  // surfaced via `logger.warn`. Adding the field is strictly additive +
  // lossless (downstream consumers that don't know about it ignore it).
  args.emit({
    type: 'OrchestratorRollback',
    taskId: args.taskId,
    fromStatus: result.fromStatus,
    toStatus: result.fromStatus,
    statusReverted: result.statusReverted,
    worktreeRemoved: result.worktreeRemoved,
    branchQuarantined: result.branchQuarantined,
    ...(result.quarantineRef !== undefined ? { quarantineRef: result.quarantineRef } : {}),
  });

  if (
    result.branchQuarantined &&
    result.quarantineRef &&
    result.quarantineSha &&
    result.quarantineCommitCount
  ) {
    args.emit({
      type: 'OrchestratorWorkQuarantined',
      taskId: args.taskId,
      branch,
      quarantineRef: result.quarantineRef,
      commitSha: result.quarantineSha,
      commitCount: result.quarantineCommitCount,
    });
  }

  if (result.warnings.length > 0) {
    args.logger.warn(
      `[orchestrator-rollback] partial rollback for ${args.taskId}: ${result.warnings.join('; ')}`,
    );
  }
}

// ── AISDLC-242 recoverable-abort bridge ─────────────────────────────

interface EmitRecoverableAbortArgs {
  taskId: string;
  outcome: PipelineOutcome | 'unknown-failure';
  reason: string;
  config: OrchestratorConfig;
  emit: (event: Omit<OrchestratorEvent, 'ts'> & { ts?: string }) => void;
  logger: PipelineLogger;
  now: () => Date;
  /** Branch name from the dispatcher's result (when available). */
  branch?: string;
  /** Worktree path from the dispatcher's result (when available). */
  worktreePath?: string;
}

/**
 * AISDLC-242 — handle an `aborted` dispatch outcome as RECOVERABLE:
 * preserve the worktree + branch (do NOT roll back) and emit the
 * `OrchestratorTaskAbortedRecoverable` event so operators + future ticks
 * can detect and resume the session.
 *
 * The worktree is left on disk with the `.active-task` sentinel intact so
 * `reconstructInFlightFromWorktrees()` picks it up on the next cold start
 * and the in-flight filter keeps it from being re-dispatched as a fresh
 * session. The resume path in `runOrchestratorTick` checks for recoverable
 * worktrees at the start of each tick and emits `OrchestratorTaskResumed`
 * when it detects partial work to continue.
 */
function emitRecoverableAbort(args: EmitRecoverableAbortArgs): void {
  const idLower = args.taskId.toLowerCase();
  const branch = args.branch ?? `ai-sdlc/${idLower}`;
  const wPath = args.worktreePath ?? join(args.config.workDir, '.worktrees', idLower);

  const commitCount = countCommitsBeyondMain(wPath);
  const checkpointCount = countCheckpointCommits(wPath);

  // Trim the reason to keep events.jsonl scannable.
  const reason = args.reason.slice(0, 120);

  args.logger.info(
    `[orchestrator] recoverable abort for ${args.taskId}: worktree preserved at ${wPath} ` +
      `(${commitCount} commits ahead, ${checkpointCount} checkpoints). ` +
      `Next tick will resume. Reason: ${reason}`,
  );

  // Spread into a plain object to satisfy the index-signature requirement
  // of the `emit` function (which accepts `Omit<OrchestratorEvent, 'ts'> & { ts?: string }`).
  args.emit({
    type: 'OrchestratorTaskAbortedRecoverable' as const,
    ts: args.now().toISOString(),
    taskId: args.taskId,
    branch,
    worktreePath: wPath,
    reason,
    hasCheckpointCommits: checkpointCount > 0,
    commitCount,
  });
}

/**
 * AISDLC-242 — on each tick, check whether any in-flight task has a
 * recoverable worktree from a previous aborted session. When found, emit
 * `OrchestratorTaskResumed` and log the details so operators see that the
 * next dispatch will continue from where the dev left off.
 *
 * This is informational-only — the actual resume happens implicitly because
 * the worktree + branch are still on disk and the dev agent is re-dispatched
 * with the same worktree path context.
 */
function detectAndEmitResumes(
  taskIds: string[],
  config: OrchestratorConfig,
  emit: (event: Omit<OrchestratorEvent, 'ts'> & { ts?: string }) => void,
  logger: PipelineLogger,
  now: () => Date,
): OrchestratorTaskResumedEvent[] {
  const resumed: OrchestratorTaskResumedEvent[] = [];
  for (const taskId of taskIds) {
    const recoverable = detectRecoverableWorktree(config.workDir, taskId);
    if (!recoverable) continue;

    const ts = now().toISOString();
    const branch = `ai-sdlc/${taskId.toLowerCase()}`;
    const ev: OrchestratorTaskResumedEvent = {
      type: 'OrchestratorTaskResumed',
      ts,
      taskId,
      branch,
      worktreePath: recoverable.worktreePath,
      checkpointCommits: recoverable.checkpointCount,
      commitCount: recoverable.commitCount,
      resumedAt: ts,
    };
    logger.info(
      `[orchestrator] resuming ${taskId} from recoverable worktree: ` +
        `${recoverable.commitCount} commits ahead (${recoverable.checkpointCount} checkpoints)`,
    );
    // Spread to satisfy the index-signature requirement of the `emit` function.
    emit({
      type: 'OrchestratorTaskResumed' as const,
      ts,
      taskId: ev.taskId,
      branch: ev.branch,
      worktreePath: ev.worktreePath,
      checkpointCommits: ev.checkpointCommits,
      commitCount: ev.commitCount,
      resumedAt: ev.resumedAt,
    });
    resumed.push(ev);
  }
  return resumed;
}

/**
 * AISDLC-177 — read the current `status:` value from a task file. Used
 * by the orchestrator to capture the pre-dispatch status BEFORE Step 4
 * flips it, so a later rollback knows what to revert TO. Returns null
 * when the file is missing / malformed (caller leaves the status empty so rollback skips the revert,
 * the conservative default).
 */
function readTaskStatus(workDir: string, taskId: string): string | null {
  try {
    const path = findTaskFile(taskId, workDir);
    if (!path || !existsSync(path)) return null;
    const raw = readFileSync(path, 'utf8');
    const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
    if (!fmMatch) return null;
    const m = fmMatch[1].split('\n').find((line) => /^status:\s*/.test(line));
    if (!m) return null;
    const value = m.replace(/^status:\s*/, '').trim();
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

// ── Phase 2 playbook bridge ──────────────────────────────────────────

interface TryPlaybookArgs {
  taskId: string;
  reason: string;
  config: OrchestratorConfig;
  adapters: OrchestratorAdapters;
  catalogue: FailurePatternCatalogue;
  escalateFn: EscalateFn;
  logger: PipelineLogger;
}

interface TryPlaybookResult {
  outcome: 'recovered' | 'escalated' | 'unknown';
  matchedMode: import('./playbook/types.js').FailureMode | null;
  events: PlaybookEvent[];
  result?: PipelineResult;
  note?: string;
}

/**
 * Build a `WorkerContext` from a thrown dispatch error and run the
 * playbook against it. Returns whatever the playbook decided so the
 * caller can either skip ahead (recovered), record a catalogued
 * escalation (escalated), or fall through to the Phase 1 catch-all
 * (unknown).
 */
async function tryPlaybookOnError(args: TryPlaybookArgs): Promise<TryPlaybookResult> {
  // Thrown dispatch errors carry no exit code — we synthesise `1` because
  // a non-throw return path means success; reaching `tryPlaybookOnError`
  // means the underlying step exited non-zero (or the dispatcher itself
  // raised). Specific handlers that REQUIRE a real exit code (e.g.
  // `EnvHookFailure` keys on 127) can still validate via stderr.
  const failure: FailureSignal = {
    stderr: args.reason,
    exitCode: 1,
  };
  const ctx: WorkerContext = {
    workerId: `w-${args.taskId.toLowerCase()}`,
    taskId: args.taskId,
    branch: `ai-sdlc/${args.taskId.toLowerCase()}`,
    worktreePath: `${args.config.workDir}/.worktrees/${args.taskId.toLowerCase()}`,
    state: 'DEV_RUNNING',
    prUrl: null,
    failure,
    attempts: 0,
    dispatchedAt: new Date().toISOString(),
  };
  const tracker = new WorkerStateTracker({
    workerId: ctx.workerId,
    taskId: ctx.taskId,
    branch: ctx.branch,
    worktreePath: ctx.worktreePath,
    initialState: 'DEV_RUNNING',
    inMemoryOnly: !args.adapters.persistWorkerState,
  });
  // Playbook redispatch path doesn't currently surface
  // `DeveloperContractRetry` events (the redispatch happens inside the
  // playbook handler, not the per-tick orchestrator emit scope). A
  // no-op emit keeps the dispatcher signature uniform; if a future
  // playbook handler needs the retry signal it can wire its own emit.
  const dispatchFn =
    args.adapters.dispatch ?? buildDefaultDispatch(args.config, args.adapters, () => undefined);
  const playbook = await runPlaybook(ctx, {
    catalogue: args.catalogue,
    escalate: args.escalateFn,
    state: tracker,
    deps: {
      runner: args.adapters.runner ?? defaultRunner,
      sleep: args.adapters.sleep ?? defaultSleep,
      logger: args.logger,
      // The playbook's redispatch hook reuses the same dispatcher the
      // orchestrator built for normal flow — handlers that re-spawn the
      // dev get the SAME pipeline path, just executed again.
      redispatch: dispatchFn,
    },
  });
  return {
    outcome: playbook.outcome,
    matchedMode: playbook.matchedMode,
    events: [...playbook.events],
    result: playbook.pipelineResult,
    note: playbook.note,
  };
}

// ── RFC-0015 Phase 3 helpers ──────────────────────────────────────────

/** Build a cadence state initialised at the configured base interval. */
export function makeInitialCadenceState(baseSec: number): CadenceState {
  return {
    currentIntervalSec: Math.max(0, baseSec),
    idleStreak: 0,
    lastFrontierIds: new Set(),
  };
}

/**
 * Reset the backoff curve to the configured base interval. Called on
 * dispatch (the loop made forward progress) AND on new-task arrival
 * (the queue gained work since the last tick). Also wipes the idle
 * streak counter so the next idle tick starts the curve fresh.
 */
function resetCadence(state: CadenceState, config: OrchestratorConfig): void {
  state.currentIntervalSec = Math.max(0, config.tickIntervalSec);
  state.idleStreak = 0;
}

/**
 * Apply the Q3 wake condition: if any candidate ID in this tick wasn't
 * present last tick, treat it as a new arrival + reset the backoff. The
 * cadence's `lastFrontierIds` is then refreshed so the NEXT tick can do
 * the same comparison.
 */
function applyNewTaskWakeIfApplicable(
  state: CadenceState,
  config: OrchestratorConfig,
  candidates: ReadonlyArray<{ id: string }>,
): void {
  const currentIds = new Set(candidates.map((c) => c.id));
  const hasNew = [...currentIds].some((id) => !state.lastFrontierIds.has(id));
  if (hasNew) resetCadence(state, config);
  state.lastFrontierIds = currentIds;
}

/**
 * Record an idle-tick event + advance the backoff curve. Returns the
 * event so the caller can pin it to the tick result.
 */
function recordIdleTick(
  state: CadenceState,
  config: OrchestratorConfig,
  reasonType: OrchestratorIdleEvent['type'],
  rejectedCount: number,
  now: () => Date,
): OrchestratorIdleEvent {
  state.idleStreak += 1;
  const base = Math.max(1, config.tickIntervalSec);
  const doubled = state.currentIntervalSec * 2;
  state.currentIntervalSec = Math.min(MAX_IDLE_SLEEP_SEC, Math.max(base, doubled));
  const ts = now().toISOString();
  if (reasonType === 'OrchestratorIdleAllFiltered') {
    return { type: 'OrchestratorIdleAllFiltered', ts, idleStreak: state.idleStreak, rejectedCount };
  }
  return { type: 'OrchestratorIdleNoWork', ts, idleStreak: state.idleStreak };
}

/**
 * Drop stuck-counter rows for IDs no longer in the frontier (their owning
 * task has either landed in `completed/`, been cancelled, or been removed
 * from the dispatch queue for some other reason). Keeps the in-memory map
 * bounded by frontier size rather than orchestrator lifetime.
 */
function pruneStuckCounters(
  counters: Map<string, StuckCounterEntry>,
  candidateIds: ReadonlyArray<string>,
): void {
  const keep = new Set(candidateIds.map((id) => id.toLowerCase()));
  for (const key of [...counters.keys()]) {
    if (!keep.has(key)) counters.delete(key);
  }
}

interface RecordFilterEventOpts {
  taskId: string;
  chainResult: FilterChainResult;
  stuckCounters: Map<string, StuckCounterEntry>;
  now: () => Date;
}

/**
 * Convert a filter chain result into an `OrchestratorFilterEvent` and
 * (when the chain rejected the candidate) bump the stuck-counter +
 * conditionally emit `OrchestratorStuckCandidate`. Resets the counter
 * when the chain admitted the candidate.
 */
function recordFilterEvent(opts: RecordFilterEventOpts): OrchestratorFilterEvent {
  const ts = opts.now().toISOString();
  const counterKey = opts.taskId.toLowerCase();

  if (opts.chainResult.passed) {
    // Admitted — wipe the stuck streak so a future skip starts clean.
    opts.stuckCounters.delete(counterKey);
    return {
      ts,
      taskId: opts.taskId,
      trace: opts.chainResult,
      stuckEvent: null,
      blockedEvent: null,
    };
  }

  const failure = opts.chainResult.failure;
  const blockedEvent = failure ? toBlockedEvent(opts.taskId, failure, ts) : null;

  // Bump the per-task stuck counter; emit the stuck event the first tick
  // we cross the threshold so operators see the signal exactly once per
  // streak (not on every subsequent tick).
  const reason = failure?.filter ?? 'unknown';
  const prior = opts.stuckCounters.get(counterKey);
  const next: StuckCounterEntry = {
    ticks: (prior?.ticks ?? 0) + 1,
    reason,
    emittedStuckEvent: prior?.emittedStuckEvent ?? false,
  };
  opts.stuckCounters.set(counterKey, next);

  let stuckEvent: OrchestratorStuckCandidateEvent | null = null;
  if (next.ticks > STUCK_CANDIDATE_THRESHOLD && !next.emittedStuckEvent) {
    stuckEvent = {
      type: 'OrchestratorStuckCandidate',
      ts,
      taskId: opts.taskId,
      reason,
      ticksSinceFirstSkip: next.ticks,
    };
    next.emittedStuckEvent = true;
  }

  return { ts, taskId: opts.taskId, trace: opts.chainResult, stuckEvent, blockedEvent };
}

/** Map a filter-chain failure to the matching RFC §7.1 event payload. */
function toBlockedEvent(
  taskId: string,
  failure: FilterChainResult['trace'][number],
  ts: string,
): OrchestratorBlockedEvent | null {
  const detail = failure.detail;
  if (!detail) return null;
  switch (detail.kind) {
    case 'dependency-blocked':
      return { type: 'OrchestratorBlockedByDependency', ts, taskId, blockers: detail.blockers };
    case 'dor-blocked':
      return {
        type: 'OrchestratorBlockedByDor',
        ts,
        taskId,
        verdict: detail.verdict,
        signedAt: detail.signedAt,
      };
    case 'awaiting-external':
      return {
        type: 'OrchestratorAwaitingExternal',
        ts,
        taskId,
        externalDeps: detail.blocking.map((d) => ({ id: d.id, kind: d.kind })),
        allExternalDeps: detail.all.map((d) => ({ id: d.id, kind: d.kind })),
      };
    case 'orphan-parent-needs-closure':
      return {
        type: 'OrchestratorOrphanParent',
        ts,
        taskId,
        completedChildren: detail.completedChildren,
      };
    case 'blocked': {
      const ev: OrchestratorTaskBlockedEvent = {
        type: 'TaskBlocked',
        ts,
        taskId,
        reason: detail.reason,
      };
      if (detail.until !== undefined) ev.until = detail.until;
      return ev;
    }
    case 'not-dispatchable': {
      const ev: OrchestratorBlockedByDispatchabilityEvent = {
        type: 'OrchestratorBlockedByDispatchability',
        ts,
        taskId,
        dispatchableReason: detail.dispatchableReason,
      };
      return ev;
    }
    case 'blast-radius-overlap': {
      const ev: OrchestratorBlockedByBlastRadiusOverlapEvent = {
        type: 'OrchestratorBlockedByBlastRadiusOverlap',
        ts,
        taskId,
        inFlightTaskId: detail.inFlightTaskId,
        overlap: detail.overlap,
        overlapCount: detail.overlapCount,
      };
      return ev;
    }
    case 'open-pull-request-exists': {
      const ev: OrchestratorBlockedByOpenPullRequestEvent = {
        type: 'OrchestratorBlockedByOpenPullRequest',
        ts,
        taskId,
        prNumber: detail.prNumber,
        isDraft: detail.isDraft,
        branchName: detail.branchName,
      };
      if (detail.prUrl !== undefined) ev.prUrl = detail.prUrl;
      return ev;
    }
    case 'already-in-flight':
      // AlreadyInFlight rejections are handled as `OrchestratorTaskAlreadyInFlight`
      // events separately in the loop — they don't map to a `BlockedEvent` arm.
      return null;
    case 'captures-pending':
      // RFC-0024 §9.3 — captures-pending is logged in the filter trace;
      // no dedicated event type in the schema yet (follow-up: add
      // OrchestratorBlockedByCapturesPending to the event schema in a
      // follow-up task).
      return null;
  }
}

/**
 * RFC-0015 Phase 3 + Phase 4 — strip the redundant `ts` from a structured
 * blocked event (the emitter stamps a fresh `ts` from the wall clock at
 * append time) and forward the per-type payload to `writeEvent()`. Keeps
 * the events.jsonl payload shape identical to the schema-validated
 * canonical form per `spec/schemas/orchestrator-events.v1.schema.json`.
 */
function toEmittableBlockedEvent(blocked: OrchestratorBlockedEvent): Omit<OrchestratorEvent, 'ts'> {
  switch (blocked.type) {
    case 'OrchestratorBlockedByDependency':
      return {
        type: 'OrchestratorBlockedByDependency',
        taskId: blocked.taskId,
        blockers: [...blocked.blockers],
      };
    case 'OrchestratorBlockedByDor':
      return {
        type: 'OrchestratorBlockedByDor',
        taskId: blocked.taskId,
        verdict: blocked.verdict,
        signedAt: blocked.signedAt,
      };
    case 'OrchestratorAwaitingExternal':
      return {
        type: 'OrchestratorAwaitingExternal',
        taskId: blocked.taskId,
        externalDeps: blocked.externalDeps.map((d) => ({ id: d.id, kind: d.kind })),
        allExternalDeps: blocked.allExternalDeps.map((d) => ({ id: d.id, kind: d.kind })),
      };
    case 'OrchestratorOrphanParent':
      return {
        type: 'OrchestratorOrphanParent',
        taskId: blocked.taskId,
        completedChildren: [...blocked.completedChildren],
      };
    case 'TaskBlocked': {
      const payload: Omit<OrchestratorEvent, 'ts'> = {
        type: 'TaskBlocked',
        taskId: blocked.taskId,
        reason: blocked.reason,
      };
      if (blocked.until !== undefined) payload.until = blocked.until;
      return payload;
    }
    case 'OrchestratorBlockedByDispatchability':
      return {
        type: 'OrchestratorBlockedByDispatchability',
        taskId: blocked.taskId,
        dispatchableReason: blocked.dispatchableReason,
      };
    case 'OrchestratorBlockedByBlastRadiusOverlap':
      return {
        type: 'OrchestratorBlockedByBlastRadiusOverlap',
        taskId: blocked.taskId,
        inFlightTaskId: blocked.inFlightTaskId,
        overlap: [...blocked.overlap],
        overlapCount: blocked.overlapCount,
      };
    case 'OrchestratorBlockedByOpenPullRequest': {
      const payload: Omit<OrchestratorEvent, 'ts'> = {
        type: 'OrchestratorBlockedByOpenPullRequest',
        taskId: blocked.taskId,
        prNumber: blocked.prNumber,
        isDraft: blocked.isDraft,
        branchName: blocked.branchName,
      };
      if (blocked.prUrl !== undefined) payload.prUrl = blocked.prUrl;
      return payload;
    }
  }
}

/**
 * Run the orchestrator loop until shutdown. Returns the array of completed
 * tick results (useful for test assertions + cron invocations that pass
 * `maxTicks: 1`).
 */
export async function runOrchestratorLoop(
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters = {},
): Promise<OrchestratorTickResult[]> {
  if (!isOrchestratorEnabled()) {
    throw new OrchestratorDisabledError(orchestratorDisabledMessage());
  }
  const logger = adapters.logger ?? DEFAULT_LOGGER;
  const sleep = adapters.sleep ?? defaultSleep;
  // RFC-0015 Phase 3 + Phase 4 — build a single adapter bag shared across
  // all ticks in this loop session:
  //   - Phase 4: mint a stable runId so every emitted event is correlatable
  //     across the date-rotated file boundary. Tests that pre-set
  //     `adapters.runId` win over the random mint.
  //   - Phase 3: pre-allocate the cadence + stuck-counter state so the
  //     backoff curve advances continuously and stuck-candidate streaks
  //     survive between ticks. Tests can pre-populate via the adapters
  //     bag; production starts fresh on every loop start (per RFC §13 Q2's
  //     stateless-recovery model — Phase 4 will eventually persist the
  //     stuck counters to `$ARTIFACTS_DIR/_orchestrator/state.json` for
  //     resume-across-restart).
  const sharedAdapters: OrchestratorAdapters = {
    ...adapters,
    runId: adapters.runId ?? randomUUID(),
    stuckCounters: adapters.stuckCounters ?? new Map<string, StuckCounterEntry>(),
    cadenceState: adapters.cadenceState ?? makeInitialCadenceState(config.tickIntervalSec),
    // RFC-0015 / AISDLC-179 — pre-warm the in-flight map from on-disk
    // worktree sentinels on cold start so a restart-after-crash doesn't
    // re-dispatch tasks whose worktrees still exist. Tests that pre-set
    // `adapters.inFlight` win over the reconstruction (e.g. to assert the
    // map is empty on a clean cold start, or to inject a synthetic entry).
    inFlight: adapters.inFlight ?? reconstructInFlightFromWorktrees(config.workDir),
  };

  const ticks: OrchestratorTickResult[] = [];
  let tickNumber = 0;
  let shouldStop = false;

  // Drain on SIGINT/SIGTERM. Per RFC §13 Q2 (stateless + idempotent finalize)
  // we don't persist anything — the next start picks up where we left off
  // by re-reading the frontier. So "drain" just means "let the in-flight
  // tick finish, then exit".
  const onSignal = (signal: NodeJS.Signals): void => {
    logger.warn(`[orchestrator] received ${signal}; draining + exiting after current tick`);
    shouldStop = true;
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    while (!shouldStop) {
      tickNumber += 1;
      const tick = await runOrchestratorTick(config, sharedAdapters, tickNumber);
      ticks.push(tick);
      if (config.maxTicks !== null && tickNumber >= config.maxTicks) break;
      if (shouldStop) break;
      // RFC-0015 Phase 3 (Q3 + Q5) — sleep the backoff-aware interval, NOT
      // the static `config.tickIntervalSec`. The tick result carries the
      // computed value so tests can assert the curve from the result alone.
      await sleep(tick.nextSleepSec * 1000);
    }
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  }

  return ticks;
}

/**
 * Build the read-only orchestrator status (used by `cli-orchestrator status`).
 * Does NOT dispatch anything — purely an inspection surface.
 *
 * AISDLC-223: also computes the `blocked` list by walking the frontier and
 * collecting tasks whose `blocked.reason` frontmatter field is non-empty.
 */
export async function buildOrchestratorStatus(
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters = {},
  lastTick: OrchestratorTickResult | null = null,
): Promise<OrchestratorStatus> {
  const frontierFn = adapters.frontier ?? buildDefaultFrontier(config);
  const blockedLoader = adapters.taskBlockedLoader ?? buildDefaultBlockedLoader(config.workDir);
  const enabled = isOrchestratorEnabled();
  const front = frontierFn();

  // AISDLC-223 — build the blocked list by inspecting each frontier
  // candidate's `blocked:` frontmatter. Tasks blocked by this field are
  // ready by every OTHER criterion but held by the operator.
  const blocked: OrchestratorStatus['blocked'] = [];
  for (const candidate of front) {
    const fm = blockedLoader(candidate.id);
    const reason = fm?.reason?.trim() ?? '';
    if (reason !== '') {
      const entry: { taskId: string; reason: string; until?: string } = {
        taskId: candidate.id,
        reason,
      };
      if (fm?.until !== undefined) entry.until = fm.until;
      blocked.push(entry);
    }
  }

  return {
    frontier: front,
    queueDepth: front.length,
    lastTick,
    config,
    enabled,
    blocked,
  };
}

/** Distinguished error raised when the loop refuses to start. */
export class OrchestratorDisabledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrchestratorDisabledError';
  }
}

// ── AISDLC-358: parent-branch guard ──────────────────────────────────

/**
 * AISDLC-358 — Pattern-C contract enforcement: parent working tree MUST
 * be on `main` before any tick runs. Auto-recovers when clean; refuses
 * when dirty.
 *
 * AISDLC-363 — defense-in-depth additions:
 *   1. GH merge-queue probe: when the current branch starts with
 *      `gh-readonly-queue/`, skip silently. The queue's ephemeral
 *      branch is not an operator mistake; checking out `main` from
 *      inside a queue probe would defeat the queue's purpose.
 *   2. Shallow-clone / missing local ref: if `git checkout main` fails
 *      with `pathspec 'main' did not match`, the repo is a shallow CI
 *      clone with no local `main` ref. Skip with warn rather than
 *      throw — the guard is a Pattern-C operator workflow protection,
 *      not a CI gate.
 *
 * Exported so callers can inject it as a named function in production
 * without having to wire up a full shell script. Tests inject
 * `parentBranchGuard: async () => {}` to keep their workdirs hermetic.
 */
export async function runParentBranchGuard(
  workDir: string,
  runner: Runner = defaultRunner,
  logger: PipelineLogger = DEFAULT_LOGGER,
): Promise<void> {
  // Resolve current branch.
  const branchResult = await runner('git', ['symbolic-ref', '--short', 'HEAD'], {
    cwd: workDir,
    allowFailure: true,
  });
  if (branchResult.code !== 0) {
    // Detached HEAD or not a git repo — can't enforce the contract; skip.
    logger.warn(
      `[orchestrator] parent-branch-guard: cannot resolve HEAD (code=${branchResult.code}); skipping`,
    );
    return;
  }
  const currentBranch = branchResult.stdout.trim();

  if (currentBranch === 'main') return; // Already on main — nothing to do.

  // AISDLC-363 defense-in-depth: GH merge-queue probe branches are sanctioned
  // ephemeral state; skip silently so CI never fires the guard.
  // Use logger.info (not warn) — this is an EXPECTED skip on every queue probe,
  // not an anomaly that requires operator attention. AISDLC-363 code-reviewer MAJOR.
  if (currentBranch.startsWith('gh-readonly-queue/')) {
    logger.info(
      `[orchestrator] parent-branch-guard: running in GH merge-queue branch ` +
        `(${currentBranch}); skipping guard`,
    );
    return;
  }

  logger.warn(
    `[orchestrator] parent-branch-guard: parent working tree is on ` +
      `'${currentBranch}' (expected 'main'); attempting auto-recovery`,
  );

  // Check working-tree cleanliness before any destructive op.
  const statusResult = await runner('git', ['status', '--porcelain'], {
    cwd: workDir,
    allowFailure: true,
  });
  const dirtyLines = (statusResult.stdout ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '' && !l.startsWith('??'));

  if (dirtyLines.length > 0) {
    const sample = dirtyLines.slice(0, 5).join('\n');
    logger.error(
      `[orchestrator] parent-branch-guard: parent working tree is DIRTY on '${currentBranch}'.\n` +
        `Uncommitted tracked changes:\n${sample}\n` +
        `Recovery: stash, commit, or discard, then re-run.`,
    );
    throw new ParentNotOnMainError(
      `Parent working tree is on '${currentBranch}' with uncommitted changes. ` +
        `Auto-recovery aborted — resolve manually: git stash && git checkout main.`,
    );
  }

  // Working tree is clean — auto-checkout main.
  const checkoutResult = await runner('git', ['checkout', 'main'], {
    cwd: workDir,
    allowFailure: true,
  });

  if (checkoutResult.code !== 0) {
    const errText = (checkoutResult.stderr ?? '') + (checkoutResult.stdout ?? '');

    // AISDLC-363 defense-in-depth: shallow CI clone has no local `main` ref.
    if (errText.includes("pathspec 'main' did not match")) {
      logger.warn(
        `[orchestrator] parent-branch-guard: 'git checkout main' failed with pathspec error — ` +
          `likely a shallow CI clone with no local main ref; skipping guard`,
      );
      return;
    }

    throw new ParentNotOnMainError(
      `Failed to checkout main from '${currentBranch}': ${errText.slice(0, 200)}`,
    );
  }

  logger.info(
    `[orchestrator] parent-branch-guard: auto-recovered parent from '${currentBranch}' to main`,
  );
}

/** Raised by `runParentBranchGuard` when it cannot auto-recover the parent branch. */
export class ParentNotOnMainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParentNotOnMainError';
  }
}

// ── Default adapters ──────────────────────────────────────────────────

/**
 * RFC-0015 Phase 4 — build a per-tick emitter that stamps each event
 * with the orchestrator's runId + the current tick number, then forwards
 * to either the injected sink (tests) or the on-disk events writer
 * (production).
 *
 * Returns a synchronous fire-and-forget — emission is best-effort per
 * RFC §7.3 and a thrown sink is swallowed so the orchestrator hot loop
 * is never crashed by an observability hiccup.
 */
function buildEmitter(
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters,
  tickNumber: number,
): (event: Omit<OrchestratorEvent, 'ts'> & { ts?: string }) => void {
  const artifactsDir =
    adapters.artifactsDir ?? process.env.ARTIFACTS_DIR ?? join(config.workDir, 'artifacts');
  const sink =
    adapters.emitEvent ??
    ((event: OrchestratorEvent): void => {
      writeEvent(event, { artifactsDir });
    });
  return (event): void => {
    const enriched: OrchestratorEvent = {
      ...event,
      ts: event.ts || new Date().toISOString(),
      tick: tickNumber,
      runId: adapters.runId,
    } as OrchestratorEvent;
    try {
      sink(enriched);
    } catch {
      // Swallow — observability must never crash the loop.
    }
  };
}

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildDefaultFrontier(config: OrchestratorConfig): FrontierFn {
  return () => {
    // Use the same in-process frontier query the cli-deps subcommand calls.
    // When AI_SDLC_DEPS_COMPOSITION is on we get the effective-priority sort
    // for free; off we get the baseline `id ASC` order.
    const graph = buildDependencyGraph({ workDir: config.workDir }, () => {
      // Suppress per-tick stale-task warnings — they belong on cli-deps' own
      // surface, not in the orchestrator hot loop.
    });
    const baseline = frontier(graph);
    const ranked = sortFrontierByEffectivePriority(graph, baseline);
    return ranked.map((r) => ({ id: r.id, title: r.title }));
  };
}

/**
 * RFC-0015 Phase 3 — default graph loader for the filter chain. Builds a
 * fresh `DependencyGraph` from the on-disk backlog directories; matches
 * the convention `buildDefaultFrontier` uses so both callers see the same
 * snapshot when invoked back-to-back in a single tick.
 */
function buildDefaultGraphLoader(config: OrchestratorConfig): () => DependencyGraph {
  return () => buildDependencyGraph({ workDir: config.workDir }, () => undefined);
}

/**
 * RFC-0015 Phase 3 — default frontmatter labels loader for the DoR
 * filter's `dor-bypass` check. Reads the on-disk task file via the same
 * helpers `cli-deps` uses and returns the parsed `labels:` array
 * (lowercased for case-insensitive comparison). Returns `[]` on any
 * read / parse error — a missing-or-malformed file should never SILENTLY
 * admit a task that lacks a real bypass label.
 */
function buildDefaultLabelsLoader(workDir: string): (taskId: string) => readonly string[] {
  return (taskId): readonly string[] => {
    try {
      const path = findTaskFile(taskId, workDir);
      if (!path || !existsSync(path)) return [];
      const raw = readFileSync(path, 'utf8');
      const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
      if (!fmMatch) return [];
      const fm = parseSimpleYaml(fmMatch[1]);
      const labels = fm.labels;
      if (!Array.isArray(labels)) return [];
      return labels
        .filter((l): l is string => typeof l === 'string')
        .map((l) => l.trim().toLowerCase());
    } catch {
      return [];
    }
  };
}

/**
 * AISDLC-223 — default `blocked:` frontmatter loader for the Blocked
 * filter. Reads the on-disk task file and returns the parsed `blocked:`
 * object when present. Returns `undefined` on any read / parse error or
 * when the field is absent — a missing field means "not blocked", which
 * is the backward-compatible default.
 */
function buildDefaultBlockedLoader(
  workDir: string,
): (taskId: string) => import('./filters/blocked.js').BlockedFrontmatter | undefined {
  return (taskId) => {
    try {
      const path = findTaskFile(taskId, workDir);
      if (!path || !existsSync(path)) return undefined;
      const raw = readFileSync(path, 'utf8');
      const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
      if (!fmMatch) return undefined;
      const fm = parseSimpleYaml(fmMatch[1]);
      const b = fm.blocked;
      if (!b || typeof b !== 'object' || Array.isArray(b)) return undefined;
      const br = b as Record<string, unknown>;
      const reason = typeof br.reason === 'string' ? br.reason : undefined;
      const until = typeof br.until === 'string' ? br.until : undefined;
      const unblockedBy = Array.isArray(br.unblockedBy)
        ? (br.unblockedBy as unknown[]).filter((x: unknown): x is string => typeof x === 'string')
        : undefined;
      return { reason, until, unblockedBy };
    } catch {
      return undefined;
    }
  };
}

/**
 * AISDLC-243 — default `dispatchable:` + `dispatchableReason:` frontmatter
 * loader for the Dispatchability filter. Reads the on-disk task file and
 * returns the parsed values when present. Returns `{ dispatchable: undefined,
 * dispatchableReason: undefined }` on any read / parse error or when the field
 * is absent — an absent `dispatchable` field means `true` (backward-compatible
 * default: all pre-243 tasks are dispatchable unless explicitly opted out).
 */
function buildDefaultDispatchableLoader(workDir: string): (taskId: string) => {
  dispatchable: boolean | undefined;
  dispatchableReason: string | undefined;
} {
  return (taskId) => {
    try {
      const path = findTaskFile(taskId, workDir);
      if (!path || !existsSync(path))
        return { dispatchable: undefined, dispatchableReason: undefined };
      const raw = readFileSync(path, 'utf8');
      const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
      if (!fmMatch) return { dispatchable: undefined, dispatchableReason: undefined };
      const fm = parseSimpleYaml(fmMatch[1]);
      const d = fm.dispatchable;
      const dispatchable = typeof d === 'boolean' ? d : undefined;
      const r = fm.dispatchableReason;
      const dispatchableReason = typeof r === 'string' ? r : undefined;
      return { dispatchable, dispatchableReason };
    } catch {
      return { dispatchable: undefined, dispatchableReason: undefined };
    }
  };
}

/**
 * AISDLC-318 (RFC-0009 §7.4) — default `maxBudgetUsd` frontmatter loader
 * for the HC_cost channel. Reads the on-disk task file and returns the
 * `maxBudgetUsd` field when present. Returns `undefined` when the field is
 * absent (task is NOT cost-sensitive — HC_cost is a no-op for it).
 *
 * Degrade-open: any read / parse error → `undefined` (task treated as
 * not cost-sensitive, preserving backward-compat with tasks that predate
 * this field).
 */
function buildDefaultMaxBudgetUsdLoader(workDir: string): (taskId: string) => number | undefined {
  return (taskId) => {
    try {
      const path = findTaskFile(taskId, workDir);
      if (!path || !existsSync(path)) return undefined;
      const raw = readFileSync(path, 'utf8');
      const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
      if (!fmMatch) return undefined;
      const fm = parseSimpleYaml(fmMatch[1]);
      return extractMaxBudgetUsd(fm as Record<string, unknown>);
    } catch {
      return undefined;
    }
  };
}

/**
 * AISDLC-229 / AISDLC-352 — resolve which spawner kind to use for the
 * umbrella dispatch.
 *
 * Decision tree:
 *   1. If `adapters.umbrellaSpawnerKind` is explicitly set, use it.
 *      (The CLI always sets this via `buildAdapters`; since AISDLC-352 the
 *      CLI default for `--spawner` is `claude`, so the adapter will carry
 *      `claude` unless the operator passes an explicit flag.)
 *   2. If `AI_SDLC_ORCHESTRATOR_SPAWNER` is set, use it.
 *   3. If `AI_SDLC_ORCHESTRATOR_SPAWNER_FALLBACK=api-key` is set AND the
 *      umbrella will need the fallback (checked post-hoc after the umbrella
 *      runs — see `buildDefaultUmbrellaDispatch`), fall back to `api-key`.
 *   4. Otherwise default to `claude` (subscription billing via `claude -p`,
 *      AISDLC-352).
 *
 * RFC-0041 Phase 3.3 (AISDLC-377.6) removed the legacy `claude-cli` inline-
 * manifest spawner kind. The supported kinds are `mock`, `api-key`, `claude`,
 * `codex`, and `copilot` (AISDLC-429.3 wired the GitHub Copilot CLI spawner
 * — see docs/operations/copilot-spawner.md).
 */
export function resolveUmbrellaSpawnerKind(adapters: OrchestratorAdapters): SpawnerKind {
  if (adapters.umbrellaSpawnerKind) return adapters.umbrellaSpawnerKind;
  const envKind = resolveEnvUmbrellaSpawnerKind();
  if (envKind) return envKind;
  return 'claude';
}

function resolveEnvUmbrellaSpawnerKind(): SpawnerKind | undefined {
  const raw = (process.env[ORCHESTRATOR_SPAWNER_ENV] ?? '').trim();
  if (!raw) return undefined;
  if (
    raw === 'mock' ||
    raw === 'api-key' ||
    raw === 'claude' ||
    raw === 'codex' ||
    raw === 'copilot'
  ) {
    return raw;
  }
  // RFC-0041 Phase 3.3 (AISDLC-377.6) — `claude-cli` was removed; surface a
  // pointed migration message rather than the generic "must be one of" list
  // so legacy env-var configurations get an actionable error.
  if (raw === 'claude-cli') {
    throw new Error(
      `${ORCHESTRATOR_SPAWNER_ENV}=claude-cli is no longer supported. ` +
        'The `claude-cli` inline-manifest spawner was removed in RFC-0041 ' +
        'Phase 3.3 (AISDLC-377.6). Set ' +
        `${ORCHESTRATOR_SPAWNER_ENV}=claude (default), api-key, codex, or copilot, ` +
        'or unset it. See docs/operations/claude-cli-spawner-removed.md.',
    );
  }
  throw new Error(
    `${ORCHESTRATOR_SPAWNER_ENV} must be one of: mock, api-key, claude, codex, copilot`,
  );
}

/**
 * AISDLC-229 — extract `prNumber` from a GitHub PR URL.
 * Returns `null` on parse failure.
 */
function parsePrNumber(prUrl: string | null): number | null {
  if (!prUrl) return null;
  const m = prUrl.match(/\/pull\/(\d+)/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isNaN(n) ? null : n;
}

/**
 * AISDLC-229 — build a `PipelineOutcomeDetail` from an `ExecuteCommandResult`.
 * Returns `undefined` when the result carries no pipeline data (pre-review
 * failure paths where `result.pipeline` is absent).
 */
function extractPipelineDetail(
  execResult: ExecuteCommandResult,
): PipelineOutcomeDetail | undefined {
  const pr = execResult.pipeline;
  if (!pr) return undefined;

  // reviewer verdicts — extract from finalVerdict if available
  let reviewerVerdicts: PipelineOutcomeDetail['reviewerVerdicts'] = null;
  if (pr.finalVerdict?.verdicts && pr.finalVerdict.verdicts.length > 0) {
    const verdictMap: Record<string, 'approved' | 'changes-requested'> = {};
    for (const v of pr.finalVerdict.verdicts) {
      if (
        v.agentId === 'code-reviewer' ||
        v.agentId === 'test-reviewer' ||
        v.agentId === 'security-reviewer'
      ) {
        const role = v.agentId.replace('-reviewer', '') as 'code' | 'test' | 'security';
        verdictMap[role] = v.approved ? 'approved' : 'changes-requested';
      }
    }
    if (verdictMap.code && verdictMap.test && verdictMap.security) {
      reviewerVerdicts = {
        code: verdictMap.code,
        test: verdictMap.test,
        security: verdictMap.security,
      };
    }
  }

  return {
    attestationSha: null, // no direct attestation SHA on PipelineResult; enriched post-hoc
    prNumber: parsePrNumber(pr.prUrl),
    reviewerVerdicts,
    iterations: pr.iterations ?? null,
  };
}

/**
 * AISDLC-229 — default umbrella dispatcher that calls `runExecuteCommand`
 * (the AISDLC-182 umbrella CLI entry point) instead of `executePipeline`
 * directly. This ensures the full Step 0-13 pipeline runs, including:
 * Step 7 (reviewer spawning), Step 8 (verdict aggregation), Step 10
 * (DSSE attestation sign), Step 11 (push + PR), Step 12 (sibling PRs).
 *
 * Spawner selection:
 *   1. Default: `claude` (subscription billing via `claude -p`, AISDLC-352).
 *      RFC-0041 Phase 3.3 (AISDLC-377.6) removed the legacy `claude-cli`
 *      inline-manifest kind; supported kinds are now `mock`, `api-key`,
 *      `claude`, and `codex`.
 *   2. Fallback: the `AI_SDLC_ORCHESTRATOR_SPAWNER_FALLBACK=api-key` retry
 *      path was originally wired for the `claude-cli` "manifest not consumed"
 *      failure mode; with `claude-cli` removed it is now a no-op
 *      (left in place so a future spawner can opt back in by extending the
 *      `wantFallback` predicate).
 *   3. Otherwise: record `failure: { type: 'spawner-unavailable', ... }` and
 *      set outcome to `aborted` so the tick continues without blocking.
 *
 * NOTE: The `api-key` fallback path uses ANTHROPIC_API_KEY. If the key is
 * missing, the umbrella will return `ok: false` with an appropriate reason,
 * which surfaces as `failure: { type: 'unknown', ... }`.
 */
/**
 * AISDLC-225 — build a `UmbrellaDispatchFn` that reads a pre-written
 * `dispatch-result.json` and calls `executePipeline()` with a prefill
 * spawner that returns the on-disk `SubagentResult` for the `developer`
 * spawn call. All subsequent spawner calls (reviewers) go through the
 * normal `defaultSpawner()` path.
 *
 * This is the consumer-bridge continuation: the slash command body
 * already ran the Agent and wrote the result; this tick just needs to
 * advance the pipeline from Step 6 (parse developer return) onwards.
 *
 * When the file is missing or invalid, the function falls back to a
 * normal dispatch (same as if `continueFromResultPath` were not set),
 * so a stale `--continue-from-result` flag never silently breaks the
 * loop.
 */
function buildContinuationDispatch(
  resultPath: string,
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters,
  emit: (event: Omit<OrchestratorEvent, 'ts'> & { ts?: string }) => void,
): UmbrellaDispatchFn {
  const logger = adapters.logger ?? DEFAULT_LOGGER;

  return async (taskId): Promise<RichDispatchResult> => {
    // Read the dispatch-result.json written by the slash command body.
    const dispatchResult: DispatchResult | null = readDispatchResult({ resultPath });

    if (!dispatchResult) {
      logger.warn(
        `[orchestrator] --continue-from-result: no valid dispatch-result.json at ${resultPath}; ` +
          `falling back to normal dispatch for ${taskId}`,
      );
      // Fall back to the legacy direct-spawner path (same as default production behaviour).
      const legacyFn = buildDefaultDispatch(config, adapters, emit);
      return { result: await legacyFn(taskId) };
    }

    logger.info(
      `[orchestrator] --continue-from-result: restoring ${dispatchResult.status} result ` +
        `for ${dispatchResult.taskId} from ${resultPath}`,
    );

    // Build a "prefill spawner" that returns the pre-loaded SubagentResult when
    // asked for the developer type. Reviewer spawns go through the real spawner.
    const preloadedSubagentResult = dispatchResultToSubagentResult(dispatchResult);
    let developerSpawnConsumed = false;
    const baseSpawner = adapters.spawner ?? (await defaultSpawner());

    const prefillSpawner: SubagentSpawner = {
      spawn: async (opts) => {
        if (opts.type === 'developer' && !developerSpawnConsumed) {
          developerSpawnConsumed = true;
          logger.info(
            `[orchestrator] prefill-spawner: returning pre-loaded developer result ` +
              `(status=${preloadedSubagentResult.status}, durationMs=${preloadedSubagentResult.durationMs})`,
          );
          return preloadedSubagentResult;
        }
        return baseSpawner.spawn(opts);
      },
      spawnParallel: async (opts) => {
        return Promise.all(opts.map((o) => prefillSpawner.spawn(o)));
      },
    };

    const result = await executePipeline({
      taskId,
      workDir: config.workDir,
      spawner: prefillSpawner,
      runner: adapters.runner ?? defaultRunner,
      logger,
      autonomousMode: true,
      onDeveloperContractRetry: ({ initialOutputPreview, durationMs, phase, iteration }): void => {
        emit({
          type: 'DeveloperContractRetry',
          taskId,
          initialOutputPreview,
          retryDurationMs: durationMs,
          phase,
          ...(iteration !== undefined ? { iteration } : {}),
        });
      },
      onWorktreeAutoCleaned: (event): void => {
        emit({
          type: 'WorktreeAutoCleaned',
          taskId: event.taskId,
          branch: event.branch,
          reason: event.reason,
          hadOpenPR: event.hadOpenPR,
          hadUncommittedChanges: event.hadUncommittedChanges,
        });
      },
    });

    return { result };
  };
}

function buildDefaultUmbrellaDispatch(
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters,
  emit: (event: Omit<OrchestratorEvent, 'ts'> & { ts?: string }) => void,
  /**
   * AISDLC-373 — per-task file-path lookup for the single-PR `--task-from-file`
   * flow. Populated by the tick-body after `frontierFn()` returns. Returns
   * `undefined` for autonomous-frontier tasks (the file is already at the
   * default `<workDir>/backlog/tasks/` location, no override needed).
   */
  taskFilePathLookup?: (taskId: string) => string | undefined,
): UmbrellaDispatchFn {
  const logger = adapters.logger ?? DEFAULT_LOGGER;
  const spawnerKind = resolveUmbrellaSpawnerKind(adapters);
  const executor = adapters.umbrellaExecutor;

  return async (taskId): Promise<import('./types.js').RichDispatchResult> => {
    const taskFilePathOverride = taskFilePathLookup?.(taskId);
    const runUmbrella = async (kind: SpawnerKind): Promise<ExecuteCommandResult> => {
      if (executor) {
        // AISDLC-373 — forward the override to the test-injected executor when
        // present. Existing tests using the legacy `(taskId, kind) =>`
        // signature ignore the third arg without trouble.
        return executor(
          taskId,
          kind,
          taskFilePathOverride !== undefined ? { taskFilePathOverride } : undefined,
        );
      }
      return runExecuteCommand({
        taskId,
        workDir: config.workDir,
        spawnerKind: kind,
        maxIterations: 2,
        dryRun: false,
        run: true,
        logger,
        // AISDLC-373 — forward the operator-supplied task-file path through
        // to runExecuteCommand → executePipeline → Step 1 (validateTask) so the
        // worktree-local task file is found instead of returning `no task file
        // for <id>`.
        ...(taskFilePathOverride !== undefined ? { taskFilePathOverride } : {}),
      });
    };

    // First (and currently only) attempt with the configured spawner
    // (default: `claude` since AISDLC-352).
    //
    // AISDLC-229 AC #2's `AI_SDLC_ORCHESTRATOR_SPAWNER_FALLBACK=api-key`
    // retry was originally wired for the `--spawner claude-cli` "manifest not
    // consumed by slash command body" failure mode. RFC-0041 Phase 3.3
    // (AISDLC-377.6) removed the `claude-cli` spawner, so the retry guard
    // (`spawnerKind === 'claude-cli'`) would never fire — the branch was
    // dropped to keep the dispatcher easy to read. The env var is still
    // accepted (emitted as a billing-safety warning in cli/orchestrator.ts),
    // and the fallback can be re-introduced by extending the predicate when
    // a future spawner has an analogous transient unavailability mode.
    const execResult = await runUmbrella(spawnerKind);

    // Map ExecuteCommandResult → RichDispatchResult
    if (!execResult.ok) {
      // Umbrella reported failure — synthesise a PipelineResult so the tick
      // loop can reason about the outcome + run rollback if needed.
      const reason = execResult.reason ?? 'unknown umbrella failure';
      logger.warn(`[orchestrator] umbrella failed for ${taskId}: ${reason}`);
      const failureType: PipelineFailureDetail['type'] = (() => {
        if (reason.includes('developer-failed')) return 'developer-failed';
        if (reason.includes('developer-json-contract-violated'))
          return 'developer-json-contract-violated';
        if (reason.includes('aborted')) return 'aborted';
        if (reason.includes('spawner') || reason.includes('ANTHROPIC_API_KEY'))
          return 'spawner-unavailable';
        return 'unknown';
      })();
      const syntheticResult: PipelineResult = {
        taskId,
        branch: `ai-sdlc/${taskId.toLowerCase()}`,
        worktreePath: `${config.workDir}/.worktrees/${taskId.toLowerCase()}`,
        outcome:
          failureType === 'developer-failed'
            ? 'developer-failed'
            : failureType === 'developer-json-contract-violated'
              ? 'developer-json-contract-violated'
              : 'aborted',
        prUrl: null,
        siblingPrUrls: [],
        iterations: 0,
        finalVerdict: null,
        notes: reason,
      };
      return {
        result: syntheticResult,
        failure: { type: failureType, message: reason },
      };
    }

    // Umbrella succeeded — extract the PipelineResult + pipeline extras.
    const pr = execResult.pipeline;
    if (!pr) {
      // Dry-run plan — shouldn't happen in `run: true` mode but be defensive.
      const syntheticResult: PipelineResult = {
        taskId,
        branch: `ai-sdlc/${taskId.toLowerCase()}`,
        worktreePath: `${config.workDir}/.worktrees/${taskId.toLowerCase()}`,
        outcome: 'aborted',
        prUrl: null,
        siblingPrUrls: [],
        iterations: 0,
        finalVerdict: null,
        notes: 'umbrella returned ok without pipeline result (dry-run plan?)',
      };
      return {
        result: syntheticResult,
        failure: { type: 'unknown', message: 'umbrella ok but no pipeline result' },
      };
    }

    const pipelineDetail = extractPipelineDetail(execResult);
    return {
      result: pr,
      pipeline: pipelineDetail,
    };
  };
}

function buildDefaultDispatch(
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters,
  emit: (event: Omit<OrchestratorEvent, 'ts'> & { ts?: string }) => void,
  /**
   * AISDLC-373 — per-task file-path lookup for the single-PR `--task-from-file`
   * flow (see `buildDefaultUmbrellaDispatch` docs for the full rationale).
   */
  taskFilePathLookup?: (taskId: string) => string | undefined,
): DispatchFn {
  return async (taskId): Promise<PipelineResult> => {
    const spawner = adapters.spawner ?? (await defaultSpawner());
    const taskFilePathOverride = taskFilePathLookup?.(taskId);
    return executePipeline({
      taskId,
      workDir: config.workDir,
      spawner,
      runner: adapters.runner ?? defaultRunner,
      logger: adapters.logger ?? DEFAULT_LOGGER,
      // AISDLC-224 — set autonomousMode so Step 3 can self-heal stale
      // branches automatically (guarded by AI_SDLC_ORCHESTRATOR_AUTO_CLEANUP).
      autonomousMode: true,
      // AISDLC-373 — forward the operator-supplied task-file path through to
      // Step 1 (validateTask) so the worktree-local task file is found.
      ...(taskFilePathOverride !== undefined ? { taskFilePathOverride } : {}),
      // AISDLC-176 — forward the `DeveloperContractRetry` recovery
      // signal from `executePipeline()`'s Step 6 onto the orchestrator
      // events.jsonl bus. High-frequency emission of this event tells
      // operators the developer.md system prompt has drifted (the agent
      // forgot the JSON contract often enough that the retry is doing
      // more work than it should be); rare emission tells operators the
      // retry is the safety net it was designed to be.
      // AISDLC-196 — also forward `phase` + optional `iteration` so
      // operators can attribute the retry to the initial-dispatch path
      // (Step 5b/6) versus the iteration-loop path (Step 9, iter N>1).
      onDeveloperContractRetry: ({ initialOutputPreview, durationMs, phase, iteration }): void => {
        emit({
          type: 'DeveloperContractRetry',
          taskId,
          initialOutputPreview,
          retryDurationMs: durationMs,
          phase,
          ...(iteration !== undefined ? { iteration } : {}),
        });
      },
      // AISDLC-224 — forward Step 3's `WorktreeAutoCleaned` event onto the
      // orchestrator's events.jsonl bus. Without this hook, the event was
      // silently dropped on every real orchestrator run (code-reviewer #377
      // finding 2 — `setupWorktree`'s `emitEvent` was never threaded).
      onWorktreeAutoCleaned: (event): void => {
        emit({
          type: 'WorktreeAutoCleaned',
          taskId: event.taskId,
          branch: event.branch,
          reason: event.reason,
          hadOpenPR: event.hadOpenPR,
          hadUncommittedChanges: event.hadUncommittedChanges,
        });
      },
      // AISDLC-241 — activate the in-process mutex (and cross-process file
      // lock) for Step 3's `git worktree add`. The singleton `_globalMutex`
      // inside `withWorktreeMutex` serializes all concurrent ticks running
      // in the same Node.js process; `workDir` activates the advisory
      // `mkdir`-based file lock for the rare case of two independently
      // started `cli-orchestrator tick` processes racing the same repo.
      // The manual `/ai-sdlc execute` path leaves `mutexOpts` undefined,
      // preserving the no-lock backward-compatible default.
      mutexOpts: { workDir: config.workDir },
    });
  };
}

function buildDefaultEscalate(
  config: OrchestratorConfig,
  adapters: OrchestratorAdapters,
): EscalateFn {
  const runner = adapters.runner ?? defaultRunner;
  const logger = adapters.logger ?? DEFAULT_LOGGER;
  return async (taskId, reason, prUrl): Promise<void> => {
    logger.warn(
      `[orchestrator] escalation: task=${taskId} reason=${reason}` + (prUrl ? ` pr=${prUrl}` : ''),
    );
    if (!prUrl) return;
    // Adding a label is idempotent: if the label is already attached
    // GitHub returns 200 + no-op. We `allowFailure: true` so an escalation
    // never throws back into the loop and crashes a tick.
    const prNumber = /\/pull\/(\d+)/.exec(prUrl)?.[1];
    if (!prNumber) return;
    // AISDLC-1503: REST issues-labels API; `gh pr edit` goes through GraphQL and can fail.
    await runner(
      'gh',
      [
        'api',
        '-X',
        'POST',
        `repos/{owner}/{repo}/issues/${prNumber}/labels`,
        '-f',
        'labels[]=needs-human-attention',
      ],
      { cwd: config.workDir, allowFailure: true },
    );
  };
}

async function pushEscalation(
  escalate: EscalateFn,
  record: EscalationRecord,
): Promise<EscalationRecord> {
  // The escalator runs side-effecting work (gh CLI) — wrap it so a thrown
  // adapter doesn't crash the loop.
  try {
    await escalate(record.taskId, record.reason, record.prUrl);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ...record,
      reason: `${record.reason} (escalator threw: ${message})`,
    };
  }
  return record;
}
