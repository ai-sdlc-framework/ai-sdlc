/**
 * Dispatch Board protocol types (RFC-0041 §4.4).
 *
 * The Dispatch Board is a filesystem-backed queue/inflight/done/failed
 * channel that decouples the Conductor and Workers across process
 * boundaries. The Conductor writes manifests; Workers claim them atomically,
 * execute, and emit verdicts. The Conductor's pickup loop reads verdicts
 * and triggers reviewer fan-out + push + auto-merge arming.
 *
 * Phase 1 (AISDLC-377.1) ships the protocol surface + the in-session-agent
 * Worker kind. Phase 2 (AISDLC-377.3) adds the claude-p-shell supervisor.
 *
 * Schemas:
 *   - spec/schemas/dispatch-manifest.v1.schema.json
 *   - spec/schemas/dispatch-verdict.v1.schema.json
 *   - spec/schemas/dispatch-config.v1.schema.json
 */

/** Subdirectory layout under `.ai-sdlc/dispatch/`. */
export const BOARD_SUBDIRS = ['queue', 'inflight', 'done', 'failed', 'blocked'] as const;
export type BoardSubdir = (typeof BOARD_SUBDIRS)[number];

/** Worker backend kinds (RFC-0041 §4.3). */
export type WorkerKind = 'in-session-agent' | 'claude-p-shell';

/** What a manifest declares re: which Worker kinds may claim it. */
export type ManifestWorkerKind = WorkerKind | 'any';

/** Verdict outcome enum (matches schema). */
export type VerdictOutcome =
  'success' | 'iterate-needed' | 'iteration-exhausted' | 'failed' | 'quota-exhausted' | 'blocked';

/** Per-verification status returned by Worker (matches schema). */
export type VerificationStatus = 'passed' | 'failed' | 'skipped';

/**
 * In-memory representation of a dispatch manifest. Matches the JSON shape
 * declared by `dispatch-manifest.v1.schema.json`.
 */
export interface DispatchManifest {
  schemaVersion: 'v1';
  taskId: string;
  branch: string;
  worktree: string;
  baseSha: string;
  workerKind: ManifestWorkerKind;
  dispatchedAt: string;
  dispatchedBy: string;
  spec: {
    taskFile: string;
    model?: string;
    budgetMs?: number;
    verifyCommands: string[];
    permittedExternalPaths?: string[];
  };
  iterationsAttempted?: number;
  iterationBudget?: number;
  lastSessionId?: string;
  /**
   * RFC-0041 OQ-7 — quota-backoff gate. When set, Workers MUST refuse to
   * claim this manifest until the wall clock passes this ISO-8601 timestamp.
   */
  noClaimBefore?: string;
  /**
   * The explicit order: task ids that must land before this manifest is claimable, besides the
   * current `dependencies:` of its task file (`dispatch/prerequisites.ts`).
   */
  after?: string[];
  /** At most one inflight manifest per group. */
  sequenceGroup?: string;
  /** Lower is claimed first within a wave; absent sorts last. */
  priority?: number;
  /**
   * Set by `reprioritize` (AISDLC-1992): {@link priority} was chosen on purpose and wins over the
   * task file in the claim order. A number copied at enqueue is not marked.
   */
  priorityPinned?: boolean;
  /** Lower is claimed first (default 0). Never set on a resume manifest (AISDLC-800). */
  wave?: number;
  /** PR number this task fixes; exempts the claim from the undelivered-PR pause (AISDLC-816). */
  fixesPr?: number;
  /** Head branch of `fixesPr`; Step 2 uses it instead of asking GitHub (AISDLC-1054). */
  prHeadRef?: string;
  /** Decision id this manifest is waiting on; such a manifest is never claimed. */
  blockedBy?: string;
  /** Planner park written by `cli-dispatch block` (AISDLC-1043); `unblock` removes it. */
  block?: { blockedAt: string; blockedBy: string; reason: string };
  /** Times the reaper has returned this manifest to `queue/`. */
  retryCount?: number;
  /** When a failed task was last returned to `queue/` (AISDLC-1852). */
  requeuedAt?: string;
  /**
   * The claiming session's roster name, recorded when the manifest is claimed.
   * In a hierarchy it equals the roster `name` exactly, collision suffix included.
   */
  workerId?: string;
  /** `traceId` of the claim that last wrote an `iterate-needed` verdict (AISDLC-1901). */
  iterateRunId?: string;
  /** W3C trace id of this run, minted by the claim (AISDLC-1694). */
  traceId?: string;
  /** Trace id of the claim before this one, on a resumed or re-entered run. */
  previousTraceId?: string;
  /**
   * Set when a finished task is sent back for another round (AISDLC-738). The
   * executor reads it before running the task and the pipeline re-enters the
   * task's existing worktree and branch instead of creating new ones.
   */
  resume?: ResumeFeedback;
  /** Audit note from `reprioritize` on a manifest with no resume block; never read at execution (AISDLC-1015). */
  reorderNote?: string;
  /** Planner note for a fresh round of a task that never ran (AISDLC-1626); Step 5 puts it in the developer prompt. */
  note?: string;
  /** A planner ruling that holds the task; survives dispatch clears (AISDLC-903). */
  ruling?: TaskRuling;
  /** Forced releases of this task, with the reason given (AISDLC-800). */
  releaseHistory?: ReleaseHistoryEntry[];
}

/** A planner ruling recorded on a task's manifest. */
export interface TaskRuling {
  text: string;
  /** Task id whose merged PR lifts the hold. */
  until?: string;
  by?: string;
  at: string;
}

/** One forced release recorded on the manifest. */
export interface ReleaseHistoryEntry {
  at: string;
  by?: string;
  reason: string;
  forced?: boolean;
  /** What the guard found in the worktree when the release was forced. */
  unsafe?: string;
}

/** Feedback attached to a manifest that resumes a finished task. */
export interface ResumeFeedback {
  /** What the executor must do in this round. */
  note: string;
  /** Pull request to update, when one exists. */
  prNumber?: number;
  /** Head branch of `prNumber`, recorded at resume so Step 3 needs no network call. */
  prHeadRef?: string;
  /** Head commit of `prNumber` when `reenter` ordered the round. */
  headSha?: string;
  /** The failing check line the round must fix (`reenter`). */
  failingLine?: string;
  /** Names of the checks that failed. */
  failingChecks?: string[];
  /** Reviewer findings to address. */
  findings?: string[];
  /** ISO-8601 time the task was resumed. */
  resumedAt: string;
  /** Who resumed it (audit only). */
  resumedBy: string;
  /** Outcome the previous round ended with. */
  priorOutcome?: string;
  /** Verdict outcome (success, iterate-needed, failure...) the task was resumed from. */
  fromVerdictOutcome?: string;
  /** True when the manifest was rebuilt and its branch name inferred, not recorded. */
  branchGuessed?: boolean;
  /**
   * `push-only` (AISDLC-821): the worktree already holds an approved verdict, so the
   * executor rebases, builds, signs from the existing verdict and pushes, with no
   * developer or reviewer round. Absent means a normal resume.
   */
  resumeMode?: 'push-only';
  /**
   * AISDLC-1053: order a developer round even when the patch id is unchanged. `next-step`
   * bypasses the unchanged shortcut, gives the developer this note, and clears the flag once
   * the developer round has run. Absent means the normal resume decision.
   */
  developerRound?: true;
  /** AISDLC-1751: Step 3 rebases the branch onto `origin/main` before the developer runs. */
  rebaseOntoMain?: true;
  /**
   * AISDLC-1454: the planner's resolution of a semantic conflict, handed to a queued
   * re-entry. The executor applies it in the task worktree and pushes from there; the
   * planner never pushes the task branch.
   */
  plannerNote?: string;
  /**
   * AISDLC-1788: a planner note reached a pull request that conflicts, so the ordered developer
   * round rebases and resolves the conflict. The push stays with Step 11. Cleared with
   * `developerRound` once the round has run.
   */
  resolveConflict?: true;
}

/**
 * In-memory representation of a dispatch verdict. Matches the JSON shape
 * declared by `dispatch-verdict.v1.schema.json`.
 */
export interface DispatchVerdict {
  schemaVersion: 'v1';
  taskId: string;
  /** The run this verdict ended: the claim's `traceId` (AISDLC-1901). */
  runId?: string;
  outcome: VerdictOutcome;
  commitSha?: string | null;
  pushedBranch?: string | null;
  prUrl?: string | null;
  verifications?: Partial<{
    build: VerificationStatus;
    test: VerificationStatus;
    lint: VerificationStatus;
    format: VerificationStatus;
  }> & {
    [extra: string]: VerificationStatus | undefined;
  };
  acceptanceCriteriaMet?: number[];
  notes?: string;
  /** Pull request the pipeline opened for the task. */
  prNumber?: number;
  /** AISDLC-1717: the manifest's `fixesPr`, kept so a queued task on the same PR may follow. */
  fixesPr?: number;
  /** Sub-ids of this task filed as follow-ups while it was worked. */
  followUpIds?: string[];
  /** Decision Catalog ids raised while the task was worked. */
  decisionIds?: string[];
  /**
   * AISDLC-479 — ISO-8601 dispatch anchor copied from the manifest's
   * `dispatchedAt` when the Worker emits a timed verdict (via
   * `writeTimedVerdict` / `populateVerdictTiming`). Optional for backward-
   * compat with pre-AISDLC-479 verdicts that omitted it.
   */
  dispatchedAt?: string;
  completedAt: string;
  workerId: string;
  workerKind?: WorkerKind;
  retryAfter?: number;
  cause?: string;
  /** `stale-worker` reaps: the step the executor last reported (AISDLC-826). */
  lastStep?: string;
  /** `stale-worker` reaps: age of the last heartbeat in milliseconds (AISDLC-826). */
  heartbeatAgeMs?: number;
  durationMs?: number;
  /**
   * RFC-0041 Phase 1.5 (AISDLC-377.2) — total iteration cycles the Worker
   * burned to produce this verdict. First-attempt verdicts set this to 1;
   * resume-attempt verdicts set this to the prior value + 1. The Conductor
   * compares this against `manifest.iterationBudget` when an `iterate-needed`
   * verdict lands — at the cap, the Conductor writes an
   * `iteration-exhausted` diagnostic and stops triggering resumes.
   */
  iterationsAttempted?: number;
  /**
   * RFC-0041 Phase 1.5 (AISDLC-377.2) — `claude -p --session-id` captured by
   * a `claude-p-shell` Worker. The Conductor promotes this onto the next
   * iteration's manifest as `manifest.lastSessionId` so the supervisor can
   * `--resume` against the same conversation transcript. `in-session-agent`
   * Workers leave this undefined (they resume via Agent `continue: true`).
   */
  sessionId?: string;
  /**
   * AISDLC-493 — ISO-8601 timestamp when the reviewer fan-out was initiated
   * (start of reconcile Step 1 / pipeline Step 7). Populated by the Conductor's
   * reconcile pass — absent from Worker-written verdicts.
   */
  reviewerStartedAt?: string;
  /**
   * AISDLC-493 — ISO-8601 timestamp when all reviewer leaves were emitted
   * (end of reconcile Step 1 / pipeline Step 8). Populated by the Conductor's
   * reconcile pass — absent from Worker-written verdicts.
   */
  reviewerCompletedAt?: string;
  /**
   * AISDLC-493 — ISO-8601 timestamp when the attestation was signed
   * (reconcile Step 2 / pipeline Step 10). Populated by the Conductor's
   * reconcile pass — absent from Worker-written verdicts.
   */
  signedAt?: string;
  /**
   * AISDLC-493 — ISO-8601 timestamp when the PR was flipped ready-for-review
   * (reconcile Step 4 / pipeline Step 11). Populated by the Conductor's
   * reconcile pass — absent from Worker-written verdicts.
   */
  prOpenedAt?: string;
  /** AISDLC-894 - ISO-8601 time the dispatch tick landed (merged or armed) the task's PR. */
  landed?: string;
  /** AISDLC-1130 - true when `cli-dispatch rebuild` derived this verdict from GitHub, not an executor. */
  rebuilt?: boolean;
}

/**
 * RFC-0041 Phase 1.5 (AISDLC-377.2) — resume signal written by the Conductor
 * under `inflight/<task-id>.resume.json` to trigger a Worker-driven iteration.
 * The inflight manifest stays put while the iteration runs; the resume signal
 * tells the still-alive Worker (or its supervisor-spawned successor) to
 * continue with prior conversation context + the conductor's feedback
 * prepended. See RFC-0041 §10 OQ-4 resolution.
 *
 * Schema: `spec/schemas/dispatch-resume-signal.v1.schema.json`.
 */
export interface ResumeSignal {
  schemaVersion: 'v1';
  taskId: string;
  /** Conductor-authored feedback prepended to the Worker's next-iteration prompt. */
  feedback: string;
  /** ISO-8601 timestamp the Conductor wrote the signal. */
  triggeredAt: string;
  /** Conductor identifier (e.g. `conductor-session-<uuid>`). Audit-only. */
  triggeredBy: string;
  /** `iterationsAttempted` at signal-write time. Worker emits `priorIteration + 1` on its verdict. */
  priorIteration?: number;
  /** Always `iterate-needed` in Phase 1.5 — other outcomes are not resumable. */
  priorOutcome?: 'iterate-needed';
}

/**
 * Heartbeat state co-located with the inflight manifest. Workers update
 * `inflight/<task-id>.state.json` every ~60 seconds while they're active so
 * the sweeper can distinguish "working" from "dead".
 */
export interface InflightHeartbeat {
  taskId: string;
  workerId: string;
  workerKind: WorkerKind;
  pid?: number;
  currentStep?: string;
  startedAt: string;
  lastHeartbeat: string;
  /** Written by `next-step` (AISDLC-1226): where the pipeline is. `done` and `aborted` are terminal. */
  phase?: 'awaiting-developer' | 'awaiting-reviewers' | 'done' | 'aborted';
}

/** Outcome of a claim attempt. */
export interface ClaimResult {
  /** True when this caller won the rename race. */
  claimed: boolean;
  /** When `claimed === true`, the path of the manifest now in `inflight/`. */
  manifestPath?: string;
  /** When `claimed === true`, the parsed manifest. */
  manifest?: DispatchManifest;
}

/** Counts returned by `peekQueue`. */
export interface QueueCounts {
  queued: number;
  inflight: number;
  done: number;
  failed: number;
}

/** The longest-waiting queued task (AISDLC-1085). */
export interface OldestQueued {
  taskId: string;
  dispatchedAt: string;
  ageSeconds: number;
}

/** Result of `peekQueue`: counts plus the oldest queued task (`null` when the queue is empty). */
export interface QueuePeek extends QueueCounts {
  oldestQueued: OldestQueued | null;
}

/** Result of a stale-heartbeat sweep. */
export interface SweepResult {
  /** Manifests moved from inflight/ to failed/ during this sweep. */
  reapedTaskIds: string[];
}

/**
 * RFC-0041 Phase 1.5 (AISDLC-377.2) — default iteration budget when a manifest
 * omits `iterationBudget`. Matches RFC-0015 §5 (iterate-dev budget = 2 — one
 * original attempt + one resume). The Conductor honors this when deciding
 * whether `iterate-needed` triggers another resume.
 */
export const DEFAULT_ITERATION_BUDGET = 2;
