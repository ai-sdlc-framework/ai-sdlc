/**
 * Deterministic classifier for the dispatch tick's PR and board state machine
 * (AISDLC-823; a stale claim is owned by `stall.ts`, AISDLC-826). The tick gathers REST facts per open task PR, this module maps
 * each to exactly one state and the one action the table names. A PR that fits
 * no row classifies as `no-match`: the only state routed to the planner.
 */

import { writeEvent } from '../orchestrator/events.js';
import { isFilingBranch } from './filing-branches.js';
import { WORK_ITEM_ID_SOURCE } from '../dispatch/work-item-id.js';

/** Outcome of one check run or status, normalised by the caller from REST. */
export type CheckConclusion = 'success' | 'failure' | 'cancelled' | 'infra' | 'pending';

export interface PrCheck {
  name: string;
  conclusion: CheckConclusion;
  /** Failure summary line; for attestation, the text naming the mismatch. */
  summary?: string;
  /** Link to the check run; names the workflow run whose log holds the failing line. */
  detailsUrl?: string;
  /** Job duration in seconds (completedAt - startedAt), when known. */
  durationSec?: number;
  /** The job was skipped (the rollup reports it as success; this keeps the fact). */
  skipped?: boolean;
  /** ISO time the job completed, when known (AISDLC-1232). */
  completedAt?: string;
  /** Actions workflow run the check belongs to, parsed from `detailsUrl` (AISDLC-1462). */
  runId?: number;
  /** Workflow name of that run, when the rollup carries it (AISDLC-1462). */
  workflowName?: string;
}

/** REST facts for one open (or just merged) task PR. */
export interface PrFacts {
  prNumber: number;
  taskId: string;
  merged?: boolean;
  draft?: boolean;
  /** GitHub `mergeStateStatus`: CLEAN, BEHIND, DIRTY, BLOCKED, ... */
  mergeStateStatus?: string;
  autoMergeArmed?: boolean;
  /** An approved review verdict exists for the head. */
  approvedVerdict?: boolean;
  /** AISDLC-1832: the `verdict-check` job alone is red and the head's verdict record is valid now. */
  staleVerdictCheck?: boolean;
  checks?: PrCheck[];
  headBranch?: string;
  manifestBranch?: string;
  /** Paths the PR changes (AISDLC-1140); lets a Backlog Drift red be read as a stale base. */
  changedFiles?: string[];
}

export const PR_STATES = [
  'merged',
  'manifest-branch-mismatch',
  'behind-or-dirty',
  'needs-re-review',
  'rate-limited',
  'stale-verdict-check',
  'real-failure',
  'cancelled-or-infra',
  'ready-to-flip',
  'armed-clean',
  'pending',
  'no-match',
] as const;

export type PrState = (typeof PR_STATES)[number];

export const PR_ACTIONS: Record<PrState, string> = {
  merged: 'mark-done-sync-parent-start-next',
  'manifest-branch-mismatch': 'write-manifest-with-pr-head-ref-and-requeue',
  'behind-or-dirty': 'requeue-hand-review-path-resume',
  'needs-re-review': 'review-resume',
  'rate-limited': 'wait-and-rerun',
  'stale-verdict-check': 'rerun-stale-verdict-check',
  'real-failure': 'full-fix-resume-with-failing-line',
  'cancelled-or-infra': 'rerun-workflow',
  'ready-to-flip': 'flip-ready-via-rest',
  'armed-clean': 'none',
  pending: 'none',
  'no-match': 'route-to-planner',
};

export interface PrClassification {
  prNumber: number;
  taskId: string;
  state: PrState;
  action: string;
  /** Failing line for `real-failure`, for the resume note. */
  failingLine?: string;
}

const ATTESTATION = 'ai-sdlc/attestation';
const VERDICT_FAILURE_RE =
  /^\s*(no-record|subject-mismatch|coverage-short|replay-dirty|tier-short)\b|content[- ]?hash/i;
const PR_READY = 'ai-sdlc/pr-ready';

/** Checks that fail on every PR when the App installation rate limit is exhausted. */
export const RATE_LIMIT_CHECKS: readonly string[] = [
  'Detect Changes',
  'ai-sdlc/issue-link',
  PR_READY,
];
const RATE_LIMIT_RE = /rate limit exceeded for installation/i;
/** A job that dies on the rate limit finishes in seconds; a real failure runs longer. */
export const RATE_LIMIT_MAX_JOB_SEC = 30;

/**
 * AISDLC-949 signature: every failing job (the pr-ready rollup aside) finished
 * under 30 s and its annotation or log carries the installation rate-limit text.
 */
function rateLimitSignature(failedChecks: readonly PrCheck[]): boolean {
  const jobs = failedChecks.filter((c) => c.name !== PR_READY);
  return (
    jobs.length > 0 &&
    jobs.every(
      (c) =>
        c.durationSec !== undefined &&
        c.durationSec < RATE_LIMIT_MAX_JOB_SEC &&
        RATE_LIMIT_RE.test(c.summary ?? ''),
    )
  );
}

/**
 * AISDLC-953 structural shape: the only failed gate jobs are `Detect Changes`
 * (and optionally `ai-sdlc/issue-link`, plus the `pr-ready` rollup) and every
 * other check was skipped. No test ran, so nothing the code can fix was seen.
 */
function detectChangesOnlyShape(checks: readonly PrCheck[]): boolean {
  const failedJobs = checks.filter((c) => c.conclusion === 'failure' && c.name !== PR_READY);
  if (!failedJobs.some((c) => c.name === 'Detect Changes')) return false;
  if (!failedJobs.every((c) => c.name === 'Detect Changes' || c.name === 'ai-sdlc/issue-link')) {
    return false;
  }
  const others = checks.filter((c) => c.conclusion !== 'failure');
  return others.every((c) => c.skipped === true || c.name === PR_READY);
}

const DRIFT_CHECK_RE = /backlog drift/i;
const DRIFT_ERROR_RE = new RegExp(`\\b(${WORK_ITEM_ID_SOURCE})\\s+✗`, 'g');

/**
 * AISDLC-1140: the only failed job is Backlog Drift and every error line names a
 * task whose file the PR does not change. The gate checks out the PR head, so the
 * red comes from a base that predates a landing on main; a rebase fixes it.
 */
function staleBaseDrift(
  failedChecks: readonly PrCheck[],
  changedFiles?: readonly string[],
): boolean {
  if (!changedFiles) return false;
  const jobs = failedChecks.filter((c) => c.name !== PR_READY);
  if (jobs.length === 0 || !jobs.every((c) => DRIFT_CHECK_RE.test(c.name))) return false;
  const ids = new Set<string>();
  for (const c of jobs) {
    for (const m of (c.summary ?? '').matchAll(DRIFT_ERROR_RE)) ids.add(m[1]!.toLowerCase());
  }
  if (ids.size === 0) return false;
  const touched = (id: string): boolean =>
    changedFiles.some((f) => new RegExp(`(^|/)${id}(?!\\d|\\.\\d)`, 'i').test(f));
  return ![...ids].some(touched);
}

function failed(c: PrCheck): boolean {
  return c.conclusion === 'failure';
}

/**
 * AISDLC-724: a cancelled run is a superseded duplicate when a sibling check of
 * the same name succeeded; drop it so it is not read as a failing check.
 * AISDLC-1382: a finished non-success check whose name also has a pending sibling
 * belongs to a run the newer, still-running one replaces (a concurrency-cancelled
 * duplicate and its red rollup); drop it so the head reads as pending.
 * AISDLC-1712: a non-success row of a cancelled run whose name the replacing run has not reported
 * yet stands in for that missing check, so it reads as pending (never dropped: the replacing run's
 * passing rows alone must not read as green).
 */
export function dropSupersededCancelled(checks: readonly PrCheck[]): PrCheck[] {
  const passing = new Set(checks.filter((c) => c.conclusion === 'success').map((c) => c.name));
  const running = new Set(checks.filter((c) => c.conclusion === 'pending').map((c) => c.name));
  return checks
    .filter(
      (c) =>
        !(c.conclusion === 'cancelled' && passing.has(c.name)) &&
        !(c.conclusion !== 'success' && c.conclusion !== 'pending' && running.has(c.name)) &&
        !(c.conclusion !== 'success' && supersededByOtherRun(c, checks)),
    )
    .map((c) => (awaitsOtherRun(c, checks) ? { ...c, conclusion: 'pending' } : c));
}

function runCancelled(runId: number, checks: readonly PrCheck[]): boolean {
  return checks.some((o) => o.runId === runId && o.conclusion === 'cancelled');
}

/**
 * Rows of the runs that replace the run of `c`, when that run was cancelled: every newer run of the
 * same workflow on this head, and an older one that was not cancelled (AISDLC-1851: two runs
 * created in the same second, the higher id cancelled). Empty for a run that was not cancelled,
 * and for a row without a run id (a commit status).
 */
function replacingRunRows(c: PrCheck, checks: readonly PrCheck[]): PrCheck[] {
  if (c.runId === undefined || !runCancelled(c.runId, checks)) return [];
  return checks.filter(
    (o) =>
      o.workflowName === c.workflowName &&
      o.runId !== undefined &&
      o.runId !== c.runId &&
      (o.runId > c.runId! || !runCancelled(o.runId, checks)),
  );
}

/** A matrix job cancelled before its matrix expands keeps the `${{ ... }}` text in its name. */
const UNEXPANDED_NAME_RE = /\$\{\{.*\}\}/;

/**
 * AISDLC-1462: a check from a workflow run that was cancelled (one of its jobs reads cancelled)
 * when a replacing run of the same workflow on this head reported the same check name. The
 * cancelled run's red rollup is not a failure of the head: the replacing run's row decides. A row
 * from another workflow, or one without a run id (a commit status), is never dropped.
 * AISDLC-1895: no replacing run ever reports an unexpanded matrix name, so such a row is superseded
 * once a replacing run that was not cancelled has finished its rollup.
 */
function supersededByOtherRun(c: PrCheck, checks: readonly PrCheck[]): boolean {
  const unexpanded = UNEXPANDED_NAME_RE.test(c.name);
  return replacingRunRows(c, checks).some(
    (o) => o.name === c.name || (unexpanded && finishedRollup(o, checks)),
  );
}

/** The rollup row of a run that was not cancelled, once it is no longer pending. */
function finishedRollup(o: PrCheck, checks: readonly PrCheck[]): boolean {
  return o.name === PR_READY && o.conclusion !== 'pending' && !runCancelled(o.runId!, checks);
}

/**
 * AISDLC-1712: the rollup is the last job of the gate, so a replacing run has no row for it during
 * most of its life. Until a replacing run that was not cancelled reports a rollup or a failure, the
 * cancelled run's rows decide nothing.
 */
function awaitsOtherRun(c: PrCheck, checks: readonly PrCheck[]): boolean {
  if (c.conclusion === 'success') return false;
  const others = replacingRunRows(c, checks);
  return (
    others.length > 0 &&
    !others.some((o) => finishedRollup(o, checks) || (failed(o) && !runCancelled(o.runId!, checks)))
  );
}

/** Classify one PR into exactly one state. Pure and deterministic. */
export function classifyPr(f: PrFacts): PrClassification {
  const checks = dropSupersededCancelled(f.checks ?? []);
  const mk = (state: PrState, failingLine?: string): PrClassification => ({
    prNumber: f.prNumber,
    taskId: f.taskId,
    state,
    action: PR_ACTIONS[state],
    ...(failingLine === undefined ? {} : { failingLine }),
  });

  if (f.merged) return mk('merged');
  // AISDLC-1248: a filing head is never a task branch, so its mismatch with a manifest is moot.
  if (
    f.manifestBranch &&
    f.headBranch &&
    f.manifestBranch !== f.headBranch &&
    !isFilingBranch(f.headBranch)
  ) {
    return mk('manifest-branch-mismatch');
  }
  if (f.mergeStateStatus === 'BEHIND' || f.mergeStateStatus === 'DIRTY') {
    return mk('behind-or-dirty');
  }
  // RFC-0061 Phase 2: a failed verdict check (reason code leading the description) or a legacy
  // content-hash failure means the head needs re-review; the resume carries forward, else reviews.
  const att = checks.find((c) => c.name === ATTESTATION && failed(c));
  if (att && VERDICT_FAILURE_RE.test(att.summary ?? '')) {
    return mk('needs-re-review');
  }
  const failedChecks = checks.filter(failed);
  if (
    rateLimitSignature(failedChecks) ||
    detectChangesOnlyShape(checks) ||
    (failedChecks.length > 0 &&
      failedChecks.every((c) => RATE_LIMIT_CHECKS.includes(c.name)) &&
      failedChecks.some((c) => RATE_LIMIT_RE.test(c.summary ?? '')))
  ) {
    return mk('rate-limited');
  }
  if (staleBaseDrift(failedChecks, f.changedFiles)) return mk('behind-or-dirty');
  const ready = checks.find((c) => c.name === PR_READY && failed(c));
  if (ready && f.staleVerdictCheck) return mk('stale-verdict-check', ready.summary);
  if (ready) return mk('real-failure', ready.summary);
  if (checks.some((c) => c.conclusion === 'cancelled' || c.conclusion === 'infra')) {
    return mk('cancelled-or-infra');
  }
  const green = checks.length > 0 && checks.every((c) => c.conclusion === 'success');
  if (green && f.draft && f.approvedVerdict) return mk('ready-to-flip');
  if (green && !f.draft && f.mergeStateStatus === 'CLEAN' && f.autoMergeArmed) {
    return mk('armed-clean');
  }
  if (
    checks.length === 0 ||
    (checks.some((c) => c.conclusion === 'pending') && !checks.some(failed))
  ) {
    return mk('pending');
  }
  return mk('no-match');
}

/** Event type written once per classification. */
export const PR_CLASSIFIED_EVENT = 'DispatchPrClassified';

/** Classify every PR and write one event per classification. Returns the classifications. */
export function classifyAndRecord(
  facts: readonly PrFacts[],
  opts: { artifactsDir?: string; write?: typeof writeEvent } = {},
): PrClassification[] {
  const write = opts.write ?? writeEvent;
  return facts.map((f) => {
    const c = classifyPr(f);
    write(
      {
        ts: '',
        type: PR_CLASSIFIED_EVENT,
        taskId: c.taskId,
        prNumber: c.prNumber,
        state: c.state,
        action: c.action,
      },
      opts.artifactsDir === undefined ? {} : { artifactsDir: opts.artifactsDir },
    );
    return c;
  });
}
