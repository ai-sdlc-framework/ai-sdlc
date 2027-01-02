/**
 * Core types for the @ai-sdlc/pipeline-cli library.
 *
 * RFC-0012 Phase 1. These types are stable contracts shared across:
 *  - Tier 1 (slash command body) — invokes step functions via CLI subcommands
 *  - Tier 2 (TypeScript service `executePipeline`) — imports the step functions directly
 *  - MCP tool wrappers (Phase 3) — re-export the step signatures as MCP tools
 *
 * Keep this file dependency-free so it can be imported anywhere without
 * pulling in node-only or test-only modules. The one exception is the shared log that
 * `DEFAULT_LOGGER` writes to.
 */

import { createFileLog } from '@ai-sdlc/reference/log';

// ── Pipeline orchestration shapes ────────────────────────────────────

/**
 * Top-level options for `executePipeline()` (Tier 2 composite entry point).
 */
export interface PipelineOptions {
  /** Pre-built judgment context (tests); defaults to the one loaded from the repo's config. */
  judgment?: import('@ai-sdlc/reference').EvaluateJudgmentContext;
  /** Backlog task ID (e.g. "AISDLC-100.1"). Case-insensitive — internally normalised to lowercase. */
  taskId: string;
  /** Project root (where `backlog/`, `.ai-sdlc/`, `.worktrees/` live). Defaults to `process.cwd()`. */
  workDir: string;
  /** Subagent dispatch implementation. Required for Tier 2; Tier 1 uses Agent tool calls instead. */
  spawner?: SubagentSpawner;
  /**
   * Cap on TOTAL review iterations including the initial Step 5b/7b run.
   * Defaults to 2 (matches AISDLC-82) — i.e. one retry after a CHANGES_REQUESTED
   * verdict before flagging `needs-human-attention`.
   */
  maxReviewIterations?: number;
  /** Per-command timeout for the step 6 verify gate (AISDLC-1078); default 20 minutes. */
  verifyTimeoutMs?: number;
  /** Optional progress callback fired per iteration of the review loop. */
  onProgress?: (iteration: number, verdict: AggregatedVerdict) => Promise<void> | void;
  /** Optional logger; defaults to console. */
  logger?: PipelineLogger;
  /**
   * Optional command runner used by the deterministic steps (git/gh/etc.).
   * Defaults to `defaultRunner` (live `child_process.execFile`). Tests inject
   * a `FakeRunner` to assert + script the side-effect surface.
   */
  runner?: import('./runtime/exec.js').Runner;
  /**
   * Optional flag to skip the chore commit at finalize-task. Useful when running
   * the pipeline against a project root that isn't a real git repo (tests).
   */
  skipFinalizeCommit?: boolean;
  /**
   * AISDLC-176 — fired when the Step 6 retry helper recovered a
   * developer dispatch by re-prompting for the JSON envelope. The
   * orchestrator wires this to the `DeveloperContractRetry`
   * `events.jsonl` emission so operators can grep recovery frequency
   * (high frequency → time to strengthen the system prompt; rare → the
   * retry is doing its job).
   *
   * Tier 1 (slash command body) ignores this; only Tier 2 / orchestrator
   * dispatch consumers fire the events bus.
   */
  onDeveloperContractRetry?: (info: DeveloperContractRetryInfo) => void;
  /**
   * AISDLC-224 — when true, Step 3 (`setupWorktree`) will attempt
   * auto-cleanup when it detects a stale branch blocking worktree creation
   * (provided `AI_SDLC_ORCHESTRATOR_AUTO_CLEANUP` is also set). The
   * orchestrator loop sets this to true; the manual `/ai-sdlc execute` path
   * leaves it false (default OFF — no behavior change for the manual path).
   */
  autonomousMode?: boolean;
  /**
   * AISDLC-224 — orchestrator-side hook fired when Step 3's auto-cleanup
   * actually runs (cleanup-then-retry succeeded). Carries the
   * `WorktreeAutoCleaned` event payload so the orchestrator loop can
   * forward it to its events bus (events.jsonl).
   *
   * Set by `cli-orchestrator`'s default dispatcher; left undefined by the
   * manual `/ai-sdlc execute` path (no events bus to forward to).
   *
   * Note: emit happens inside `setupWorktree()` AFTER the retry succeeds
   * (so a partial-failure cleanup doesn't fire a misleading "cleaned"
   * event — code-reviewer #377 minor finding 4).
   */
  onWorktreeAutoCleaned?: (event: {
    type: 'WorktreeAutoCleaned';
    taskId: string;
    branch: string;
    reason: string;
    hadOpenPR: boolean;
    hadUncommittedChanges: boolean;
  }) => void;
  /**
   * AISDLC-241 — options forwarded to `withWorktreeMutex()` inside Step 3
   * (`setupWorktree`). When provided, `git worktree add` (and any sibling
   * cleanup ops) are serialized via the in-process mutex so concurrent
   * orchestrator ticks in the same process cannot race on `.git/config.lock`.
   *
   * The orchestrator's `buildDefaultDispatch` injects `{ workDir }` so all
   * concurrent ticks share the singleton in-process queue AND the cross-process
   * file lock. Manual `/ai-sdlc execute` leaves this undefined (default OFF —
   * no behaviour change for the single-dispatch path).
   */
  mutexOpts?: import('./runtime/worktree-mutex.js').WithWorktreeMutexOptions;
  /**
   * AISDLC-373 — explicit task-file path override. When set, Step 1
   * (`validateTask`) uses this path instead of scanning `<workDir>/backlog/tasks/`
   * for `<id-lower> - *.md`. Threaded through by the single-PR
   * `cli-orchestrator tick --task-from-file <path>` flow where the operator's
   * task file lives inside a `.worktrees/<id>/backlog/tasks/` subdirectory
   * the default `findTaskFile()` scan never visits.
   *
   * Mirrors the same knob `refineBacklogTask({ taskFilePathOverride })` already
   * exposes for `cli-dor-check`.
   */
  taskFilePathOverride?: string;
  /**
   * AISDLC-738 — set when the task is a finished one sent back for another
   * round. Step 3 re-enters the existing worktree and branch (never creating
   * one from `origin/main`), Step 5 injects `feedback` into the developer
   * prompt, and Step 11 lease-pushes and updates the existing PR instead of
   * opening a new one. When omitted, the pipeline reads it from the claimed
   * dispatch-board manifest of this task, if there is one.
   */
  resume?: { feedback: string; prNumber?: number };
  /**
   * AISDLC-738 — replaces the roster and process lookups that identify this
   * session when a manifest-derived resume is authorised (tests).
   */
  resumeIdentity?: import('./hierarchy/caller-identity.js').IdentityDeps;
  /** AISDLC-738 — replaces the trusted-policy lookup for the resume lease push (tests). */
  resumeLeasePolicy?: ResumeLeasePolicy;
  /**
   * AISDLC-393 — inline `TaskSpec` used to bypass Step 1's `findTaskFile`
   * lookup. When provided, the pipeline treats this spec as the source of
   * truth and skips reading any backlog task file. Combined with
   * `sourceKind: 'gh-issue'`, this is how `/ai-sdlc execute <issue-number>`
   * routes a GitHub issue through `executePipeline()` without materialising
   * a backlog file.
   *
   * The spec's `id` is used as the canonical task ID; callers MUST also pass
   * the same value in `taskId` so downstream branching (worktree path,
   * sentinel content, prompt rendering) stays consistent.
   *
   * When omitted, Step 1 falls through to the legacy `findTaskFile` path —
   * the backlog-task source-of-truth flow is unchanged (no regression).
   */
  taskSpec?: TaskSpec;
  /**
   * AISDLC-393 — discriminates which "source of truth" the pipeline is
   * running against:
   *   - `'backlog'` (default): backlog task file in `backlog/tasks/<id>-*.md`
   *     is the source. Step 4 patches its frontmatter to In Progress; Step
   *     10 moves it to `backlog/completed/` and re-patches to Done.
   *   - `'gh-issue'`: a GitHub issue is the source (no backlog file
   *     exists). Step 4 skips the frontmatter patch (sentinel still written
   *     — the PreToolUse hook needs it). Step 10 skips the file-move + the
   *     re-patch + the `task_complete` MCP call (verdict file is still
   *     written so the signing path works). Step 11 formats the PR title +
   *     body to include `(closes #N)` / `Closes #N` so the issue auto-closes
   *     on merge.
   *
   * Defaults to `'backlog'` (backward-compatible) when omitted.
   */
  sourceKind?: 'backlog' | 'gh-issue';
  /**
   * AISDLC-393 — GitHub issue number, REQUIRED when `sourceKind === 'gh-issue'`.
   * Used by Step 11 to format the PR title `... (closes #N)` and append
   * `Closes #N` to the PR body so the issue auto-closes on merge.
   *
   * Ignored for `sourceKind === 'backlog'`.
   */
  issueNumber?: number;
}

/**
 * AISDLC-176 — payload fired from `executePipeline()`'s Step 6 to the
 * orchestrator's events bus when the retry helper recovered a JSON
 * envelope after one prose-then-JSON retry.
 *
 * AISDLC-196 — adds `phase` + optional `iteration` so operators grepping
 * `events.jsonl` can attribute recovery events to the initial-dispatch
 * path (Step 5b/6) versus the iteration-loop path (Step 9, iterations
 * N>1). Without these the recovery-frequency story is muddled — a
 * persistent drift in the developer system prompt looks the same as
 * one rough iteration after a CHANGES_REQUESTED round.
 */
export interface DeveloperContractRetryInfo {
  taskId: string;
  /** Truncated raw output the dev returned on the FIRST (failing) turn. */
  initialOutputPreview: string;
  /** Truncated raw output the dev returned on the (successful) retry turn. */
  retryOutputPreview: string;
  /** Wall-clock duration of the retry spawn in ms. */
  durationMs: number;
  /**
   * AISDLC-196 — discriminator identifying which dispatch path emitted
   * the event. `'initial'` = Step 5b/6 first-call dispatch (iteration 1).
   * `'iteration'` = Step 9 iteration loop, iterations N>1 (after a
   * CHANGES_REQUESTED round).
   */
  phase: 'initial' | 'iteration';
  /**
   * AISDLC-196 — present when `phase === 'iteration'`. The iteration
   * counter the loop was on when the retry recovered (always >=2;
   * iteration 1 is the initial dispatch which uses `phase: 'initial'`).
   */
  iteration?: number;
}

/**
 * Final result returned by `executePipeline()`.
 */
export interface PipelineResult {
  taskId: string;
  branch: string;
  worktreePath: string;
  outcome: PipelineOutcome;
  prUrl: string | null;
  siblingPrUrls: string[];
  iterations: number;
  finalVerdict: AggregatedVerdict | null;
  notes?: string;
  /** AISDLC-1275 - machine-readable failure cause. */
  cause?: 'untrusted-protected-path';
}

export type PipelineOutcome =
  | 'approved'
  | 'needs-human-attention'
  | 'developer-failed'
  | 'developer-json-contract-violated'
  | 'aborted'
  /**
   * AISDLC-232 — Step 11 late-rebase hit semantic conflicts it could not
   * auto-resolve (CHANGELOG / test / prettier rules exhausted). The rebase
   * was aborted; the worktree is left clean (pre-rebase state). The
   * orchestrator tick records this outcome and continues to the next task —
   * it does NOT rollback (the dev's commits are safe on the branch) and does
   * NOT escalate via `EscalateFn`. The operator sees the conflict files in
   * `outcomes[i].failure.message` and resolves manually via
   * `/ai-sdlc rebase <pr>` or by rebasing the branch themselves.
   */
  | 'rebase-conflict';

// ── Step contracts ───────────────────────────────────────────────────

/**
 * Generic shape for a step function's structured return value.
 * Steps either resolve with a `StepResult<T>` or throw a `StepError`.
 */
export interface StepResult<T = unknown> {
  ok: boolean;
  data?: T;
  reason?: string;
}

export class StepError extends Error {
  constructor(
    message: string,
    public readonly step: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'StepError';
  }
}

// ── Step 0 — Sweep ───────────────────────────────────────────────────

/** A worktree the sweep kept for unsaved work (AISDLC-1645). */
export interface KeptWorktree {
  /** Directory name, the lower-case task id. */
  taskId: string;
  path: string;
  branch: string;
  prState: 'OPEN' | 'MERGED' | 'CLOSED' | null;
  /** The PR closed unmerged, or the task file is in `backlog/completed/`. */
  closedOrLanded: boolean;
  /** Age of the directory. */
  ageMs: number;
}

export interface SweepResult {
  swept: Array<{
    worktreePath: string;
    branch: string;
    mergedAt: string;
    /** AISDLC-493 — task ID derived from the worktree directory name (best-effort). */
    taskId?: string;
    /** AISDLC-1108 — why the worktree was removed (or would be, in a dry run). */
    disposition?: string;
    /** AISDLC-493 — dispatch anchor from the verdict file (best-effort). */
    dispatchedAt?: string;
    /** AISDLC-493 — total dispatch→merge wall-clock in ms (best-effort). */
    totalLifecycleMs?: number;
    /** AISDLC-493 — best-effort CI-wait duration in ms from gh run list (null = not available). */
    ciWaitMs?: number | null;
  }>;
  /** AISDLC-1108 — worktrees classed removable whose removal failed (never counted in `swept`). */
  failed?: Array<{ worktreePath: string; branch: string; reason: string }>;
  /** AISDLC-1519 — worktrees kept because they hold unsaved work, by task id (directory name). */
  keptUnsaved?: string[];
  /** The same worktrees with the facts triage needs (AISDLC-1645). */
  kept?: KeptWorktree[];
}

// ── Step 1 — Validate task ───────────────────────────────────────────

/**
 * Subset of backlog task frontmatter the pipeline consumes.
 * Unknown keys are ignored at parse time.
 */
export interface TaskSpec {
  id: string;
  title: string;
  status: string;
  acceptanceCriteria: string[];
  acceptanceCriteriaChecked: boolean[];
  permittedExternalPaths?: string[];
  description: string;
  references?: string[];
  /** Paths the task will create (AISDLC-1148): skipped for existence, otherwise a reference. */
  creates?: string[];
  /** Raw markdown body of the task (for the developer prompt). */
  rawBody: string;
  /** Path to the on-disk task file. */
  filePath: string;
}

export interface ValidateResult {
  ok: boolean;
  reason?: string;
  task?: TaskSpec;
}

// ── Step 2 — Compute branch name ─────────────────────────────────────

export interface ComputeBranchResult {
  branch: string;
  worktreePath: string;
  slug: string;
  taskIdLower: string;
}

// ── Step 3 — Setup worktree ──────────────────────────────────────────

export interface SetupWorktreeResult {
  branch: string;
  worktreePath: string;
  baseSha: string;
  /**
   * AISDLC-738 — resume only: the SHA of `origin/<branch>` recorded right after
   * Step 3's fetch. Step 11 leases its push against exactly this value.
   */
  remoteSha?: string;
}

// ── Step 4 — Begin task ──────────────────────────────────────────────

export interface BeginTaskResult {
  taskId: string;
  worktreePath: string;
  sentinelPath: string;
  /**
   * AISDLC-393 (round 2, AC-2 fix) — absolute path to the synthetic task
   * file Step 4 materialised for the gh-issue path so the PreToolUse hook
   * can resolve `permittedExternalPaths`. Present ONLY when ALL of:
   *   - `sourceKind === 'gh-issue'`
   *   - `opts.taskSpec` was provided
   *   - `opts.taskSpec.permittedExternalPaths` is a non-empty array
   *
   * Step 13 cleanup removes this file (re-deriving the path via
   * `syntheticTaskFilePath`) before push, so it never lands in a commit.
   */
  syntheticTaskFile?: string;
}

// ── Step 5 — Build developer prompt ──────────────────────────────────

export interface DeveloperPromptResult {
  prompt: string;
  /** The task spec that was rendered (echo for caller convenience). */
  task: TaskSpec;
  /** Model resolved for the developer role; undefined when none is pinned. */
  model?: string;
  /** Which routing arm chose the model. */
  modelArm?: 'table' | 'explore' | 'override' | 'default';
}

// ── Step 6 — Parse developer return ──────────────────────────────────

/**
 * The structured return value the developer subagent emits.
 * Mirrors the JSON contract documented in `ai-sdlc-plugin/agents/developer.md`.
 */
export interface DeveloperReturn {
  summary: string;
  filesChanged: string[];
  filesChangedExternal?: Array<{ repo: string; files: string[] }>;
  commitSha: string | null;
  verifications: {
    build: VerificationStatus;
    test: VerificationStatus;
    lint: VerificationStatus;
    format: VerificationStatus;
  };
  acceptanceCriteriaMet: number[];
  /** Scope of the last machine verify run: `full` or `affected packages: ...` (AISDLC-1188). */
  verificationScope?: string;
  /**
   * Machine-written summary per verification key (AISDLC-1086): the outcome of the commands
   * `next-step` ran itself, plus the test count when recognized. Never taken from the developer.
   */
  verificationSummaries?: Partial<Record<'build' | 'test' | 'lint' | 'format', string>>;
  /** Free-text notes; an object return is kept as-is and rendered as JSON. */
  notes?: string | Record<string, unknown>;
  /**
   * Follow-up items (AISDLC-997). Each is a task id, an issue reference, or
   * `declined: <reason>`. Rendered under `## Follow-up`; absent or empty means `(none)`.
   */
  followups?: string[];
}

export type VerificationStatus = 'passed' | 'failed' | 'skipped';

/** One acceptance criterion's advisory coverage verdict (`dev.ac-coverage`). */
export interface AcCoverageEntry {
  /** Index into the task's acceptance criteria. */
  index: number;
  probability: number;
  likelyUncovered: boolean;
}

/** Advisory `dev.ac-coverage` result. */
export interface AcCoverageResult {
  criteria: AcCoverageEntry[];
  /** Number of criteria flagged likely-uncovered. */
  uncovered: number;
  /** Set when the runtime abstained for a reportable reason (`state-too-large`). */
  abstainReason?: string;
}

/** One advisory annotation from `review.finding-grounding`. */
export interface FindingGroundingAnnotation {
  agentId: string;
  findingIndex: number;
  file: string;
  line: number;
  relation: 'supports' | 'contradicts' | 'unrelated' | 'cannot-tell' | 'location-not-found';
}

export interface ParseDeveloperReturnResult {
  ok: boolean;
  reason?: string;
  developer?: DeveloperReturn;
  /**
   * AISDLC-176 — distinguishes "the dev returned valid JSON but the work
   * failed" (e.g. `commitSha: null`) from "the dev returned non-JSON prose
   * and we cannot even structurally evaluate the work". The retry helper
   * `parseDeveloperReturnWithRetry()` keys off this flag to decide whether
   * to issue the one-shot re-emission follow-up. Set when the input could
   * not be parsed as JSON OR was not an object.
   */
  contractViolation?: boolean;
  /** Advisory `dev.ac-coverage` result; present only when the judgment layer ran. */
  acCoverage?: AcCoverageResult;
}

// ── Step 7 — Build review prompts ────────────────────────────────────

// AISDLC-617 — 'correctness-reviewer' is the opt-in merged code+test
// reviewer (reviewerSet: code-test-merged). Default reviewer set is
// unchanged (three: code-reviewer, test-reviewer, security-reviewer).
export type ReviewerType =
  'code-reviewer' | 'test-reviewer' | 'security-reviewer' | 'correctness-reviewer';

export interface ReviewPrompt {
  reviewer: ReviewerType;
  prompt: string;
  /** Model resolved for this reviewer role; undefined when none is pinned. */
  model?: string;
  /** Which routing arm chose the model. */
  modelArm?: 'table' | 'explore' | 'override' | 'default';
  /** Fully qualified base ref the review diff was taken against (AISDLC-638.1). */
  baseRef?: string;
}

export interface BuildReviewPromptsResult {
  prompts: ReviewPrompt[];
  /** Fully qualified base ref (`refs/remotes/origin/<branch>`) the review diff used. */
  baseRef?: string;
  /** Where the target branch was resolved from (the trusted workDir config, never the PR worktree). */
  baseRefSource?: string;
  diff: string;
  changedFiles: string[];
  harnessNote: string;
  /** AISDLC-1855: set when screenshots of the desktop app are missing; also in `harnessNote`. */
  screenshotNote?: string;
  /**
   * True when the diff or file list could not be read completely. Callers must not
   * spawn reviewers on such a result: they would review an empty or partial diff.
   */
  diffUnavailable?: boolean;
  /** AISDLC-739: diff-binding nonce embedded in every prompt; pass to `emit-leaf --nonce`. */
  nonce?: string;
  /** Head SHA the nonce is bound to (empty when unreadable). */
  headSha?: string;
  /**
   * AISDLC-722: which reviewer set the diff classifier picked and why. Absent when the
   * caller passed an explicit `reviewers` override.
   */
  reviewerSet?: { set: 'two' | 'three'; reason: string; triggeringPaths: string[] };
  /**
   * The set mode that was selected (RFC-0052). `staged` means the caller drives the staged
   * pipeline; `prompts` still hold the three-reviewer fan-out for the fail-closed fallback.
   */
  reviewerSetMode?: 'three' | 'code-test-merged' | 'staged';
  /**
   * AISDLC-1468: `securityReview: always` as read from the base branch when the set was chosen.
   * The spawn floor passes it to `computeRequiredReviewers`. Absent with a `reviewers` override.
   */
  securityAlways?: boolean;
  /** AISDLC-725: the shared round plan the prompts were built from (full or delta). */
  roundPlan?: import('./incremental-review/review-rounds.js').ReviewRoundPlan;
}

// ── Step 8 — Aggregate verdicts ──────────────────────────────────────

export type Severity = 'critical' | 'major' | 'minor' | 'suggestion';

export interface ReviewerFinding {
  severity: Severity;
  file?: string;
  line?: number;
  message: string;
}

export interface ReviewerVerdict {
  agentId: ReviewerType | string;
  harness: 'claude-code' | 'codex' | string;
  /** Set when a fallback reviewer ran in place of the planned harness (AISDLC-911). */
  plannedHarness?: string;
  approved: boolean;
  findings: ReviewerFinding[];
  summary?: string;
  /** False for a shadow verdict recorded beside the gating set; Step 8 ignores it (RFC-0052). */
  gating?: boolean;
}

export interface AggregatedVerdict {
  approved: boolean;
  /** Stable counts by severity (sum across all reviewers). */
  counts: Record<Severity, number>;
  /** Verdict gate decision. APPROVED iff all reviewers approved AND no critical/major findings. */
  decision: 'APPROVED' | 'CHANGES_REQUESTED';
  verdicts: ReviewerVerdict[];
  harnessNote: string;
  summary: string;
  /**
   * Advisory `review.finding-grounding` annotations; present only when the
   * judgment layer ran. Never affects `approved`, `counts` or `decision`.
   */
  groundingAnnotations?: FindingGroundingAnnotation[];
  /**
   * The staged set's verdict (RFC-0052). Advisory per DEC-0149: reported next to the
   * classic verdicts but never part of `verdicts`, `approved`, `counts` or `decision`.
   */
  stagedAdvisory?: ReviewerVerdict;
  /** RFC-0061 Phase 1: verdict record draft built by Step 8 on APPROVED; Step 11 completes and pushes it. */
  verdictRecordDraft?: import('./attestation/verdict-record.js').VerdictRecordDraft;
}

// ── Step 9 — Iteration loop ──────────────────────────────────────────

export interface IterateReviewLoopOptions {
  taskId: string;
  /** Source of the work; only an explicit `backlog` is eligible for model exploration. */
  sourceKind?: 'backlog' | 'gh-issue';
  /**
   * Source kind the review path sees. Present-but-undefined means untrusted (never
   * relaxes review); absent falls back to `sourceKind`.
   */
  reviewSourceKind?: 'backlog' | 'gh-issue' | undefined;
  /**
   * Path to the per-task git worktree. Steps 5/7 inside the loop need to read
   * the diff against the worktree HEAD, so this is the worktree path, NOT the
   * project root. (The composite `executePipeline()` passes `branch.worktreePath`.)
   */
  worktreePath: string;
  /**
   * Trusted project directory (NOT the PR worktree). Step 7 resolves the review diff base
   * from this directory's config on every iteration, so a PR cannot narrow what reviewers see.
   */
  workDir: string;
  task: TaskSpec;
  branch: string;
  /** First-round developer return — produced by Step 5/6 by the caller. */
  initialDeveloperReturn: DeveloperReturn;
  /** First-round aggregated verdict — produced by Step 7/8 by the caller. */
  initialVerdict: AggregatedVerdict;
  /**
   * Cap on TOTAL iterations (including the initial Step 5b/7b run that the caller
   * already performed before invoking the loop). With the default of 2 the loop
   * body runs at most ONCE — i.e. one retry after a CHANGES_REQUESTED verdict.
   */
  maxIterations?: number;
  spawner?: SubagentSpawner;
  /** Command runner for the review diff (test injection). */
  runner?: import('./runtime/exec.js').Runner;
  onIteration?: (iteration: number, verdict: AggregatedVerdict) => Promise<void> | void;
  /**
   * AISDLC-184 — fired when the iteration-path Step 6 retry helper recovered
   * a developer dispatch by re-prompting for the JSON envelope. Mirrors the
   * `PipelineOptions.onDeveloperContractRetry` hook (which only covers the
   * initial Step 5b/6 dispatch). Without this wire-up, retries that happen
   * on iteration N>1 fire `parseDeveloperReturnWithRetry` but never emit a
   * `DeveloperContractRetry` event — operators grepping recovery frequency
   * would undercount drift on the iteration path.
   */
  onDeveloperContractRetry?: (info: DeveloperContractRetryInfo) => void;
}

export interface IterateReviewLoopResult {
  finalDeveloperReturn: DeveloperReturn;
  finalVerdict: AggregatedVerdict;
  iterations: number;
  /** Set when iteration cap was hit and the final verdict still has critical/major. */
  needsHumanAttention: boolean;
}

// ── Step 10 — Finalize ───────────────────────────────────────────────

export interface FinalizeTaskOptions {
  taskId: string;
  workDir: string;
  worktreePath: string;
  task: TaskSpec;
  developerReturn: DeveloperReturn;
  verdict: AggregatedVerdict;
  iterations: number;
  /** AISDLC-1365 - the pipeline (Step 11b), not the developer, opens the PR: the summary gets a stale-claim marker. */
  prOpenedByPipeline?: boolean;
}

export interface FinalizeTaskResult {
  finalSummary: string;
  acceptanceCriteriaCheck: number[];
  /**
   * 1-based criteria with no reported acceptance evidence. Non-empty means the
   * task was NOT marked Done; the PR must be flagged `[needs-human-attention]`.
   */
  outstandingAcceptanceCriteria: number[];
  /** Path to the chore commit's attestation envelope (if produced). */
  attestationPath: string | null;
  /** SHA of the chore commit, if one was created. */
  choreCommitSha: string | null;
  /** Task files whose `references` were repointed to the moved task (AISDLC-1727). */
  referenceFilesUpdated?: string[];
  /** Set when finalization was skipped because the PR is `[needs-human-attention]`. */
  skipped: boolean;
}

// ── Step 11 — Push and PR ────────────────────────────────────────────

/** The rules a resume lease push must satisfy; see Step 11. */
export interface ResumeLeasePolicy {
  /** The trusted policy's `allowForcePush`; the push is refused unless `leaseOnOwnBranch`. */
  forcePushMode: 'never' | 'leaseOnOwnBranch' | 'lease';
  /** The trusted policy's extra protected branch names. */
  protectedBranches: readonly string[];
  /** Null when the worktree is a genuine one of this repository, else the reason it is not. */
  ownWorktree: (worktreePath: string) => string | null;
}

export interface PushAndPrOptions {
  /** Pinned pipeline build sha of the hotfix lane (AISDLC-1024); defaults to `AI_SDLC_PIPELINE_REF`. */
  pipelineRef?: string;
  taskId: string;
  workDir: string;
  worktreePath: string;
  branch: string;
  task: TaskSpec;
  developerReturn: DeveloperReturn;
  verdict: AggregatedVerdict;
  needsHumanAttention?: boolean;
  /** 1-based acceptance criteria with no reported evidence; reported in the PR warning. */
  outstandingAcceptanceCriteria?: number[];
  /** AISDLC-1365 - this call opens the PR (no PR existed): head the summary with the stale-claim marker. */
  prOpenedByPipeline?: boolean;
  /** Optional logger; defaults to console. AISDLC-245.5 — used to surface deprecation warnings. */
  logger?: PipelineLogger;
  /**
   * AISDLC-393 — when `'gh-issue'`, format the PR title to include
   * `(closes #N)` and prepend `Closes #${issueNumber}` to the PR body so
   * GitHub auto-closes the issue on merge. The footer's `References <taskId>`
   * line is replaced with the `Closes #N` reference (the synthetic
   * `gh-issue-N` task ID is not meaningful outside the pipeline).
   */
  sourceKind?: 'backlog' | 'gh-issue';
  /**
   * AISDLC-1275 - the run is untrusted: before the push, refuse any change to a protected path
   * (committed or not) between the base and the branch.
   */
  untrusted?: boolean;
  /** AISDLC-1275 - HEAD recorded at Step 3, before the developer ran; the untrusted check diffs against it. */
  untrustedBaseSha?: string;
  /**
   * AISDLC-393 — GitHub issue number. REQUIRED when `sourceKind === 'gh-issue'`.
   * Used to format `(closes #N)` in the title and `Closes #N` in the body.
   */
  issueNumber?: number;
  /**
   * AISDLC-738 — the task is being resumed: push with `--force-with-lease` to
   * `refs/heads/<branch>` (the late rebase changes the SHA) and, when an open
   * PR exists for the branch, return its URL instead of creating a new PR.
   */
  resume?: boolean;
  /**
   * AISDLC-1054 — the PR this task fixes. Set together with `resume`: the push is a lease
   * push to the PR's head branch, and the PR body gets a "fixed by <task id>" line; no PR is created.
   */
  fixesPr?: number;
  /**
   * AISDLC-738 — resume only: the `origin/<branch>` SHA Step 3 recorded. The
   * push leases against it (`--force-with-lease=refs/heads/<branch>:<sha>`), so
   * a `git fetch` made mid-run cannot widen the lease. A resume push without it
   * is refused.
   */
  resumeRemoteSha?: string;
  /**
   * AISDLC-738 — replaces the trusted-policy lookup and the worktree check that
   * gate the resume lease push (tests).
   */
  resumeLeasePolicy?: ResumeLeasePolicy;
  /**
   * AISDLC-1397 — `owner/repo` of origin. Issue URLs of this repository named by the task
   * become `Refs #N` lines of the PR body; Step 11 reads it from the origin remote when unset.
   */
  repoSlug?: string;
  /** Advisory `dev.ac-coverage` result for the "Judgment notes (advisory)" PR-body section. */
  acCoverage?: AcCoverageResult;
  /** Advisory grounding annotations for the same section (falls back to `verdict.groundingAnnotations`). */
  groundingAnnotations?: FindingGroundingAnnotation[];
}

export interface PushAndPrResult {
  pushed: boolean;
  prUrl: string | null;
  /** When push fails non-fast-forward we abort cleanly with a reason. */
  reason?: string;
  /** AISDLC-1275 - set with `protectedPaths` when an untrusted run changed a protected path. */
  cause?: 'untrusted-protected-path';
  protectedPaths?: string[];
  /**
   * AISDLC-232 — set when the late-rebase before push hit semantic conflicts
   * that could not be auto-resolved. The push was NOT attempted. The worktree
   * is left in its pre-rebase state (clean, rebased to the last clean commit).
   * Orchestrator tick maps this to `outcome: 'rebase-conflict'` and continues.
   */
  /** AISDLC-1382: the PR had already merged at the late rebase; nothing was pushed. */
  alreadyMerged?: { mergeSha: string };
  rebaseConflict?: {
    /** Files that had unresolvable conflicts. */
    files: string[];
    /** Human-readable reason (includes file list + cap-exceeded note). */
    reason: string;
  };
}

// ── Step 12 — Sibling PRs ────────────────────────────────────────────

export interface SiblingPrOptions {
  taskId: string;
  workDir: string;
  task: TaskSpec;
  developerReturn: DeveloperReturn;
  mainPrUrl: string;
}

export interface SiblingPrResult {
  prs: Array<{ repo: string; branch: string; prUrl: string | null; reason?: string }>;
}

// ── Step 13 — Cleanup ────────────────────────────────────────────────

export interface CleanupOptions {
  taskId: string;
  worktreePath: string;
  /**
   * AISDLC-393 (round 2, AC-2 fix) — absolute path to the synthetic gh-issue
   * task file Step 4 materialised. When provided, Step 13 removes it
   * (idempotent). When undefined but `taskSpec.permittedExternalPaths` is
   * non-empty, Step 13 re-derives the path via `syntheticTaskFilePath()`.
   * Pass undefined for the backlog path (no synthetic file is ever created).
   */
  syntheticTaskFile?: string;
  /**
   * AISDLC-393 (round 2, AC-2 fix) — inline `TaskSpec`, used as a fallback
   * source-of-truth for the synthetic file's location when
   * `syntheticTaskFile` was not threaded through. Optional.
   */
  taskSpec?: TaskSpec;
}

export interface CleanupResult {
  sentinelRemoved: boolean;
  /**
   * AISDLC-393 (round 2, AC-2 fix) — true iff a synthetic gh-issue task
   * file existed AND was successfully removed. False on the backlog path
   * (no synthetic file), false when no file was found, false when
   * removal threw.
   */
  syntheticTaskFileRemoved: boolean;
}

// ── SubagentSpawner abstraction (RFC-0012 §8) ────────────────────────

export type SubagentType =
  | 'developer'
  | 'code-reviewer'
  | 'test-reviewer'
  | 'security-reviewer'
  | 'refinement-reviewer'
  // AISDLC-617 — opt-in merged code+test reviewer (reviewerSet: code-test-merged).
  | 'correctness-reviewer';

export interface SpawnOpts {
  type: SubagentType;
  prompt: string;
  cwd: string;
  /** Per-spawn timeout in ms. Defaults to 30 minutes if the spawner respects it. */
  timeout?: number;
  /**
   * Model already resolved by the routing table for this role (Steps 5 and 7
   * return it). When absent the spawner resolves the role itself.
   */
  model?: string;
  /**
   * AISDLC-720 — extra environment for the spawned agent process (subprocess
   * spawners only). Used to hand the untrusted-run signal to agents working
   * on outside input.
   */
  env?: Record<string, string>;
}

/**
 * AISDLC-239 — structured subprocess diagnostics captured by ShellClaudePSpawner.
 *
 * Populated on every `ShellClaudePSpawner` invocation (success or failure).
 * Other spawner implementations (ClaudeCodeSDKSpawner, MockSpawner) leave
 * this field undefined — callers must treat it as optional.
 *
 * Fields:
 *  - `exitCode`    — process exit code (null when killed by signal before exit).
 *  - `signal`      — signal that killed the subprocess (null when normal exit).
 *  - `stderrTail`  — last 2 KB of stderr output (empty string when stderr was clean).
 *  - `wallClockMs` — wall-clock duration from spawn() to close event (mirrors `durationMs`
 *                    for shell-based spawners; separate field so other spawner types can
 *                    leave it undefined without changing `durationMs` semantics).
 *  - `argv`        — full argv array passed to the subprocess (binary NOT included; these
 *                    are the arguments after the binary name, matching `child_process.spawn`
 *                    argv shape).
 *  - `failureType` — machine-readable tag classifying why the spawn failed:
 *                    - `'claude-cli-api-error'`: exit != 0 AND stderr matches Anthropic API error patterns.
 *                    - `'claude-cli-empty-output-fast'`: exit 0, stdout empty, wall-clock < 5 s
 *                      (auth/config issue — subagent never ran).
 *                    - `'claude-cli-killed'`: process was killed by a signal (SIGTERM/SIGKILL).
 *                    - `'claude-cli-nonzero-exit'`: non-zero exit without a recognised API error pattern.
 *                    - `'claude-cli-spawn-error'`: the spawn() call itself threw (e.g. ENOENT).
 *                    - `'claude-cli-watch-error'`: the child emitted an 'error' event.
 *                    - Absent (`undefined`) on success paths.
 *  - `watchdogFired` — true when the spawner's own timeout watchdog sent the kill signal;
 *                      false when the process was killed externally (only set when `failureType`
 *                      is `'claude-cli-killed'`).
 */
export interface SubprocessDiagnostics {
  exitCode: number | null;
  signal: string | null;
  stderrTail: string;
  wallClockMs: number;
  argv: readonly string[];
  failureType?:
    | 'claude-cli-api-error'
    | 'claude-cli-empty-output-fast'
    | 'claude-cli-killed'
    | 'claude-cli-nonzero-exit'
    | 'claude-cli-spawn-error'
    | 'claude-cli-watch-error';
  /** Only set when `failureType === 'claude-cli-killed'`. */
  watchdogFired?: boolean;
}

/** Anthropic API error patterns used to classify non-zero exit failures. */
export const ANTHROPIC_API_ERROR_PATTERNS: readonly RegExp[] = [
  /api_error_status/i,
  /invalid_request_error/i,
  /rate_limit/i,
  /authentication_error/i,
  /overloaded_error/i,
];

/** Tail the last `maxBytes` bytes of `text` (preserves whole UTF-8 chars). */
export function tailBytes(text: string, maxBytes: number): string {
  if (text.length <= maxBytes) return text;
  return text.slice(-maxBytes);
}

export interface SubagentResult {
  type: SubagentType;
  /** Raw stdout/output from the subagent (may be empty on error). */
  output: string;
  /** Parsed structured payload if the subagent returned JSON. */
  parsed?: unknown;
  /**
   * Outcome of the spawn call:
   *   - `'success'` — the subagent ran and returned output.
   *   - `'timeout'` — the subagent exceeded its timeout.
   *   - `'error'` — the subagent failed (subprocess error, non-zero exit, etc.).
   *
   * Pre-RFC-0041 Phase 3.3 (AISDLC-377.6) this union also accepted
   * `'manifest-emitted'`, emitted only by `ClaudeCliInlineSpawner` (AISDLC-198).
   * That spawner was removed; the status string is no longer in the union and
   * no in-tree spawner returns it.
   */
  status: 'success' | 'timeout' | 'error';
  error?: string;
  durationMs: number;
  /**
   * AISDLC-239 — structured subprocess diagnostics. Only populated by
   * `ShellClaudePSpawner`; other spawner implementations leave this undefined.
   * Contains exitCode, signal, stderrTail (last 2 KB), wallClockMs, argv,
   * and a `failureType` tag when the invocation failed.
   */
  subprocessDiagnostics?: SubprocessDiagnostics;
}

/**
 * Tier 2 abstraction over "how do I dispatch a subagent" — the only piece of
 * the pipeline that varies between subscription billing (`claude -p`), API-key
 * billing (Claude Code SDK), and tests (MockSpawner).
 *
 * The concrete implementations land in Phase 2 (AISDLC-100.2). Phase 1 ships
 * the interface and a `MockSpawner` for unit/integration tests.
 */
export interface SubagentSpawner {
  spawn(opts: SpawnOpts): Promise<SubagentResult>;
  spawnParallel(opts: SpawnOpts[]): Promise<SubagentResult[]>;
}

// ── Logger ────────────────────────────────────────────────────────────

export interface PipelineLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  /** Emit a `[ai-sdlc-progress] <stage>: <status>` line for orchestrator surfacing. */
  progress(stage: string, status: string): void;
}

const logFile = createFileLog('pipeline-cli');

/** Console output, with a copy of each line in the shared log file (RFC-0071). */
export const DEFAULT_LOGGER: PipelineLogger = {
  info: (m) => {
    console.log(m);
    logFile.info(m);
  },
  warn: (m) => {
    console.warn(m);
    logFile.warn(m);
  },
  error: (m) => {
    console.error(m);
    logFile.error(m);
  },
  progress: (stage, status) => {
    console.log(`[ai-sdlc-progress] ${stage}: ${status}`);
    logFile.info(status, { attrs: { stage } });
  },
};
