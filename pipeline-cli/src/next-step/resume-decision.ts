/**
 * Resume review decision (AISDLC-947, RFC-0061 Phase 2).
 *
 * One decision at the top of a resume, from the review verdict ref outside the branch. No
 * patch-id comparison and no envelope read remain here.
 *
 *   - `unchanged`: the head has a verdict record, or an earlier approved record carries forward
 *     by the clean-replay rule (AISDLC-1170), and that record holds every required reviewer. No
 *     developer and no reviewer runs; the pipeline goes straight to reconcile and push.
 *   - `top-up` (AISDLC-1674): that record is short of the required set for the PR's full diff.
 *     No developer runs; only the missing reviewers run.
 *   - `delta`: no record for the head, but an earlier approved head is reachable. The reviewer
 *     set is chosen from the diff between that head and the current head, not the whole PR.
 *   - `full`: no usable earlier record; today's behaviour ("carried forward, else review").
 *   - `push-retry` (AISDLC-1777): the last run's push did not land and the branch content still
 *     matches what was approved. No developer and no reviewer runs; the push step runs again.
 *   - `developer-round` (AISDLC-1053): `reenter --developer-round` set the manifest flag; the
 *     developer runs with the resume note, then the delta review takes the new head.
 *
 * @module next-step/resume-decision
 */

import { requiredReviewerKind } from '../../attestation-core/review-scope-core.mjs';
import {
  computeRequiredReviewers,
  recordShortfall,
  reviewerSetThreeAt,
  securityReviewAlwaysAt,
} from '../attestation/review-coverage.js';
import { listEarlierSubjects } from '../attestation/verdict-cli.js';
import {
  readVerdictRecord,
  type VerdictRecord,
  type VerdictReviewer,
} from '../attestation/verdict-record.js';
import { readReviewChangedFiles, reviewBaseRef } from '../steps/07-build-review-prompts.js';
import { checkHeadVerdict, type HeadVerdictStatus } from './head-envelope.js';
import { matchRejectedPush, type RejectedPush } from './rejected-push.js';
import { resolveTargetBranch } from '../steps/02-compute-branch.js';
import { explicitReviewerSetMode } from '../steps/reviewer-set.js';
import type { ReviewerType } from '../types.js';
import type { NextStepContext } from './types.js';

export type ResumeReviewDecision =
  /** `held`: the approving reviewers of the record; no other reviewer may be listed approved. */
  | { branch: 'unchanged'; note: string; lastHead: string; held: VerdictReviewer[] }
  | {
      branch: 'top-up';
      note: string;
      lastHead: string;
      /** The missing reviewers, the only ones to run. */
      reviewers: ReviewerType[];
      held: VerdictReviewer[];
    }
  | {
      branch: 'delta';
      note: string;
      lastHead: string;
      reviewers: ReviewerType[];
      deltaPaths: string[];
    }
  | { branch: 'full'; note: 'review-full' }
  | { branch: 'push-retry'; note: string; record: RejectedPush }
  /** AISDLC-1053: the reenter ordered a developer round; the unchanged shortcut is bypassed. */
  | { branch: 'developer-round'; note: string };

const FULL: ResumeReviewDecision = { branch: 'full', note: 'review-full' };

/** The slice of the context the decision reads (AISDLC-1053: callers outside next-step pass just these). */
export type ResumeDecisionCtx = Pick<NextStepContext, 'workDir' | 'runner'> &
  Partial<Pick<NextStepContext, 'env'>>;

export interface ResumeDecisionOpts {
  /** `resume.developerRound` of the inflight manifest: force the developer branch (AISDLC-1053). */
  developerRound?: boolean;
  /** AISDLC-1777: the task whose rejected push this run may retry. */
  taskId?: string;
  /** Test injection: true when the repository requires the three-reviewer set. */
  requireThree?: boolean;
  /** Test injection: the head's verdict status (default: remote ref, else clean-replay carry). */
  headVerdict?: (ctx: ResumeDecisionCtx, cwd: string) => Promise<HeadVerdictStatus>;
  /** Test injection: the record of a head (default: the remote verdict ref). */
  headRecord?: (
    ctx: ResumeDecisionCtx,
    cwd: string,
    headSha: string,
  ) => Promise<VerdictRecord | null>;
  /** Test injection: earlier approved heads, newest first (default: the remote verdict refs). */
  earlierHeads?: (
    ctx: ResumeDecisionCtx,
    cwd: string,
    head: string,
    pullRequest: number,
  ) => Promise<string[]>;
  /** Test injection: the PR number of the branch (default: `gh pr view`); null means none. */
  pullRequest?: number | null;
}

/** The open PR number of the worktree's branch, or null when there is none (AISDLC-1220). */
async function resolvePullRequest(ctx: ResumeDecisionCtx, cwd: string): Promise<number | null> {
  const r = await ctx.runner('gh', ['pr', 'view', '--json', 'number', '--jq', '.number'], {
    cwd,
    allowFailure: true,
  });
  if (r.code !== 0) return null;
  const n = Number.parseInt(r.stdout.trim(), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * AISDLC-1674: a record skips review only when it holds every reviewer the merge gate requires
 * for the PR's full diff. An unreadable or unapproved record is no reason to skip.
 */
async function decideFromRecord(
  ctx: ResumeDecisionCtx,
  cwd: string,
  opts: ResumeDecisionOpts,
  recordHead: string,
  why: string,
): Promise<ResumeReviewDecision> {
  const record = await (
    opts.headRecord ??
    (async (c, d, h) => (await readVerdictRecord(c.runner, d, h))?.record ?? null)
  )(ctx, cwd, recordHead);
  if (!record || record.verdict !== 'approved') return FULL;
  const base = reviewBaseRef(ctx.workDir);
  const { required } = computeRequiredReviewers({
    changedPaths: await readReviewChangedFiles(ctx.runner, cwd, base),
    requireThree:
      opts.requireThree ??
      (await reviewerSetThreeAt(ctx.runner, cwd, base, ctx.env ?? process.env)),
    securityAlways: await securityReviewAlwaysAt(ctx.runner, cwd, base),
  });
  const held = record.reviewers.filter((r) => r.verdict === 'approved');
  const missing = recordShortfall(required, record) as ReviewerType[];
  if (missing.length === 0) {
    return { branch: 'unchanged', note: `review-skipped: ${why}`, lastHead: recordHead, held };
  }
  return {
    branch: 'top-up',
    note: `review-top-up: ${missing.join(', ')} missing from the verdict record`,
    lastHead: recordHead,
    reviewers: missing,
    held,
  };
}

/** Decide what a resumed task's review does. Never throws: any doubt returns `full`. */
export async function decideResumeReview(
  ctx: ResumeDecisionCtx,
  worktreePath: string,
  opts: ResumeDecisionOpts = {},
): Promise<ResumeReviewDecision> {
  if (opts.developerRound) {
    return { branch: 'developer-round', note: 'developer-round: ordered by reenter' };
  }
  try {
    return await decide(ctx, worktreePath, opts);
  } catch {
    return FULL;
  }
}

async function decide(
  ctx: ResumeDecisionCtx,
  cwd: string,
  opts: ResumeDecisionOpts,
): Promise<ResumeReviewDecision> {
  const git = async (args: string[]): Promise<string | null> => {
    const r = await ctx.runner('git', args, { cwd, allowFailure: true });
    return r.code === 0 ? r.stdout : null;
  };
  const target = `origin/${resolveTargetBranch(ctx.workDir)}`;
  if (opts.taskId) {
    // Before the verdict ref: a rejected atomic push published none.
    const record = await matchRejectedPush(ctx, cwd, opts.taskId);
    if (record) {
      const note = `push-retry: content unchanged since the push of ${record.headSha} did not land`;
      return { branch: 'push-retry', note, record };
    }
  }
  const verdict = await (opts.headVerdict ?? checkHeadVerdict)(ctx, cwd);
  if (verdict.status === 'present') {
    return decideFromRecord(ctx, cwd, opts, verdict.headSha, 'verdict record present');
  }
  if (verdict.status === 'carried') {
    const why = `verdict carried forward from ${verdict.from}`;
    return decideFromRecord(ctx, cwd, opts, verdict.from, why);
  }

  if (verdict.status === 'tier-short') return FULL;

  const head = verdict.headSha || ((await git(['rev-parse', 'HEAD']))?.trim() ?? '');
  // AISDLC-1220: the baseline is chosen among earlier approved heads of THIS PR only; no PR, no delta.
  const pullRequest =
    opts.pullRequest !== undefined ? opts.pullRequest : await resolvePullRequest(ctx, cwd);
  if (pullRequest === null) return FULL;
  const earlierHeads =
    opts.earlierHeads ??
    (async (c, d, h, pr) => {
      const tier = verdict.status === 'missing' ? verdict.requiredTier : undefined;
      return (await listEarlierSubjects(c.runner, d, h, pr, tier)).map((x) => x.headSha);
    });
  let lastHead: string | null = null;
  for (const candidate of await earlierHeads(ctx, cwd, head, pullRequest)) {
    // Records name their PR (PR 0 is no record, AISDLC-1270); a baseline must also be an
    // ancestor of this head, so a record from another PR's branch is never in this lineage.
    if (
      (await git(['cat-file', '-e', `${candidate}^{commit}`])) !== null &&
      (await git(['merge-base', '--is-ancestor', candidate, head])) !== null
    ) {
      lastHead = candidate;
      break;
    }
  }
  if (!lastHead) return FULL;
  const names = await git([
    'diff',
    '--name-only',
    '-z',
    '--no-renames',
    `${lastHead}..HEAD`,
    '--',
    '.',
  ]);
  if (names === null) return FULL;
  const deltaPaths = names.split('\0').filter(Boolean);
  if (deltaPaths.length === 0) return FULL;
  const requireThree =
    opts.requireThree ??
    explicitReviewerSetMode({ workDir: ctx.workDir, baseRef: target }) === 'three';
  const kind = requiredReviewerKind(deltaPaths, { requireThree });
  const reviewers: ReviewerType[] =
    kind.kind === 'three'
      ? ['code-reviewer', 'test-reviewer', 'security-reviewer']
      : // The merge gate covers the whole PR and needs correctness plus security (AISDLC-1220).
        ['correctness-reviewer', 'security-reviewer'];
  return {
    branch: 'delta',
    note: `review-delta: ${reviewers.join(', ')}`,
    lastHead,
    reviewers,
    deltaPaths,
  };
}
