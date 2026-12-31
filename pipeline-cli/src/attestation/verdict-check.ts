/**
 * RFC-0061: the verdict check. Fetches `refs/ai-sdlc/verdicts/<head>`, validates
 * the record, and returns one reason code. Coverage uses the shared rule from `review-coverage`;
 * the independence tier is read from the record (OQ-6), never recomputed.
 *
 * @module attestation/verdict-check
 */

import type { Runner } from '../runtime/exec.js';
import { stricterTier } from './independence-policy.js';
import { coverageMissing, requiredReviewersFor } from './review-coverage.js';
import {
  INDEPENDENCE_TIERS,
  LEAVES_FILE,
  RECORD_FILE,
  VerdictRecordSchema,
  recordMatchesLeaves,
  verdictRefName,
  type IndependenceTier,
  type VerdictRecord,
} from './verdict-record.js';

export type VerdictFailCode =
  | 'no-record'
  | 'subject-mismatch'
  | 'pr-mismatch'
  | 'coverage-short'
  | 'replay-dirty'
  | 'tier-short'
  | 'policy-invalid'
  | 'not-clean-room';

export interface VerdictCheckResult {
  /** `ok`, `ok-carried:<sha>` or a failure code. */
  code: 'ok' | VerdictFailCode | `ok-carried:${string}`;
  ok: boolean;
  detail: string;
}

export interface VerdictCheckOpts {
  runner: Runner;
  cwd: string;
  remote?: string;
  headSha: string;
  /** AISDLC-1270: the PR under test; a record counts only for the PR it was issued for. */
  pullRequest: number;
  /** Paths the PR touches; null fails closed to the three-reviewer set. */
  changedPaths: readonly string[] | null;
  /** AISDLC-1468: `securityReview: always` read from the base branch (fails closed to true). */
  securityAlways?: boolean;
  requiredTier?: IndependenceTier;
  /** AISDLC-1933: where the required tier came from, named in a `tier-short` detail. */
  requiredTierSource?: string;
  /**
   * AISDLC-1268: a fork head passes only with a record the gate's clean-room path wrote
   * (`issuedBy.principal: ci-clean-room`). Carry-forward is not consulted for such a head.
   */
  requireCleanRoom?: boolean;
  /** AISDLC-1170 carry-forward; called once when no record exists for the head. */
  carryForward?: (
    headSha: string,
  ) => Promise<{ from: string; lowestTier?: IndependenceTier } | null>;
}

const fail = (code: VerdictFailCode, detail: string): VerdictCheckResult => ({
  code,
  ok: false,
  detail,
});

/** The weakest reviewer tier in a record (RFC-0046 weakest link). */
export function lowestReviewerTier(
  reviewers: ReadonlyArray<{ independenceTier: IndependenceTier }>,
): IndependenceTier {
  return reviewers.reduce<IndependenceTier>(
    (min, r) =>
      INDEPENDENCE_TIERS.indexOf(r.independenceTier) < INDEPENDENCE_TIERS.indexOf(min)
        ? r.independenceTier
        : min,
    'isolated',
  );
}

/** `tier-short` when `lowest` is below the required tier, else null. */
function tierRefusal(
  lowest: IndependenceTier,
  { requiredTier = 'none', requiredTierSource }: TierRequirement,
): VerdictCheckResult | null {
  if (stricterTier(lowest, requiredTier) === lowest) return null;
  const source = requiredTierSource ? ` (set by ${requiredTierSource})` : '';
  return fail(
    'tier-short',
    `lowest reviewer tier ${lowest} is below required ${requiredTier}${source}`,
  );
}

type TierRequirement = Pick<VerdictCheckOpts, 'requiredTier' | 'requiredTierSource'>;

export async function checkVerdict(opts: VerdictCheckOpts): Promise<VerdictCheckResult> {
  const remote = opts.remote ?? 'origin';
  const git = (args: string[]) =>
    opts.runner('git', args, { cwd: opts.cwd, allowFailure: true, timeout: 120_000 });

  const noRecord = async (why: string): Promise<VerdictCheckResult> => {
    const carried =
      opts.carryForward && !opts.requireCleanRoom ? await opts.carryForward(opts.headSha) : null;
    if (carried) {
      // AISDLC-1933: a carried record is held to the same tier as a record on the head.
      const short = tierRefusal(carried.lowestTier ?? 'none', opts);
      if (short) return short;
      return {
        code: `ok-carried:${carried.from}`,
        ok: true,
        detail: `carried from ${carried.from}`,
      };
    }
    return fail('no-record', why);
  };

  const fetched = await git(['fetch', '--no-tags', remote, verdictRefName(opts.headSha)]);
  if (fetched.code !== 0) return noRecord('no verdict ref for this head');
  const rec = await git(['show', `FETCH_HEAD:${RECORD_FILE}`]);
  const leaves = await git(['show', `FETCH_HEAD:${LEAVES_FILE}`]);
  if (rec.code !== 0 || leaves.code !== 0) return noRecord('verdict ref is missing its files');

  let parsed: VerdictRecord;
  try {
    parsed = VerdictRecordSchema.parse(JSON.parse(rec.stdout));
  } catch {
    return noRecord('record failed schema validation');
  }

  if (parsed.subject.headSha !== opts.headSha) {
    return fail('subject-mismatch', `record is for ${parsed.subject.headSha}`);
  }
  // AISDLC-1270: a record without a usable PR number predates this check; the review round
  // writes a fresh one, so it counts as no record.
  if (!Number.isInteger(parsed.subject.pullRequest) || parsed.subject.pullRequest <= 0) {
    return noRecord('record carries no usable pull request number');
  }
  return judgeVerdictRecord(parsed, leaves.stdout, opts);
}

/** The checks on a parsed record that need no IO (AISDLC-1758: also read by the fork merge). */
export function judgeVerdictRecord(
  parsed: VerdictRecord,
  leavesJsonl: string,
  opts: Pick<
    VerdictCheckOpts,
    | 'headSha'
    | 'pullRequest'
    | 'changedPaths'
    | 'securityAlways'
    | 'requiredTier'
    | 'requiredTierSource'
    | 'requireCleanRoom'
  >,
): VerdictCheckResult {
  if (parsed.subject.headSha !== opts.headSha) {
    return fail('subject-mismatch', `record is for ${parsed.subject.headSha}`);
  }
  if (parsed.subject.pullRequest !== opts.pullRequest) {
    return fail(
      'pr-mismatch',
      `record is for PR #${parsed.subject.pullRequest}, not #${opts.pullRequest}`,
    );
  }
  if (!recordMatchesLeaves(parsed, leavesJsonl)) {
    return fail('replay-dirty', 'leaves digest does not match the record');
  }

  if (opts.requireCleanRoom && parsed.issuedBy.principal !== 'ci-clean-room') {
    return fail(
      'not-clean-room',
      `fork head needs a clean-room record; this one was issued by ${parsed.issuedBy.principal}`,
    );
  }

  const required = requiredReviewersFor(
    opts.requireCleanRoom ? 'clean-room' : 'pipeline',
    opts.changedPaths,
    { securityAlways: opts.securityAlways },
  );
  const approved = parsed.reviewers.filter((r) => r.verdict === 'approved').map((r) => r.name);
  // AISDLC-1473: roles, not exact names. The recorded requirement must cover the checker's (a
  // record written under `reviewerSet: three` covers a two requirement), and the approvals
  // must cover it by the same predicate Step 8 used.
  const missingFromRecord = coverageMissing(required.required, parsed.coverage.required);
  const notApproved = coverageMissing(required.required, approved);
  if (
    parsed.verdict !== 'approved' ||
    !parsed.coverage.satisfied ||
    missingFromRecord.length > 0 ||
    notApproved.length > 0
  ) {
    const short = [...new Set([...notApproved, ...missingFromRecord])];
    return fail(
      'coverage-short',
      parsed.verdict !== 'approved'
        ? 'verdict is not approved'
        : `required reviewers missing or not approving: ${short.join(', ') || required.required.join(', ')}`,
    );
  }

  return (
    tierRefusal(lowestReviewerTier(parsed.reviewers), opts) ?? {
      code: 'ok',
      ok: true,
      detail: 'valid record',
    }
  );
}
