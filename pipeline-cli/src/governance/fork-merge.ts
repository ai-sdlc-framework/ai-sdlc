/**
 * `--source-kind fork` (AISDLC-1758): merge a fork PR whose exact head a maintainer approved.
 *
 * Every fact is read from GitHub: the policy and the gate's `protectedPaths` from `main`, the PR,
 * its reviews, the clean-room verdict record and the checks of the head. The approval of an
 * account on `mergeAuthors` is the signal; nothing here gives one. The merge names the approved
 * head (`--match-head-commit`). A fork PR is never armed: a later request for changes does not
 * disarm a PR. Fail closed on every read.
 *
 * @module governance/fork-merge
 */

import {
  INDEPENDENCE_POLICY_PATH,
  parseIndependencePolicyYaml,
  type IndependenceTier,
} from '../attestation/independence-policy.js';
import { judgeVerdictRecord } from '../attestation/verdict-check.js';
import {
  LEAVES_FILE,
  RECORD_FILE,
  VerdictRecordSchema,
  verdictRefName,
} from '../attestation/verdict-record.js';
import { now } from '../clock.js';
import { matchesAnyGlob, normalizePath, parseAstGateConfig } from '../pipeline/ast-gate.js';
import type { Runner } from '../runtime/exec.js';
import {
  PR_HOLD_REASON,
  evaluateMergeEligibility,
  fetchChangedFilesDetailed,
  fetchPrSnapshot,
  fetchRequiredChecks,
  fetchShaChecks,
  governanceSensitiveChanges,
  isHeld,
  mergePr,
  readFileFromMain,
  refusalResult,
  resolveGovernanceFromYaml,
  resolveMainSha,
  stateForRequired,
  type BacklogAuditWriter,
  type ChangedFile,
  type PrSnapshot,
  type RunMergeIfEligibleResult,
} from './merge-if-eligible.js';
import { reviewAuthorityRefusal } from './rfc-review-authorities.js';

const ROLLUP_CHECK = 'ai-sdlc/pr-ready';
const GATE_CONFIG = '.ai-sdlc/untrusted-pr-gate.yaml';

export interface PrReview {
  login: string | null;
  state: string;
  commitId: string | null;
  submittedAt: string;
  id: number;
}

/** Every review of the PR; `null` on any failure. */
async function fetchReviews(
  prNumber: number,
  repoSlug: string,
  runner: Runner,
  cwd?: string,
): Promise<PrReview[] | null> {
  const out = await runner(
    'gh',
    [
      'api',
      '--paginate',
      `repos/${repoSlug}/pulls/${prNumber}/reviews?per_page=100`,
      '--jq',
      '.[] | {login: .user.login, state, commit_id, submitted_at, id}',
    ],
    { cwd, allowFailure: true },
  );
  if (out.code !== 0) return null;
  try {
    return out.stdout
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => {
        const r = JSON.parse(l) as Record<string, unknown>;
        if (typeof r['state'] !== 'string' || typeof r['id'] !== 'number') throw new Error('shape');
        return {
          login: typeof r['login'] === 'string' ? r['login'] : null,
          state: r['state'],
          commitId: typeof r['commit_id'] === 'string' ? r['commit_id'] : null,
          submittedAt: typeof r['submitted_at'] === 'string' ? r['submitted_at'] : '',
          id: r['id'],
        };
      });
  } catch {
    return null;
  }
}

/** GitHub review states that change what an account says; a comment does not. */
const DECISIVE = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);

/**
 * Judge the reviews of a PR against its head. `refusal` is null only when the latest decisive
 * review of at least one listed account (never the PR author) approves this head and no listed
 * account's latest one asks for changes or dismisses afterwards.
 */
export function evaluateApproval(args: {
  reviews: PrReview[];
  headSha: string;
  author: string;
  mergeAuthors: string[];
}): { refusal: string | null; awaiting: boolean } {
  const head = args.headSha.toLowerCase();
  const author = args.author.toLowerCase();
  const listed = new Set(args.mergeAuthors.map((a) => a.toLowerCase()));
  const ordered = [...args.reviews]
    .filter((r) => DECISIVE.has(r.state))
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id - b.id);
  const latest = new Map<string, PrReview>();
  for (const r of ordered) {
    const login = r.login?.toLowerCase();
    if (login && listed.has(login)) latest.set(login, r);
  }
  const no = (refusal: string, awaiting = false) => ({ refusal, awaiting });
  const mine = [...latest.values()];

  const changes = mine.find((r) => r.state === 'CHANGES_REQUESTED');
  if (changes) return no(`${changes.login} asks for changes`);

  const approvals = mine.filter(
    (r) =>
      r.state === 'APPROVED' &&
      r.login!.toLowerCase() !== author &&
      r.commitId?.toLowerCase() === head,
  );
  const dismissed = mine.find(
    (r) =>
      r.state === 'DISMISSED' &&
      (r.commitId?.toLowerCase() === head ||
        approvals.some((a) => ordered.indexOf(r) > ordered.indexOf(a))),
  );
  if (dismissed) return no(`a review by ${dismissed.login} was dismissed`);
  if (approvals.length > 0) return { refusal: null, awaiting: false };

  const approved = ordered.filter((r) => r.state === 'APPROVED' && r.login);
  if (approved.some((r) => r.login!.toLowerCase() === author)) {
    return no('the PR author approved their own PR, which does not count', true);
  }
  const stale = mine.find((r) => r.state === 'APPROVED');
  if (stale) {
    return no(
      `the approval by ${stale.login} is on an older head (${stale.commitId ?? 'unknown'}); ` +
        'a new push needs a new approval',
      true,
    );
  }
  const other = approved.find((r) => !listed.has(r.login!.toLowerCase()));
  if (other) {
    return no(
      `approver "${other.login}" is not on the spec.governance.mergeAuthors allow-list`,
      true,
    );
  }
  return no('there is no approval by an account on spec.governance.mergeAuthors', true);
}

/** Why the PR itself (not its reviews) cannot be merged as a fork PR; `null` when it can. */
function snapshotRefusal(pr: PrSnapshot): string | null {
  if (pr.isCrossRepository !== true) return 'the PR is not from a fork';
  if (pr.state !== 'OPEN') return `the PR is not open (state=${pr.state ?? 'unknown'})`;
  if (pr.isDraft !== false) return 'the PR is a draft';
  if (pr.baseRefName !== 'main') {
    return `PR base branch is "${pr.baseRefName}" — agent merge is limited to base "main"`;
  }
  if (isHeld(pr)) return PR_HOLD_REASON;
  return null;
}

/**
 * AISDLC-1933.1: the tier main's independence policy requires. Only a 404 reads as no policy;
 * any other failure, or a malformed file, returns null (fail closed).
 */
async function requiredTierOnMain(
  repoSlug: string,
  mainSha: string,
  runner: Runner,
  cwd?: string,
): Promise<IndependenceTier | null> {
  const r = await runner(
    'gh',
    [
      'api',
      '-H',
      'Accept: application/vnd.github.raw',
      `repos/${repoSlug}/contents/${INDEPENDENCE_POLICY_PATH}?ref=${mainSha}`,
    ],
    { cwd, allowFailure: true },
  );
  if (r.code !== 0) return /\b404\b/.test(r.stderr) ? 'none' : null;
  try {
    return parseIndependencePolicyYaml(r.stdout, INDEPENDENCE_POLICY_PATH).requiredTier;
  } catch {
    return null;
  }
}

/** Refusal from the verdict record itself: green alone does not prove a review (docs-only PRs). */
async function verdictRefusal(args: {
  prNumber: number;
  repoSlug: string;
  headSha: string;
  mainSha: string;
  runner: Runner;
  cwd?: string;
}): Promise<string | null> {
  const { repoSlug, headSha, runner, cwd } = args;
  const none = (why: string) => `no clean-room verdict exists for head ${headSha}: ${why}`;
  const ref = await runner(
    'gh',
    [
      'api',
      `repos/${repoSlug}/git/ref/${verdictRefName(headSha).replace(/^refs\//, '')}`,
      '--jq',
      '.object.sha',
    ],
    { cwd, allowFailure: true },
  );
  const commit = ref.stdout.trim();
  if (ref.code !== 0 || !/^[0-9a-f]{40}$/i.test(commit)) {
    return none('the verdict ref could not be read');
  }
  const record = await readFileFromMain(repoSlug, commit, RECORD_FILE, runner, cwd);
  const leaves = await readFileFromMain(repoSlug, commit, LEAVES_FILE, runner, cwd);
  if (record === null || leaves === null) return none('the record files could not be read');
  const parsed = (() => {
    try {
      return VerdictRecordSchema.parse(JSON.parse(record));
    } catch {
      return null;
    }
  })();
  if (!parsed) return none('the record failed schema validation');
  if (parsed.subject.repository.toLowerCase() !== repoSlug.toLowerCase()) {
    return none(`the record is for repository ${parsed.subject.repository}`);
  }
  const requiredTier = await requiredTierOnMain(repoSlug, args.mainSha, runner, cwd);
  if (requiredTier === null) {
    return `could not read ${INDEPENDENCE_POLICY_PATH} from main — refusing (fail-closed)`;
  }
  const judged = judgeVerdictRecord(parsed, leaves, {
    requiredTier,
    headSha,
    pullRequest: args.prNumber,
    changedPaths: null,
    requireCleanRoom: true,
  });
  return judged.ok ? null : none(`${judged.code} (${judged.detail})`);
}

/** Refusal naming the changed paths that match the gate's `protectedPaths` on main. */
async function protectedPathRefusal(
  changed: ChangedFile[],
  readMain: (path: string) => Promise<string | null>,
): Promise<string | null> {
  const text = await readMain(GATE_CONFIG);
  let globs: string[];
  try {
    if (text === null) throw new Error('unreadable');
    globs = parseAstGateConfig(text, GATE_CONFIG).protectedPaths;
  } catch {
    return `could not read the gate's protectedPaths from ${GATE_CONFIG} on main — refusing (fail-closed)`;
  }
  const hits = changed
    .flatMap((f) => [f.path, f.previousPath])
    .filter((p): p is string => p !== undefined)
    .filter((p) => {
      const path = normalizePath(p);
      return path === null || matchesAnyGlob(path, globs);
    });
  return hits.length === 0
    ? null
    : `the PR changes protected path(s): ${[...new Set(hits)].join(', ')} — a person merges it`;
}

export interface RunForkMergeOptions {
  prNumber: number;
  repoSlug: string;
  runner: Runner;
  cwd?: string;
  mergeMethod?: 'squash' | 'merge' | 'rebase';
  dryRun?: boolean;
  mode?: 'merge' | 'arm';
  /** Programmatic injection (tests): committed `agent-role.yaml` text, or `null`. */
  policyYaml?: string | null;
  auditWriter?: BacklogAuditWriter;
}

export async function runForkMerge(opts: RunForkMergeOptions): Promise<RunMergeIfEligibleResult> {
  const { prNumber, repoSlug, runner, cwd, dryRun } = opts;
  if (opts.mode === 'arm') {
    return refusalResult(
      prNumber,
      'a fork PR is never armed (a later request for changes does not disarm it) — run ' +
        '--source-kind fork without --arm once it is approved and green',
      dryRun,
    );
  }
  const mainSha = await resolveMainSha(repoSlug, runner, cwd);
  const readMain = async (path: string): Promise<string | null> =>
    mainSha ? readFileFromMain(repoSlug, mainSha, path, runner, cwd) : null;
  const yamlText =
    opts.policyYaml !== undefined ? opts.policyYaml : await readMain('.ai-sdlc/agent-role.yaml');
  if (!mainSha || yamlText === null) {
    return refusalResult(
      prNumber,
      'could not read .ai-sdlc/agent-role.yaml from main on GitHub — refusing (fail-closed)',
      dryRun,
    );
  }
  const { policy, mergeAuthors } = resolveGovernanceFromYaml(yamlText);
  const refuse = (reason: string, awaitingApproval = false): RunMergeIfEligibleResult => ({
    ...refusalResult(prNumber, reason, dryRun, policy),
    ...(awaitingApproval ? { awaitingApproval: true } : {}),
  });
  if (policy.allowMerge !== 'onGreenClean') {
    return refuse(
      evaluateMergeEligibility({
        policy,
        sourceKind: 'fork',
        forkVerified: true,
        mergeStateStatus: 'UNKNOWN',
        requiredChecks: [],
      }).reason,
    );
  }
  if (mergeAuthors.length === 0) {
    return refuse('no spec.governance.mergeAuthors allow-list is configured on main — refusing');
  }

  /** The PR and its approval, read together; used again just before the merge. */
  const readApproved = async (): Promise<
    { snapshot: PrSnapshot } | { refused: RunMergeIfEligibleResult }
  > => {
    const snapshot = await fetchPrSnapshot(prNumber, repoSlug, runner, cwd);
    if (!snapshot) {
      return { refused: refuse('could not read the PR from GitHub — refusing (fail-closed)') };
    }
    const bad = snapshotRefusal(snapshot);
    if (bad) return { refused: refuse(bad) };
    const reviews = await fetchReviews(prNumber, repoSlug, runner, cwd);
    if (!reviews) {
      return {
        refused: refuse('could not read the PR reviews from GitHub — refusing (fail-closed)'),
      };
    }
    const approval = evaluateApproval({
      reviews,
      headSha: snapshot.headRefOid,
      author: snapshot.authorLogin,
      mergeAuthors,
    });
    return approval.refusal
      ? { refused: refuse(approval.refusal, approval.awaiting) }
      : { snapshot };
  };

  const first = await readApproved();
  if ('refused' in first) return first.refused;
  const { snapshot } = first;
  const headSha = snapshot.headRefOid;

  const unreviewed = await verdictRefusal({ prNumber, repoSlug, headSha, mainSha, runner, cwd });
  if (unreviewed) return refuse(unreviewed);

  const listed = await fetchChangedFilesDetailed(mainSha, headSha, repoSlug, runner, cwd);
  if (!('files' in listed)) {
    return refuse(`could not list every file this PR changes (${listed.refusal}) — refusing`);
  }
  if (listed.files.length === 0) {
    return refuse('the PR has no changed files relative to main — nothing to merge');
  }
  const pathRefusal =
    (await protectedPathRefusal(listed.files, readMain)) ??
    (await reviewAuthorityRefusal(listed.files, readMain));
  if (pathRefusal) return refuse(pathRefusal);

  const required = await fetchRequiredChecks(prNumber, repoSlug, runner, cwd);
  const sha = await fetchShaChecks(headSha, repoSlug, runner, cwd);
  // `ai-sdlc/pr-ready` is required whether or not branch protection names it.
  const names = [...new Set([ROLLUP_CHECK, ...required.checks.map((c) => c.name)])];
  const eligibility = evaluateMergeEligibility({
    policy,
    sourceKind: 'fork',
    forkVerified: true,
    mergeStateStatus: snapshot.mergeStateStatus,
    requiredChecks: names.map((name) => ({ name, state: stateForRequired(name, sha.checks) })),
    checksFetchFailed: required.fetchFailed || sha.fetchFailed,
  });
  if (!eligibility.eligible) return refuse(eligibility.reason);

  const sensitive = governanceSensitiveChanges(listed.files);
  const done = (merged: boolean): RunMergeIfEligibleResult => {
    if (sensitive.length > 0) {
      opts.auditWriter?.({
        ts: now().toISOString(),
        event: 'governance-path-merge',
        sourceKind: 'fork',
        prNumber,
        repo: repoSlug,
        mode: 'merge',
        headSha,
        governanceSensitivePaths: sensitive,
        outcome: merged ? 'merged' : 'dry-run',
        reason: eligibility.reason,
      });
    }
    return {
      prNumber,
      policy,
      eligibility,
      merged,
      dryRun: Boolean(dryRun),
      ...(sensitive.length > 0 ? { governanceSensitivePaths: sensitive } : {}),
    };
  };
  if (dryRun) return done(false);

  // The approval and the checks describe `headSha`: re-read, then pin the merge to it.
  const again = await readApproved();
  if ('refused' in again) return again.refused;
  if (again.snapshot.headRefOid.toLowerCase() !== headSha.toLowerCase()) {
    return refuse(
      `the PR head moved from ${headSha} to ${again.snapshot.headRefOid} after the checks were ` +
        'evaluated — refusing; the new head needs a new approval',
    );
  }
  if (again.snapshot.mergeStateStatus !== 'CLEAN') {
    return refuse(`mergeStateStatus="${again.snapshot.mergeStateStatus}" on the pre-merge re-read`);
  }
  const result = await mergePr(
    prNumber,
    repoSlug,
    opts.mergeMethod ?? 'squash',
    headSha,
    runner,
    cwd,
  );
  if (!result.ok) {
    return refuse(
      `the merge was refused by GitHub (head pinned to ${headSha}): ${result.error || '(no error text)'}`,
    );
  }
  return done(true);
}
