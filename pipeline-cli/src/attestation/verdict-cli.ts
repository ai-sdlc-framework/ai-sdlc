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
import { securityReviewAlwaysAt } from './review-coverage.js';
import { checkVerdict, type VerdictCheckResult } from './verdict-check.js';
import {
  RECORD_FILE,
  VERDICT_REF_PREFIX,
  VerdictRecordSchema,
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

/**
 * Approved records for earlier heads of the same PR, newest first (best effort, never throws).
 * One batched fetch per process window serves every caller (AISDLC-1592).
 */
export async function listEarlierSubjects(
  runner: Runner,
  cwd: string,
  headSha: string,
  pullRequest: number | undefined,
): Promise<ReplaySubject[]> {
  const own = `${VERDICT_CACHE_PREFIX}${headSha}`;
  const records = await sharedRecords(runner, cwd);
  return records
    .filter(
      (r) =>
        r.ref !== own && r.approved && (pullRequest === undefined || r.pullRequest === pullRequest),
    )
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, EARLIER_RECORD_LIMIT)
    .map((r) => ({ headSha: r.subject.headSha, baseSha: r.subject.baseSha }));
}

/**
 * The AISDLC-1170 carry-forward callback: the single clean-replay rule decides, never a patch-id
 * comparison. Best effort: any failure (including git older than 2.40) declines to carry.
 */
export function makeCarryForward(
  runner: Runner,
  cwd: string,
  baseSha: string,
  pullRequest: number | undefined,
): (headSha: string) => Promise<{ from: string } | null> {
  return async (headSha) => {
    const earlier = await listEarlierSubjects(runner, cwd, headSha, pullRequest);
    if (earlier.length === 0) return null;
    try {
      const carried = await findCarriedVerdict(runner, cwd, { headSha, baseSha }, earlier);
      return carried.status === 'ok-carried' ? { from: carried.from } : null;
    } catch {
      return null;
    }
  };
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
  const result = await checkVerdict({
    runner: run.runner,
    cwd: run.cwd,
    headSha: run.headSha,
    pullRequest: run.pullRequest,
    changedPaths,
    // AISDLC-1468: re-derive the reviewer set with the base branch's `securityReview: always`.
    securityAlways: await securityReviewAlwaysAt(run.runner, run.cwd, run.baseSha),
    requiredTier: run.requiredTier,
    requireCleanRoom: run.requireCleanRoom,
    carryForward: makeCarryForward(run.runner, run.cwd, replayBase, run.pullRequest),
  });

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
