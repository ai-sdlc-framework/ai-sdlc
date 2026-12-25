import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUDGET_STEP_NAME,
  checkReviewBudget,
  decideReviewBudget,
  formatCostSummary,
  githubGet,
  loadReviewBudgetConfig,
  REVIEW_JOB_NAME,
  REVIEWER_STEP_NAME,
  reservationUsd,
  usageCostUsd,
  type GitHubGet,
  type ReviewAttempt,
  type ReviewSelf,
} from './review-budget.js';

const NOW = new Date('2026-12-25T12:00:00.000Z');
const HOUR = 3_600_000;
const ago = (hours: number) => NOW.getTime() - hours * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const LIMITS = { usdPerDay: 10, usdPerMonth: 100, reviewsPerPrPerDay: 3 };
const SELF: ReviewSelf = { jobId: 100, startedAt: ago(0.1), headRepo: 'f/r', headBranch: 'b' };
const REPO = 'o/r';
const roots: string[] = [];

afterEach(() => {
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

function ran(id: number, hours: number, extra: Partial<ReviewAttempt> = {}): ReviewAttempt {
  return {
    runId: id,
    jobId: id,
    headRepo: 'f/r',
    headBranch: 'b',
    startedAt: ago(hours),
    reviewerStartedAt: ago(hours),
    live: false,
    ...extra,
  };
}

function decide(attempts: ReviewAttempt[], reservation = 1, limits = LIMITS, self = SELF) {
  return decideReviewBudget({ limits, reservationUsd: reservation, attempts, self, now: NOW });
}

const other = (id: number, hours: number) => ran(id, hours, { headBranch: `other-${id}` });

describe('decideReviewBudget', () => {
  it('allows a review within every limit', () => {
    expect(decide([ran(1, 1), ran(2, 2)])).toMatchObject({ allowed: true, reasons: [] });
  });

  it('refuses the fourth review of one PR within 24 hours and says when it frees up', () => {
    const d = decide([ran(1, 20), ran(2, 2), ran(3, 1)]);
    expect(d.allowed).toBe(false);
    expect(d.description).toContain('3 reviews per PR in 24h');
    expect(d.description).toContain('frees 2026-12-25T16:00Z');
    expect(d.description).toContain('.ai-sdlc/untrusted-pr-gate.yaml on main');
    expect(d.description.length).toBeLessThanOrEqual(140);
  });

  it('counts neither another PR, an attempt older than 24h nor one without a reviewer step', () => {
    const refused = ran(9, 1, { reviewerStartedAt: undefined });
    expect(decide([ran(1, 25), ran(2, 2), ran(3, 1), other(4, 1), refused]).allowed).toBe(true);
  });

  it('counts a carried-over copy of the same job once', () => {
    const copy = ran(1, 1, { jobId: 55 });
    expect(decide([ran(1, 1), copy, ran(2, 2)]).allowed).toBe(true);
  });

  it('refuses a review that would take the day over the dollar limit', () => {
    const d = decide([other(1, 3), other(2, 2), other(3, 1)], 3);
    expect(d.allowed).toBe(false);
    expect(d.description).toContain('10 USD in 24h');
    expect(d.description).toContain('frees 2026-12-26T09:00Z');
  });

  it('allows the review that reaches the dollar limit exactly', () => {
    expect(decide([other(1, 1)], 5).allowed).toBe(true);
  });

  it('refuses a review that would take the calendar month over the limit', () => {
    const attempts = Array.from({ length: 10 }, (_, i) => other(i + 1, 48 + i));
    const d = decide(attempts, 10, { ...LIMITS, usdPerDay: 1000 });
    expect(d.allowed).toBe(false);
    expect(d.description).toContain('100 USD per month');
    expect(d.description).toContain('frees 2027-01-01T00:00Z');
  });

  it('does not count last month against the month limit', () => {
    const lastMonth = other(1, 30 * 24);
    expect(decide([lastMonth], 60, { ...LIMITS, usdPerDay: 1000 }).allowed).toBe(true);
  });

  it('reports the limit that frees up last and never for a limit too small', () => {
    const d = decide([ran(1, 1)], 2, { usdPerDay: 1, usdPerMonth: 1, reviewsPerPrPerDay: 0 });
    expect(d.reasons).toHaveLength(3);
    expect(d.description).toContain('never frees');
  });

  it('lets exactly one of two simultaneous decisions take the last place', () => {
    const live = (jobId: number, startedAt: number): ReviewAttempt => ({
      runId: jobId,
      jobId,
      headRepo: 'f/r',
      headBranch: 'b',
      startedAt,
      live: true,
    });
    for (const [first, second] of [
      [live(1, ago(0.2)), live(2, ago(0.1))],
      [live(1, ago(0.1)), live(2, ago(0.1))],
    ]) {
      const attempts = [ran(10, 3), ran(11, 2), first!, second!];
      const results = [first!, second!].map(
        (a) =>
          decide(attempts, 1, LIMITS, { ...SELF, jobId: a.jobId, startedAt: a.startedAt! }).allowed,
      );
      expect(results).toEqual([true, false]);
    }
  });

  it('counts a later-started job once its reviewer step runs, and a job without steps', () => {
    const later = ran(200, 0, { live: true });
    expect(decide([ran(1, 2), ran(2, 1), later]).allowed).toBe(false);
    const noSteps = ran(201, 0, { live: true, startedAt: undefined, reviewerStartedAt: undefined });
    expect(decide([ran(1, 2), ran(2, 1), noSteps]).allowed).toBe(false);
  });
});

// ── Run history ───────────────────────────────────────────────────────────────

interface FakeJob {
  id: number;
  attempt?: number;
  status?: string;
  started: number;
  reviewer?: number;
  budgetFailed?: boolean;
}

function job(j: FakeJob) {
  const step = (name: string, at: number, conclusion: string | null = 'success') => ({
    name,
    status: 'completed',
    conclusion,
    started_at: iso(at),
  });
  return {
    id: j.id,
    name: REVIEW_JOB_NAME,
    status: j.status ?? 'completed',
    run_attempt: j.attempt ?? 1,
    steps: [
      step('Set up job', j.started),
      step(BUDGET_STEP_NAME, j.started, j.budgetFailed ? 'failure' : 'success'),
      j.reviewer === undefined
        ? step(REVIEWER_STEP_NAME, j.started, 'skipped')
        : step(REVIEWER_STEP_NAME, j.reviewer),
    ],
  };
}

function run(id: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    event: 'pull_request_target',
    status: 'completed',
    created_at: iso(ago(24 * 20)),
    updated_at: iso(ago(1)),
    head_branch: 'b',
    head_repository: { full_name: 'f/r' },
    ...extra,
  };
}

function api(runs: ReturnType<typeof run>[], jobs: Record<number, FakeJob[]>): GitHubGet {
  return async (path) => {
    const jobsOf = /actions\/runs\/(\d+)\/jobs/.exec(path);
    if (jobsOf) return { jobs: (jobs[Number(jobsOf[1])] ?? []).map(job) };
    const status = new URL(`https://x/${path}`).searchParams.get('status');
    const matches = (r: ReturnType<typeof run>) =>
      r.status === 'completed' ? status === 'success' : r.status === status;
    return { workflow_runs: runs.filter(matches) };
  };
}

function workDir(yaml?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'review-budget-'));
  roots.push(dir);
  mkdirSync(join(dir, '.ai-sdlc'));
  writeFileSync(
    join(dir, '.ai-sdlc', 'untrusted-pr-gate.yaml'),
    yaml ??
      'maxDiffBytes: 200000\nreviewBudget:\n  usdPerDay: 10\n  usdPerMonth: 100\n  reviewsPerPrPerDay: 3\n',
  );
  return dir;
}

const mine = run(7, { status: 'in_progress', created_at: iso(ago(0.2)) });
const myJob: FakeJob = { id: 70, status: 'in_progress', started: ago(0.1) };

function check(get: GitHubGet, runAttempt = 1, dir = workDir()) {
  return checkReviewBudget({ workDir: dir, get, repo: REPO, runId: 7, runAttempt, now: NOW });
}

describe('checkReviewBudget', () => {
  it('allows the first review', async () => {
    expect(await check(api([mine], { 7: [myJob] }))).toMatchObject({ allowed: true });
  });

  it('counts re-run attempts by the time of the attempt, not the run creation', async () => {
    // One old run, re-run twice within the day; the current attempt is the fourth.
    const rerun = run(5, { created_at: iso(ago(24 * 20)) });
    const jobs = {
      5: [1, 2, 3].map((n) => ({ id: n, attempt: n, started: ago(n), reviewer: ago(n) })),
      7: [myJob],
    };
    const d = await check(api([mine, rerun], jobs));
    expect(d.allowed).toBe(false);
    expect(d.description).toContain('3 reviews per PR');
  });

  it('decides a re-run of its own run again and counts the earlier attempt', async () => {
    const earlier = [1, 2, 3].map((n) => ({
      id: n,
      attempt: n,
      started: ago(n),
      reviewer: ago(n),
    }));
    const jobs = { 7: [...earlier, { ...myJob, attempt: 4 }] };
    expect((await check(api([mine], jobs), 4)).allowed).toBe(false);
  });

  it('does not count refused attempts, same-repo runs or other events', async () => {
    const refused = [1, 2, 3].map((n) => ({ id: n, started: ago(n), budgetFailed: true }));
    const full = [1, 2, 3].map((n) => ({ id: 10 + n, started: ago(n), reviewer: ago(n) }));
    const runs = [
      mine,
      run(5),
      run(8, { head_repository: { full_name: REPO } }),
      run(9, { event: 'pull_request' }),
      run(6, { updated_at: iso(ago(24 * 40)) }),
    ];
    const d = await check(api(runs, { 5: refused, 6: full, 7: [myJob], 8: full, 9: full }));
    expect(d.allowed).toBe(true);
  });

  it('pages through the run history and the jobs of a run', async () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      run(1000 + i, { head_repository: { full_name: REPO }, created_at: iso(ago(1)) }),
    );
    const base = api([mine], { 7: [myJob] });
    const filler = { id: 1, name: 'other', status: 'completed', run_attempt: 1 };
    const seen: string[] = [];
    const get: GitHubGet = async (path) => {
      seen.push(path);
      if (path.includes('status=success') && path.endsWith('&page=1'))
        return { workflow_runs: many };
      if (path.includes('/jobs') && path.endsWith('&page=1'))
        return { jobs: Array.from({ length: 100 }, () => filler) };
      return base(path);
    };
    expect((await check(get)).allowed).toBe(true);
    expect(seen.some((p) => p.includes('status=success') && p.endsWith('&page=2'))).toBe(true);
  });

  it.each([
    [
      'the API fails',
      (async () => {
        throw new Error('boom');
      }) as GitHubGet,
    ],
    ['the answer has no list', (async () => ({})) as GitHubGet],
    ['this job is not in the history', api([], {})],
    [
      'the history is over the search cap',
      (async () => ({
        workflow_runs: Array.from({ length: 100 }, (_, i) =>
          run(i, { created_at: iso(ago(1)), head_repository: { full_name: REPO } }),
        ),
      })) as GitHubGet,
    ],
  ])('starts no review when %s', async (_name, get) => {
    const d = await check(get);
    expect(d.allowed).toBe(false);
    expect(d.description).toContain('cannot be read');
    expect(d.description.length).toBeLessThanOrEqual(140);
  });

  it('starts no review when a limit is missing from the config', async () => {
    const dir = workDir('reviewBudget:\n  usdPerDay: 10\n');
    const d = await check(api([mine], { 7: [myJob] }), 1, dir);
    expect(d.allowed).toBe(false);
    expect(d.reasons[0]).toContain('usdPerMonth');
  });
});

describe('config, cost and transport', () => {
  it('reads the limits this repository ships', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
    expect(loadReviewBudgetConfig(root)).toEqual({ ...LIMITS, maxDiffBytes: 200_000 });
  });

  it('defaults maxDiffBytes', () => {
    const dir = workDir('reviewBudget: { usdPerDay: 1, usdPerMonth: 2, reviewsPerPrPerDay: 3 }\n');
    expect(loadReviewBudgetConfig(dir).maxDiffBytes).toBe(200_000);
  });

  it('reserves at least the cost of the largest input and output of three reviewers', () => {
    const largest = usageCostUsd({ inputTokens: 200_000, outputTokens: 4096 }, NOW);
    const reserved = reservationUsd(200_000, NOW);
    expect(reserved).toBeGreaterThan(3 * largest);
    expect(reserved).toBeLessThan(LIMITS.usdPerDay / 3);
  });

  it('refuses to price a date before the model had a price', () => {
    expect(() => reservationUsd(1, new Date('2020-01-01'))).toThrow(/no price/);
  });

  it('shows measured and reserved cost', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0 };
    const md = formatCostSummary({ code: usage, test: usage, security: usage }, 1000, NOW);
    expect(md).toContain('| code | 1000000 | 0 |');
    expect(md).toMatch(/Measured cost of this review: \d+\.\d{4} USD\./);
    expect(md).toMatch(/Reserved for this review: \d+\.\d{4} USD\./);
    expect(formatCostSummary(undefined, 1000, NOW)).toContain('usage missing');
  });

  it('sends the run token and fails on an error status', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ a: 1 }) })
      .mockResolvedValueOnce({ ok: false, status: 403 });
    vi.stubGlobal('fetch', fetchMock);
    const get = githubGet('tok');
    expect(await get('repos/o/r')).toEqual({ a: 1 });
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.github.com/repos/o/r');
    expect(fetchMock.mock.calls[0]![1].headers.authorization).toBe('Bearer tok');
    await expect(get('repos/o/r')).rejects.toThrow(/403/);
  });
});
