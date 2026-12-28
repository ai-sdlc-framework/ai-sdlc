/**
 * RFC-0061 goal 5: the ONE coverage rule.
 *
 * `computeRequiredReviewers` derives the reviewer set the review policy requires for the touched
 * paths. Step 8 (the writer) evaluates it once and copies the result into the verdict record's
 * `coverage`; the checker (AISDLC-1169) imports `computeRequiredReviewers` /
 * `evaluateCoverage` from this module and never recomputes by a different rule.
 *
 * @module attestation/review-coverage
 */

import type { Runner } from '../runtime/exec.js';
import { parseReviewerSetModeYaml, reviewerSetForDiff } from '../steps/reviewer-set.js';
import {
  checkReviewerKindCoverage,
  isPathMissingGitError,
  parseSecurityReviewAlways,
} from '../../attestation-core/review-scope-core.mjs';

export interface RequiredReviewers {
  /** Policy reference the set was derived under (`review-policy@<ref>`). */
  policy: string;
  /** Reviewer names the policy requires for these paths. */
  required: string[];
  /** Why this set (`no-trust-chain-path`, or the reason three were required). */
  reason: string;
}

export interface CoverageInput {
  /** Paths the change touches; `null` when the diff could not be read (fails closed to three). */
  changedPaths: readonly string[] | null | undefined;
  requireThree?: boolean;
  /**
   * `securityReview: always` read from the BASE branch config (never the PR worktree); keeps
   * security review on test-only and docs-adjacent diffs. See {@link securityReviewAlwaysAt}.
   */
  securityAlways?: boolean;
  /** Identifier of the policy version (for example the base sha); `builtin` when unversioned. */
  policyRef?: string;
}

/**
 * The single rule: which reviewers must approve for this change. AISDLC-1468: this is the same
 * `reviewerSetForDiff` the Step 7 spawn side reads, so a test-only or docs-adjacent diff
 * (DEC-0055, AISDLC-723) requires the correctness reviewer alone unless `securityAlways`.
 */
export function computeRequiredReviewers(input: CoverageInput): RequiredReviewers {
  const c = reviewerSetForDiff({
    changedPaths: input.changedPaths,
    requireThree: input.requireThree,
    securityAlways: input.securityAlways,
  });
  return {
    policy: `review-policy@${input.policyRef ?? 'builtin'}`,
    required: [...c.reviewers],
    reason: c.reason,
  };
}

/** Where the review ran: the same-repo pipeline, or the untrusted-PR clean-room sandbox. */
export type ReviewOrigin = 'pipeline' | 'clean-room';

/**
 * AISDLC-1321: the required reviewers for a head, by where the review ran. A clean-room review
 * always runs the three UCVG reviewers, so its set is the three-reviewer set whatever the paths;
 * a pipeline head keeps the diff-derived set. The writer and the checker both call this.
 */
export function requiredReviewersFor(
  origin: ReviewOrigin,
  changedPaths: readonly string[] | null | undefined,
  opts: { securityAlways?: boolean } = {},
): RequiredReviewers {
  return computeRequiredReviewers({
    changedPaths: origin === 'clean-room' ? null : changedPaths,
    securityAlways: opts.securityAlways,
  });
}

/**
 * AISDLC-1832: read `securityReview: always` out of a `git show <ref>:review-config.yaml` result.
 * Fails closed: only a file definitely absent at the ref reads as false.
 */
export function securityAlwaysFrom(r: { code: number; stdout: string; stderr: string }): boolean {
  if (r.code === 0) return parseSecurityReviewAlways(r.stdout);
  return !isPathMissingGitError({ stderr: r.stderr });
}

/**
 * Whether `.ai-sdlc/review-config.yaml` at `ref` sets `securityReview: always`. Fails closed:
 * only a file definitely absent at `ref` reads as false; any other git error or a throwing
 * runner reads as true. Never throws.
 */
export async function securityReviewAlwaysAt(
  runner: Runner,
  cwd: string,
  ref: string,
): Promise<boolean> {
  try {
    const r = await runner('git', ['show', `${ref}:.ai-sdlc/review-config.yaml`], {
      cwd,
      allowFailure: true,
    });
    return securityAlwaysFrom(r);
  } catch {
    return true;
  }
}

export interface Coverage {
  policy: string;
  required: string[];
  satisfied: boolean;
  /**
   * AISDLC-1471: why this set (the `requiredReviewerKind` reason: `diff-unavailable`,
   * `no-changed-files`, `trust-chain-path`, ...). Not part of the signed record schema.
   */
  reason?: string;
}

/** Reviewer names whose role the kind rule knows; any other required name must approve by name. */
const KNOWN_ROLES = new Set([
  'correctness-reviewer',
  'code-reviewer',
  'test-reviewer',
  'security-reviewer',
]);

const role = (name: string): string => name.replace(/-codex$/, '');

/**
 * The reviewer kind a required set names: `three` when it names the code or test reviewer,
 * `two` when it names security, `correctness-only` when it names only the correctness
 * reviewer, `null` when it names none of the known roles.
 */
export function requiredKindOf(
  required: readonly string[],
): 'correctness-only' | 'two' | 'three' | null {
  const roles = new Set(required.map(role));
  if (roles.has('code-reviewer') || roles.has('test-reviewer')) return 'three';
  if (roles.has('security-reviewer')) return 'two';
  if (roles.has('correctness-reviewer')) return 'correctness-only';
  return null;
}

/**
 * AISDLC-1473: the ONE coverage predicate. Roles, not exact names, by the
 * `checkReviewerKindCoverage` rule: correctness is the correctness reviewer or the code + test
 * pair, a larger approved set covers a smaller requirement, and `-codex` variants count as
 * their role. Returns the roles still missing (empty when covered).
 */
export function coverageMissing(
  required: readonly string[],
  approvedReviewers: readonly string[],
): string[] {
  const kind = requiredKindOf(required);
  const missing = kind ? [...checkReviewerKindCoverage(approvedReviewers, kind).missing] : [];
  const have = new Set(approvedReviewers.map(role));
  for (const r of required) {
    if (!KNOWN_ROLES.has(role(r)) && !have.has(role(r))) missing.push(r);
  }
  return missing;
}

/**
 * AISDLC-1674: the reviewers a published record lacks for a required set, judged as the merge
 * gate judges it (the approving reviewers and the recorded requirement must both cover it).
 * Returns reviewer names; empty when the record covers the set.
 */
export function recordShortfall(
  required: readonly string[],
  record: {
    reviewers: ReadonlyArray<{ name: string; verdict: string }>;
    coverage: { required: readonly string[] };
  },
): string[] {
  const approved = record.reviewers.filter((r) => r.verdict === 'approved').map((r) => r.name);
  const missing = [
    ...coverageMissing(required, approved),
    ...coverageMissing(required, record.coverage.required),
  ];
  // `correctness-reviewer (or code-reviewer + test-reviewer)` names the correctness reviewer.
  return [...new Set(missing.map((m) => m.split(' ')[0]!))];
}

/** `satisfied` iff the approving reviewers cover every required role ({@link coverageMissing}). */
export function evaluateCoverage(
  required: RequiredReviewers,
  approvedReviewers: readonly string[],
): Coverage {
  return {
    policy: required.policy,
    required: [...required.required],
    satisfied: coverageMissing(required.required, approvedReviewers).length === 0,
    reason: required.reason,
  };
}

/**
 * AISDLC-1473: whether the operator configured the three-reviewer set, read the way Step 7
 * reads it: `AI_SDLC_REVIEWER_SET` first, then `reviewerSet:` in `.ai-sdlc/review-config.yaml`
 * at `ref` (the base branch, never the PR worktree). An unreadable config reads as not
 * configured, as it does at Step 7. Never throws.
 */
export async function reviewerSetThreeAt(
  runner: Runner,
  cwd: string,
  ref: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<boolean> {
  const fromEnv = env.AI_SDLC_REVIEWER_SET;
  if (fromEnv === 'three' || fromEnv === 'code-test-merged' || fromEnv === 'staged') {
    return fromEnv === 'three';
  }
  try {
    const r = await runner('git', ['show', `${ref}:.ai-sdlc/review-config.yaml`], {
      cwd,
      allowFailure: true,
    });
    return r.code === 0 && parseReviewerSetModeYaml(r.stdout) === 'three';
  } catch {
    return false;
  }
}
