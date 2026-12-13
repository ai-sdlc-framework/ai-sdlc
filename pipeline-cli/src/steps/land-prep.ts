/**
 * land-prep (AISDLC-881, RFC-0054 OQ-7) — the one deterministic runner for the
 * mechanical landing path: fetch + rebase onto the integration branch, lease push,
 * and a guarded draft-to-ready flip. RFC-0061 Phase 2: no stale-envelope step; the
 * review verdict is a ref outside the branch. Called by Step 11 (rebase only, before its first
 * push) and by `cli-pr land-prep` (the state machine's skew actions and the
 * executor's last act).
 *
 * Never bypasses a hook: it refuses to run with any `AI_SDLC_SKIP_*` or
 * `AI_SDLC_BYPASS_ALL_GATES` variable in the environment.
 *
 * @module steps/land-prep
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { lateRebase } from './11-late-rebase.js';

export interface LandPrepOptions {
  /** Absolute path to the PR's worktree. */
  worktreePath: string;
  /** The PR's head branch (own task branch only). */
  branch: string;
  /** Integration branch to rebase onto; defaults to `main`. */
  targetBranch?: string;
  /** Lease push after the rebase. Step 11 passes false: it pushes itself. */
  push?: boolean;
  runner?: Runner;
  /** Environment to inspect for hook skips; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /**
   * AISDLC-1595: set for a task PR. A rebased head is then pushed only when this callback names
   * the earlier verdict it carries forward (a clean replay); a changed patch is not pushed, since
   * the gate on its head could not pass without a review round and an atomic verdict push.
   */
  carryForward?: (headSha: string) => Promise<{ from: string } | null>;
}

export interface LandPrepResult {
  ok: boolean;
  /** True when a lease push was made. */
  pushed: boolean;
  /** True when the rebase changed HEAD. */
  rebased: boolean;
  conflictingFiles: string[];
  /** Mechanically resolved files. */
  resolvedFiles: string[];
  reason?: string;
  /** AISDLC-1595: the rebase changed the patch of a task PR; nothing was pushed, a review round is due. */
  reviewRequired?: boolean;
  /** AISDLC-1595: the earlier verdict head a pushed task-PR rebase carries forward. */
  carriedFrom?: string;
  /** AISDLC-1382: the PR had already merged; nothing was rebased or pushed. */
  alreadyMerged?: { mergeSha: string; prUrl?: string };
}

const SKIP_VAR = /^AI_SDLC_(SKIP_.*|BYPASS_ALL_GATES)$/;

/** Names of hook-skip variables set in `env`. */
export function hookSkipVars(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).filter((k) => SKIP_VAR.test(k) && env[k] !== undefined && env[k] !== '');
}

const fail = (reason: string, extra: Partial<LandPrepResult> = {}): LandPrepResult => ({
  ok: false,
  pushed: false,
  rebased: false,
  conflictingFiles: [],
  resolvedFiles: [],
  reason,
  ...extra,
});

/** Rebase and (optionally) lease push. */
export async function landPrep(opts: LandPrepOptions): Promise<LandPrepResult> {
  const runner = opts.runner ?? defaultRunner;
  const cwd = opts.worktreePath;
  const skips = opts.push === false ? [] : hookSkipVars(opts.env ?? process.env);
  if (skips.length > 0) {
    return fail(`refusing to run with hook-skip variables set (${skips.join(', ')}); unset them`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(opts.branch) || opts.branch.includes('..')) {
    return fail(`malformed branch name '${opts.branch}'`);
  }

  const before = (await runner('git', ['rev-parse', 'HEAD'], { cwd })).stdout.trim();
  const remote = await runner(
    'git',
    ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${opts.branch}`],
    { cwd, allowFailure: true },
  );
  const rebase = await lateRebase({
    worktreePath: cwd,
    runner,
    ...(opts.targetBranch ? { targetBranch: opts.targetBranch } : {}),
  });
  if (!rebase.ok) {
    return fail(rebase.reason ?? 'rebase failed', { conflictingFiles: rebase.conflictingFiles });
  }
  if (rebase.alreadyMerged) {
    return {
      ok: true,
      pushed: false,
      rebased: false,
      conflictingFiles: [],
      resolvedFiles: [],
      alreadyMerged: rebase.alreadyMerged,
    };
  }
  const afterRebase = (await runner('git', ['rev-parse', 'HEAD'], { cwd })).stdout.trim();
  const rebased = afterRebase !== before;
  const base = { rebased, resolvedFiles: rebase.resolvedFiles };
  if (opts.push === false) return { ok: true, pushed: false, conflictingFiles: [], ...base };

  // AISDLC-1595: a task PR head reaches the remote only with its verdict. A clean replay carries
  // the earlier one (checkHeadVerdict accepts `ok-carried`); a changed patch needs the executor's
  // review round and its single atomic branch-plus-verdict push, so nothing is pushed here.
  let carriedFrom: string | undefined;
  if (opts.carryForward && rebased) {
    const carried = await opts.carryForward(afterRebase);
    if (!carried) {
      return {
        ok: true,
        pushed: false,
        conflictingFiles: [],
        ...base,
        reviewRequired: true,
        reason: 'the rebase changed the patch: needs a review round before its one push',
      };
    }
    carriedFrom = carried.from;
  }

  const leaseSha = remote.code === 0 ? remote.stdout.trim() : '';
  if (!leaseSha) {
    return fail(
      `origin/${opts.branch} is unknown locally, so the lease has no expected value`,
      base,
    );
  }
  const push = () =>
    runner(
      'git',
      [
        'push',
        '-u',
        `--force-with-lease=refs/heads/${opts.branch}:${leaseSha}`,
        'origin',
        `HEAD:refs/heads/${opts.branch}`,
      ],
      { cwd, allowFailure: true },
    );
  let result = await push();
  if (result.code !== 0) {
    // A mechanical pre-push fixup (task-move) commits and exits 1 asking for a re-run.
    const head = (await runner('git', ['rev-parse', 'HEAD'], { cwd })).stdout.trim();
    const settled = head !== (rebased ? afterRebase : before);
    if (settled) result = await push();
  }
  if (result.code !== 0) {
    return fail(`git push failed: ${result.stderr.trim() || result.stdout.trim()}`, base);
  }
  return {
    ok: true,
    pushed: true,
    conflictingFiles: [],
    ...base,
    ...(carriedFrom ? { carriedFrom } : {}),
  };
}

// ── Guarded ready flip ───────────────────────────────────────────────────────

export interface FlipOptions {
  prNumber: number;
  worktreePath: string;
  taskId: string;
  runner?: Runner;
}

export interface FlipResult {
  ok: boolean;
  /** The unmet condition, named, when `ok` is false. */
  reason?: string;
}

function readJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/**
 * Split `gh api --paginate` output (one JSON document per page, back to back)
 * into its documents. Returns null when any page fails to parse.
 */
function readPages(text: string): unknown[] | null {
  const docs: unknown[] = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0 && start >= 0) {
        const doc = readJson<unknown>(text.slice(start, i + 1));
        if (doc === null) return null;
        docs.push(doc);
        start = -1;
      }
    }
  }
  return depth === 0 && docs.length > 0 ? docs : null;
}

/**
 * Flip a draft PR to ready, failing closed: CodeQL green on the head, an approved
 * aggregate verdict file, and no outstanding CHANGES_REQUESTED review.
 */
export async function flipReady(opts: FlipOptions): Promise<FlipResult> {
  const runner = opts.runner ?? defaultRunner;
  const cwd = opts.worktreePath;
  const api = (args: string[]) => runner('gh', ['api', ...args], { cwd, allowFailure: true });
  const pull = `repos/:owner/:repo/pulls/${opts.prNumber}`;

  const pr = await api([pull]);
  const prInfo =
    pr.code === 0 ? readJson<{ draft?: boolean; head?: { sha?: string } }>(pr.stdout) : null;
  const sha = prInfo?.head?.sha;
  if (!prInfo || !sha) return { ok: false, reason: `cannot read PR #${opts.prNumber} from GitHub` };

  const verdictFile = join(cwd, '.ai-sdlc', 'verdicts', `${opts.taskId.toLowerCase()}.json`);
  const verdict = existsSync(verdictFile)
    ? readJson<{ approved?: boolean; decision?: string }>(readFileSync(verdictFile, 'utf8'))
    : null;
  if (
    !verdict ||
    verdict.approved !== true ||
    (verdict.decision !== undefined && verdict.decision !== 'APPROVED')
  ) {
    return { ok: false, reason: `verdict not approved (${verdictFile})` };
  }

  const runs = await api([`repos/:owner/:repo/commits/${sha}/check-runs`, '--paginate']);
  const runPages = runs.code === 0 ? readPages(runs.stdout) : null;
  const allRuns = (runPages ?? []).flatMap(
    (p) =>
      (p as { check_runs?: Array<{ name: string; conclusion: string | null }> }).check_runs ?? [],
  );
  const codeql = allRuns.filter((c) => /^codeql/i.test(c.name));
  if (codeql.length === 0 || !codeql.every((c) => c.conclusion === 'success')) {
    return { ok: false, reason: `CodeQL is not green on ${sha.slice(0, 7)}` };
  }

  const rv = await api([`${pull}/reviews`, '--paginate']);
  const rvPages = rv.code === 0 ? readPages(rv.stdout) : null;
  const reviews = rvPages
    ? rvPages.flatMap((p) =>
        Array.isArray(p) ? (p as Array<{ user?: { login?: string }; state: string }>) : [],
      )
    : null;
  if (!reviews) return { ok: false, reason: 'cannot read reviews' };
  const latest = new Map<string, string>();
  for (const r of reviews) {
    if (r.state === 'COMMENTED' || r.state === 'PENDING') continue;
    latest.set(r.user?.login ?? '', r.state);
  }
  if ([...latest.values()].includes('CHANGES_REQUESTED')) {
    return { ok: false, reason: 'a CHANGES_REQUESTED review is outstanding' };
  }

  if (prInfo.draft === false) return { ok: true };
  const patch = await api(['-X', 'PATCH', pull, '-F', 'draft=false']);
  const after = patch.code === 0 ? readJson<{ draft?: boolean }>(patch.stdout) : null;
  if (after?.draft === false) return { ok: true };
  // REST does not always honour `draft`; fall back to the sanctioned ready command.
  const ready = await runner('gh', ['pr', 'ready', String(opts.prNumber)], {
    cwd,
    allowFailure: true,
  });
  return ready.code === 0
    ? { ok: true }
    : { ok: false, reason: `flip failed: ${ready.stderr.trim() || patch.stderr.trim()}` };
}
