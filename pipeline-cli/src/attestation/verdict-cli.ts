/**
 * RFC-0061 Phase 2: the `verdict-check` subcommand body, with the process boundaries (git, gh)
 * injected so it is testable. Posts the kept `ai-sdlc/attestation` context; the check job feeds
 * `ai-sdlc/pr-ready`.
 *
 * @module attestation/verdict-cli
 */

import { now } from '../clock.js';
import type { Runner } from '../runtime/exec.js';
import { findCarriedVerdict, type ReplaySubject } from './clean-replay.js';
import {
  INDEPENDENCE_POLICY_PATH,
  loadIndependencePolicyAt,
  meetsTier,
  stricterTier,
} from './independence-policy.js';
import { securityReviewAlwaysAt } from './review-coverage.js';
import { checkVerdict, lowestReviewerTier, type VerdictCheckResult } from './verdict-check.js';
import {
  RECORD_FILE,
  VERDICT_REF_PREFIX,
  VerdictRecordSchema,
  readVerdictRecord,
  type IndependenceTier,
} from './verdict-record.js';

/** The kept status context (RFC-0061 OQ-3: names kept). */
export const ATTESTATION_CONTEXT = 'ai-sdlc/attestation';

/** Records examined when looking for an earlier head to carry forward from. */
const EARLIER_RECORD_LIMIT = 20;

export interface VerdictCheckRun {
  runner: Runner;
  cwd: string;
  repository: string;
  headSha: string;
  baseSha: string;
  /** The PR number under test (AISDLC-1270); scopes the record and the carry-forward search. */
  pullRequest: number;
  /** A floor on top of the policy at `baseSha`; the stricter of the two applies. */
  requiredTier?: IndependenceTier;
  /** AISDLC-1268: the head is in a fork, so only a clean-room record passes. */
  requireCleanRoom?: boolean;
  /** Post the `ai-sdlc/attestation` status (CI only): success when ok, failure otherwise. */
  postStatus: boolean;
  /** Appended to the job summary when given. */
  writeSummary?: (markdown: string) => void;
}

/**
 * Local namespace the remote's verdict refs are fetched into (AISDLC-1592). It is deliberately not
 * under {@link VERDICT_REF_PREFIX}: no push refspec, gate or `cli-verdicts` reader treats it as the
 * remote's record, and nothing ever pushes it.
 */
export const VERDICT_CACHE_PREFIX = 'refs/ai-sdlc/verdicts-cache/';

/** One fetch of every verdict ref into the local cache namespace (AISDLC-1592). */
export const VERDICT_CACHE_REFSPEC = `+${VERDICT_REF_PREFIX}*:${VERDICT_CACHE_PREFIX}*`;

interface CachedRecord {
  ref: string;
  subject: ReplaySubject;
  at: string;
  approved: boolean;
  pullRequest: number;
  lowestTier: IndependenceTier;
}

/** Reuse window: one `next-step` call shares one fetch between its callers. */
const SHARED_RESULT_MS = 60_000;
const shared = new WeakMap<Runner, Map<string, { at: number; value: Promise<CachedRecord[]> }>>();

/** Fetch every verdict ref in one go, then read the records locally. Null when the fetch fails. */
async function loadRecords(runner: Runner, cwd: string): Promise<CachedRecord[]> {
  const fetched = await runner('git', ['fetch', '--no-tags', 'origin', VERDICT_CACHE_REFSPEC], {
    cwd,
    allowFailure: true,
    timeout: 300_000,
  });
  if (fetched.code !== 0) return [];
  const list = await runner(
    'git',
    ['for-each-ref', '--format=%(refname)', VERDICT_CACHE_PREFIX.replace(/\/$/, '')],
    { cwd, allowFailure: true },
  );
  if (list.code !== 0) return [];
  const records: CachedRecord[] = [];
  for (const ref of list.stdout.split('\n').map((l) => l.trim())) {
    if (!ref.startsWith(VERDICT_CACHE_PREFIX)) continue;
    const rec = await runner('git', ['show', `${ref}:${RECORD_FILE}`], {
      cwd,
      allowFailure: true,
    });
    if (rec.code !== 0) continue;
    try {
      const parsed = VerdictRecordSchema.parse(JSON.parse(rec.stdout));
      records.push({
        ref,
        subject: { headSha: parsed.subject.headSha, baseSha: parsed.subject.baseSha },
        at: parsed.issuedBy.at,
        approved: parsed.verdict === 'approved' && parsed.coverage.satisfied,
        pullRequest: parsed.subject.pullRequest,
        lowestTier: lowestReviewerTier(parsed.reviewers),
      });
    } catch {
      continue;
    }
  }
  return records;
}

function sharedRecords(runner: Runner, cwd: string): Promise<CachedRecord[]> {
  let byCwd = shared.get(runner);
  if (!byCwd) shared.set(runner, (byCwd = new Map()));
  const hit = byCwd.get(cwd);
  if (hit && now().getTime() - hit.at < SHARED_RESULT_MS) return hit.value;
  const value = loadRecords(runner, cwd).catch(() => []);
  byCwd.set(cwd, { at: now().getTime(), value });
  return value;
}

async function earlierRecords(
  runner: Runner,
  cwd: string,
  headSha: string,
  pullRequest: number | undefined,
): Promise<CachedRecord[]> {
  const own = `${VERDICT_CACHE_PREFIX}${headSha}`;
  const records = await sharedRecords(runner, cwd);
  return records
    .filter(
      (r) =>
        r.ref !== own && r.approved && (pullRequest === undefined || r.pullRequest === pullRequest),
    )
    .sort((a, b) => b.at.localeCompare(a.at));
}

const subjectsOf = (records: CachedRecord[]): ReplaySubject[] =>
  records
    .slice(0, EARLIER_RECORD_LIMIT)
    .map((r) => ({ headSha: r.subject.headSha, baseSha: r.subject.baseSha }));

/**
 * Approved records for earlier heads of the same PR, newest first (best effort, never throws).
 * One batched fetch per process window serves every caller (AISDLC-1592). AISDLC-1933.1: records
 * below `requiredTier` are left out; null (an unreadable policy) leaves out every record.
 */
export async function listEarlierSubjects(
  runner: Runner,
  cwd: string,
  headSha: string,
  pullRequest: number | undefined,
  requiredTier: IndependenceTier | null = 'none',
): Promise<ReplaySubject[]> {
  const records = await earlierRecords(runner, cwd, headSha, pullRequest);
  return subjectsOf(records.filter((r) => meetsTier(r.lowestTier, requiredTier)));
}

/**
 * The AISDLC-1170 carry-forward callback: the single clean-replay rule decides, never a patch-id
 * comparison. Best effort: any failure (including git older than 2.40) declines to carry.
 * AISDLC-1933: records that meet `requiredTier` are tried first; the result names the carried
 * record's lowest tier so the check can refuse one that falls short.
 */
export function makeCarryForward(
  runner: Runner,
  cwd: string,
  baseSha: string,
  pullRequest: number | undefined,
  requiredTier: IndependenceTier = 'none',
): (headSha: string) => Promise<{ from: string; lowestTier: IndependenceTier } | null> {
  return async (headSha) => {
    const earlier = await earlierRecords(runner, cwd, headSha, pullRequest);
    const meets = (r: CachedRecord) => meetsTier(r.lowestTier, requiredTier);
    for (const group of [earlier.filter(meets), earlier.filter((r) => !meets(r))]) {
      if (group.length === 0) continue;
      try {
        const carried = await findCarriedVerdict(
          runner,
          cwd,
          { headSha, baseSha },
          subjectsOf(group),
        );
        if (carried.status !== 'ok-carried') continue;
        const from = group.find((r) => r.subject.headSha === carried.from);
        return { from: carried.from, lowestTier: from?.lowestTier ?? 'none' };
      } catch {
        return null;
      }
    }
    return null;
  };
}

/**
 * AISDLC-1933.1: {@link makeCarryForward} for a local reader, which has no `tier-short` code to
 * report: only a record that meets `requiredTier` counts.
 */
export async function carryForwardAtTier(
  runner: Runner,
  cwd: string,
  baseSha: string,
  pullRequest: number | undefined,
  requiredTier: IndependenceTier | null,
  headSha: string,
): Promise<{ from: string } | null> {
  if (requiredTier === null) return null;
  const carry = makeCarryForward(runner, cwd, baseSha, pullRequest, requiredTier);
  const carried = await carry(headSha);
  return carried && meetsTier(carried.lowestTier, requiredTier) ? carried : null;
}

/**
 * AISDLC-1933.1: whether the remote's record on `headSha` meets `requiredTier`. With no
 * requirement the ref's existence is enough, so the record is not read.
 */
export async function headRecordMeetsTier(
  runner: Runner,
  cwd: string,
  headSha: string,
  requiredTier: IndependenceTier | null,
): Promise<boolean> {
  if (requiredTier === 'none') return true;
  const held = await readVerdictRecord(runner, cwd, headSha);
  return held !== null && meetsTier(lowestReviewerTier(held.record.reviewers), requiredTier);
}

/** Run the check and post the `ai-sdlc/attestation` status. */
export async function runVerdictCheck(run: VerdictCheckRun): Promise<VerdictCheckResult> {
  const diff = await run.runner('git', ['diff', '--name-only', `${run.baseSha}...${run.headSha}`], {
    cwd: run.cwd,
    allowFailure: true,
  });
  const changedPaths = diff.code === 0 ? diff.stdout.split('\n').filter(Boolean) : null;
  // Records store the merge-base as `baseSha`, so the candidate side of the replay does too.
  const mb = await run.runner('git', ['merge-base', run.baseSha, run.headSha], {
    cwd: run.cwd,
    allowFailure: true,
  });
  const replayBase =
    mb.code === 0 && /^[0-9a-f]{40,64}$/i.test(mb.stdout.trim()) ? mb.stdout.trim() : run.baseSha;
  // AISDLC-1933: the repository policy at the BASE ref and the flag; the stricter one applies.
  let requiredTier: IndependenceTier = 'none';
  let requiredTierSource: string | undefined;
  let policyError: string | null = null;
  try {
    const policy = await loadIndependencePolicyAt(run.runner, run.cwd, run.baseSha);
    requiredTier = stricterTier(policy.requiredTier, run.requiredTier);
    if (policy.requiredTier !== 'none' && policy.requiredTier === requiredTier) {
      requiredTierSource = `${INDEPENDENCE_POLICY_PATH} at the base ref`;
    }
  } catch (err) {
    policyError = (err as Error).message;
  }
  const check = async (): Promise<VerdictCheckResult> =>
    checkVerdict({
      runner: run.runner,
      cwd: run.cwd,
      headSha: run.headSha,
      pullRequest: run.pullRequest,
      changedPaths,
      // AISDLC-1468: re-derive the reviewer set with the base branch's `securityReview: always`.
      securityAlways: await securityReviewAlwaysAt(run.runner, run.cwd, run.baseSha),
      requiredTier,
      requiredTierSource,
      requireCleanRoom: run.requireCleanRoom,
      carryForward: makeCarryForward(
        run.runner,
        run.cwd,
        replayBase,
        run.pullRequest,
        requiredTier,
      ),
    });
  const result: VerdictCheckResult =
    policyError === null
      ? await check()
      : { code: 'policy-invalid', ok: false, detail: policyError };

  if (run.postStatus) {
    await run.runner(
      'gh',
      [
        'api',
        '--method',
        'POST',
        `repos/${run.repository}/statuses/${run.headSha}`,
        '-f',
        `state=${result.ok ? 'success' : 'failure'}`,
        '-f',
        `context=${ATTESTATION_CONTEXT}`,
        '-f',
        `description=${`${result.code} ${result.detail}`.slice(0, 140)}`,
      ],
      { cwd: run.cwd, allowFailure: true },
    );
  }
  run.writeSummary?.(
    `### ${ATTESTATION_CONTEXT}\n\n- result: \`${result.code}\` (${result.detail})\n`,
  );
  return result;
}
