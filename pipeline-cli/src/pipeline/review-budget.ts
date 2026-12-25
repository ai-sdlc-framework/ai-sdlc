/**
 * Spend budget for the untrusted-PR reviews (RFC-0043 Stage 2/3).
 *
 * The review job asks `checkReviewBudget` whether it may start before any step
 * holds the model key. The limits come from `.ai-sdlc/untrusted-pr-gate.yaml`
 * of the checked-out main branch; the count comes from the GitHub Actions run
 * history. There is no store of its own.
 *
 * Every counted review reserves its highest possible cost. Counted are:
 *  - every attempt whose reviewer step started (a refused attempt costs nothing);
 *  - every review job that is still running, has not reached the reviewer step
 *    yet and started before this one (runner start, then job id), so two
 *    decisions made at the same moment cannot both take the last place.
 *
 * Everything that cannot be read refuses the review.
 *
 * @module pipeline/review-budget
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as loadYaml } from 'js-yaml';
import { SEED_PRICES } from '@ai-sdlc/reference';
import { now as clockNow } from '../clock.js';
import {
  buildReviewerSystemPrompt,
  buildReviewerUserMessage,
  GATE_MAX_TOKENS_CEILING,
  GATE_REVIEWER_MODEL,
  type ReviewerRole,
  type ReviewerUsage,
} from './reviewer-runner.js';
import { DEFAULT_MAX_DIFF_BYTES } from './sandbox-runner.js';

/** Names the history is matched on; they must equal the workflow's (tested). */
export const REVIEW_WORKFLOW_FILE = 'untrusted-pr-gate.yml';
export const REVIEW_JOB_NAME = 'Stage 2/3: Sandbox + Hardened Reviewer Matrix';
export const BUDGET_STEP_NAME = 'Stage 2 — Check the review budget';
export const REVIEWER_STEP_NAME =
  'Stage 2 — Run Docker sandbox (CI deployment mode, full isolation)';

const CONFIG_PATH = '.ai-sdlc/untrusted-pr-gate.yaml';
const DAY_MS = 24 * 60 * 60 * 1000;
/** A run can be re-run for 30 days; one extra day of margin. */
const RERUN_WINDOW_MS = 31 * DAY_MS;
/** GitHub caps the status-filtered run search at 1000 results. */
const MAX_PAGES = 10;
const LIVE_STATUSES = ['in_progress', 'queued', 'waiting', 'pending', 'requested'];
/** Skipped and startup-failed runs never ran a review job. */
const ENDED_STATUSES = [
  'success',
  'failure',
  'cancelled',
  'timed_out',
  'action_required',
  'neutral',
  'stale',
];
const ROLES: ReviewerRole[] = ['code', 'test', 'security'];
/** Message framing the provider adds around system and user text. */
const FRAMING_TOKENS = 1000;
/** Neutralising an embedded diff marker grows it by at most 3 bytes in 23. */
const SANITIZE_GROWTH = 1.15;

export interface ReviewBudgetLimits {
  usdPerDay: number;
  usdPerMonth: number;
  reviewsPerPrPerDay: number;
}

export interface ReviewBudgetConfig extends ReviewBudgetLimits {
  maxDiffBytes: number;
}

/** Read the limits. Throws when the file or any limit is missing or invalid. */
export function loadReviewBudgetConfig(workDir: string): ReviewBudgetConfig {
  const doc = loadYaml(readFileSync(join(workDir, CONFIG_PATH), 'utf8')) as Record<
    string,
    unknown
  > | null;
  const budget = doc?.['reviewBudget'] as Record<string, unknown> | undefined;
  const limit = (key: keyof ReviewBudgetLimits): number => {
    const value = budget?.[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error(`${CONFIG_PATH}: reviewBudget.${key} must be a number of 0 or more`);
    }
    return value;
  };
  const maxDiff = doc?.['maxDiffBytes'];
  return {
    usdPerDay: limit('usdPerDay'),
    usdPerMonth: limit('usdPerMonth'),
    reviewsPerPrPerDay: limit('reviewsPerPrPerDay'),
    maxDiffBytes: typeof maxDiff === 'number' && maxDiff > 0 ? maxDiff : DEFAULT_MAX_DIFF_BYTES,
  };
}

// ── Cost ──────────────────────────────────────────────────────────────────────

function modelPrice(now: Date): { inputPer1M: number; outputPer1M: number } {
  const row = SEED_PRICES.filter(
    (p) => p.model === GATE_REVIEWER_MODEL && Date.parse(p.effectiveFrom) <= now.getTime(),
  ).sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom))[0];
  if (!row) throw new Error(`no price for the reviewer model ${GATE_REVIEWER_MODEL}`);
  return { inputPer1M: row.inputPer1M, outputPer1M: row.outputPer1M };
}

/** Cost in US dollars of the reported token use. */
export function usageCostUsd(usage: ReviewerUsage, now: Date = clockNow()): number {
  const price = modelPrice(now);
  return (
    (usage.inputTokens * price.inputPer1M + usage.outputTokens * price.outputPer1M) / 1_000_000
  );
}

/**
 * Highest possible cost of one review: all three reviewers with the largest
 * allowed diff plus their prompt (one token per byte is the upper bound) and
 * the full output ceiling.
 */
export function reservationUsd(maxDiffBytes: number, now: Date = clockNow()): number {
  const emptyTest = {
    upstreamSuitePassed: false,
    upstreamSuiteOutput: '',
    newTestsPassed: false,
    newTestsOutput: '',
    newCodeCoveragePct: 100,
  };
  return ROLES.reduce((sum, role) => {
    const promptBytes = Buffer.byteLength(
      buildReviewerSystemPrompt(role) +
        buildReviewerUserMessage('', emptyTest, Number.MAX_SAFE_INTEGER),
      'utf8',
    );
    const inputTokens = Math.ceil(maxDiffBytes * SANITIZE_GROWTH) + promptBytes + FRAMING_TOKENS;
    return sum + usageCostUsd({ inputTokens, outputTokens: GATE_MAX_TOKENS_CEILING }, now);
  }, 0);
}

/** Job-summary table: token use and cost of each reviewer next to the reservation. */
export function formatCostSummary(
  usage: Partial<Record<ReviewerRole, ReviewerUsage>> | undefined,
  maxDiffBytes: number,
  now: Date = clockNow(),
): string {
  const lines = [
    '### UCVG review cost',
    '',
    '| Reviewer | Input tokens | Output tokens | Measured USD |',
    '| --- | ---: | ---: | ---: |',
  ];
  let total = 0;
  let complete = true;
  for (const role of ROLES) {
    const u = usage?.[role];
    if (!u) {
      complete = false;
      lines.push(`| ${role} | n/a | n/a | n/a |`);
      continue;
    }
    const cost = usageCostUsd(u, now);
    total += cost;
    lines.push(`| ${role} | ${u.inputTokens} | ${u.outputTokens} | ${cost.toFixed(4)} |`);
  }
  lines.push(
    '',
    `Measured cost of this review: ${total.toFixed(4)} USD${complete ? '' : ' (usage missing for at least one reviewer)'}.`,
    `Reserved for this review: ${reservationUsd(maxDiffBytes, now).toFixed(4)} USD.`,
  );
  return lines.join('\n') + '\n';
}

// ── Decision ──────────────────────────────────────────────────────────────────

/** One attempt of the review job, as read from the run history. */
export interface ReviewAttempt {
  runId: number;
  jobId: number;
  headRepo: string | null;
  headBranch: string;
  /** When the runner started the job; undefined when it has no step yet. */
  startedAt?: number;
  /** When the reviewer step started; undefined when it never did. */
  reviewerStartedAt?: number;
  /** The job is running and may still reach the reviewer step. */
  live: boolean;
}

export interface ReviewSelf {
  jobId: number;
  startedAt: number;
  headRepo: string;
  headBranch: string;
}

export interface BudgetDecision {
  allowed: boolean;
  reservationUsd: number;
  /** Status line when refused (at most 140 characters). */
  description: string;
  /** One sentence per limit that was reached. */
  reasons: string[];
}

interface Hit {
  limit: string;
  /** Epoch ms; Infinity when waiting does not free the limit. */
  freesAt: number;
}

const RAISE = `maintainer can raise it in ${CONFIG_PATH} on main`;

function formatFrees(freesAt: number): string {
  if (!Number.isFinite(freesAt)) return 'never frees';
  return `frees ${new Date(Math.ceil(freesAt / 60_000) * 60_000).toISOString().slice(0, 16)}Z`;
}

/** Times (ascending) of the reviews that count against the limits. */
function countedReviews(
  attempts: ReviewAttempt[],
  self: ReviewSelf,
  now: number,
): Array<ReviewAttempt & { at: number }> {
  const counted = new Map<string, ReviewAttempt & { at: number }>();
  for (const a of attempts) {
    if (a.jobId === self.jobId) continue;
    if (a.reviewerStartedAt !== undefined) {
      // "Re-run failed jobs" lists a job it did not re-run again, unchanged.
      counted.set(`${a.runId}:${a.reviewerStartedAt}`, { ...a, at: a.reviewerStartedAt });
      continue;
    }
    if (!a.live) continue;
    const earlier =
      a.startedAt === undefined ||
      a.startedAt < self.startedAt ||
      (a.startedAt === self.startedAt && a.jobId < self.jobId);
    if (earlier) counted.set(`job:${a.jobId}`, { ...a, at: now });
  }
  return [...counted.values()].sort((a, b) => a.at - b.at);
}

export function decideReviewBudget(input: {
  limits: ReviewBudgetLimits;
  reservationUsd: number;
  attempts: ReviewAttempt[];
  self: ReviewSelf;
  now: Date;
}): BudgetDecision {
  const { limits, self } = input;
  const reserve = input.reservationUsd;
  const now = input.now.getTime();
  const counted = countedReviews(input.attempts, self, now);
  const lastDay = counted.filter((a) => a.at > now - DAY_MS);
  const samePr = lastDay.filter(
    (a) => a.headBranch === self.headBranch && (a.headRepo ?? self.headRepo) === self.headRepo,
  );
  const monthStart = Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth(), 1);
  const nextMonth = Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth() + 1, 1);
  const thisMonth = counted.filter((a) => a.at >= monthStart);
  const hits: Hit[] = [];

  /** Number of reviews, this one included, that fit into a dollar limit. */
  const places = (usd: number): number => Math.floor(usd / reserve + 1e-9);

  const perPr = Math.floor(limits.reviewsPerPrPerDay);
  if (samePr.length >= perPr) {
    hits.push({
      limit: `${perPr} reviews per PR in 24h`,
      freesAt: perPr > 0 ? samePr[samePr.length - perPr]!.at + DAY_MS : Infinity,
    });
  }
  const dayPlaces = places(limits.usdPerDay);
  if (lastDay.length >= dayPlaces) {
    hits.push({
      limit: `${limits.usdPerDay} USD in 24h`,
      freesAt: dayPlaces > 0 ? lastDay[lastDay.length - dayPlaces]!.at + DAY_MS : Infinity,
    });
  }
  const monthPlaces = places(limits.usdPerMonth);
  if (thisMonth.length >= monthPlaces) {
    hits.push({
      limit: `${limits.usdPerMonth} USD per month`,
      freesAt: monthPlaces > 0 ? nextMonth : Infinity,
    });
  }

  if (hits.length === 0) {
    return { allowed: true, reservationUsd: reserve, description: '', reasons: [] };
  }
  const last = hits.reduce((a, b) => (b.freesAt > a.freesAt ? b : a));
  return {
    allowed: false,
    reservationUsd: reserve,
    description: `Not started: limit ${last.limit}, ${formatFrees(last.freesAt)}; ${RAISE}`.slice(
      0,
      140,
    ),
    reasons: hits.map((h) => `Limit reached: ${h.limit} (${formatFrees(h.freesAt)}).`),
  };
}

// ── Run history ───────────────────────────────────────────────────────────────

/** GET a GitHub REST path (starting with `repos/`). Throws on any failure. */
export type GitHubGet = (path: string) => Promise<unknown>;

export function githubGet(token: string, apiUrl = 'https://api.github.com'): GitHubGet {
  return async (path) => {
    const res = await fetch(`${apiUrl}/${path}`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path}`);
    return res.json();
  };
}

interface ApiRun {
  id: number;
  event: string;
  status: string;
  created_at: string;
  updated_at: string;
  head_branch: string;
  head_repository: { full_name: string } | null;
}

interface ApiStep {
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
}

interface ApiJob {
  id: number;
  name: string;
  status: string;
  run_attempt: number;
  steps?: ApiStep[];
}

function listOf<T>(body: unknown, key: string): T[] {
  const list = (body as Record<string, unknown> | null)?.[key];
  if (!Array.isArray(list)) throw new Error(`GitHub API answer has no ${key} list`);
  return list as T[];
}

async function listRuns(get: GitHubGet, repo: string, createdCutoff: number): Promise<ApiRun[]> {
  const runs = new Map<number, ApiRun>();
  // Live statuses are read again at the end: a run may be re-run while listing.
  for (const status of [...LIVE_STATUSES, ...ENDED_STATUSES, ...LIVE_STATUSES]) {
    for (let page = 1; ; page++) {
      if (page > MAX_PAGES) throw new Error(`more than 1000 '${status}' runs in the window`);
      const list = listOf<ApiRun>(
        await get(
          `repos/${repo}/actions/workflows/${REVIEW_WORKFLOW_FILE}/runs?status=${status}&per_page=100&page=${page}`,
        ),
        'workflow_runs',
      );
      for (const run of list) runs.set(run.id, run);
      const oldest = list[list.length - 1];
      if (list.length < 100 || Date.parse(oldest!.created_at) < createdCutoff) break;
    }
  }
  return [...runs.values()];
}

async function listJobs(get: GitHubGet, repo: string, runId: number): Promise<ApiJob[]> {
  const jobs: ApiJob[] = [];
  for (let page = 1; ; page++) {
    const list = listOf<ApiJob>(
      await get(`repos/${repo}/actions/runs/${runId}/jobs?filter=all&per_page=100&page=${page}`),
      'jobs',
    );
    jobs.push(...list);
    if (list.length < 100) return jobs;
  }
}

const startOf = (step: ApiStep | undefined): number | undefined =>
  step?.started_at ? Date.parse(step.started_at) : undefined;

function toAttempt(run: ApiRun, job: ApiJob): ReviewAttempt {
  const steps = job.steps ?? [];
  const reviewer = steps.find((s) => s.name === REVIEWER_STEP_NAME);
  const budget = steps.find((s) => s.name === BUDGET_STEP_NAME);
  const reviewerRan =
    !!reviewer &&
    (reviewer.status === 'in_progress' || reviewer.status === 'completed') &&
    reviewer.conclusion !== 'skipped';
  return {
    runId: run.id,
    jobId: job.id,
    headRepo: run.head_repository?.full_name ?? null,
    headBranch: run.head_branch,
    startedAt: startOf(steps[0]),
    reviewerStartedAt: reviewerRan ? startOf(reviewer) : undefined,
    live: job.status === 'in_progress' && budget?.conclusion !== 'failure',
  };
}

/**
 * Read every review attempt that can count, and this job's own place among them.
 * Throws when anything cannot be read or this job is not found in the history.
 */
export async function readReviewHistory(input: {
  get: GitHubGet;
  repo: string;
  runId: number;
  runAttempt: number;
  now: Date;
}): Promise<{ attempts: ReviewAttempt[]; self: ReviewSelf }> {
  const { get, repo, runId, now } = input;
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const windowStart = Math.min(monthStart, now.getTime() - DAY_MS);
  const runs = await listRuns(get, repo, windowStart - RERUN_WINDOW_MS);

  const attempts: ReviewAttempt[] = [];
  let self: ReviewSelf | undefined;
  for (const run of runs) {
    // Only pull_request_target runs of fork PRs ever run the review job.
    if (run.event !== 'pull_request_target') continue;
    if (run.head_repository?.full_name === repo) continue;
    // A re-run keeps created_at, so only the last update can rule a run out.
    if (!LIVE_STATUSES.includes(run.status) && Date.parse(run.updated_at) < windowStart) continue;
    for (const job of await listJobs(get, repo, run.id)) {
      if (job.name !== REVIEW_JOB_NAME) continue;
      const attempt = toAttempt(run, job);
      attempts.push(attempt);
      if (run.id === runId && job.run_attempt === input.runAttempt) {
        if (attempt.startedAt !== undefined && attempt.headRepo) {
          self = {
            jobId: job.id,
            startedAt: attempt.startedAt,
            headRepo: attempt.headRepo,
            headBranch: attempt.headBranch,
          };
        }
      }
    }
  }
  if (!self) throw new Error('this review job is not in the run history');
  return { attempts, self };
}

/** Decide whether this review may start. Never throws: any failure refuses. */
export async function checkReviewBudget(input: {
  workDir: string;
  get: GitHubGet;
  repo: string;
  runId: number;
  runAttempt: number;
  now?: Date;
}): Promise<BudgetDecision> {
  const now = input.now ?? clockNow();
  try {
    const config = loadReviewBudgetConfig(input.workDir);
    const reserve = reservationUsd(config.maxDiffBytes, now);
    const history = await readReviewHistory({ ...input, now });
    return decideReviewBudget({ limits: config, reservationUsd: reserve, ...history, now });
  } catch (err) {
    return {
      allowed: false,
      reservationUsd: 0,
      description:
        `Not started: the review count cannot be read; re-run later. Limits: ${CONFIG_PATH} on main`.slice(
          0,
          140,
        ),
      reasons: [`The review count cannot be read: ${(err as Error).message}`],
    };
  }
}
