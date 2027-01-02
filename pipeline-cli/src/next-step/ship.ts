/**
 * Everything after the reviewers approve (or the iteration cap is hit):
 *
 *   10.5  pre-sign rebase + contentHash oracle (AISDLC-102)
 *   10    task Done + verdicts file + chore commit (signing stays with the hook)
 *   10.6  in-process signing on consumer repos (AISDLC-598)
 *   11    push (hook may sign and ask for one re-push), DRAFT PR (AISDLC-218),
 *         incremental-review marker (AISDLC-142)
 *   12    sibling PRs
 *   13    `gh pr ready` (CI fires once, on the fully signed state), unless someone
 *         converted the PR back to draft (AISDLC-1716)
 *   15    sentinel cleanup
 *
 * A `fixesPr` task is neither rebased nor lease-pushed (AISDLC-1717).
 *
 * Hard rules honoured here: no force-push of any kind, no merge command, the
 * CI-skip tokens are scrubbed from the chore-commit body (AISDLC-88), and a
 * rebase conflict is never auto-resolved.
 *
 * @module next-step/ship
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { reviewsLedgerPath } from '../attestation/reviews-ledger.js';
import { createHash } from 'node:crypto';
import { PUSH_NON_FAST_FORWARD_CAUSE } from '../hierarchy/playbook.js';
import { loadOperationalPolicy } from '../hierarchy/operational.js';
import { isProtectedBranch } from '../hierarchy/lease-policy.js';
import { leasePushPreflight, type LeasePreflight } from '../hierarchy/lease-preflight.js';
import { writeVerdictFile } from '../cli/execute.js';
import { resolveTargetBranch } from '../steps/02-compute-branch.js';
import { decidePrDraft, draftHeldMessage, draftHoldQuery } from '../hierarchy/mark-ready.js';
import { detectDraftPrForBranch } from '../steps/03-setup-worktree.js';
import { tryResolveFile } from '../steps/11-late-rebase.js';
import { findTaskFile, isTaskFileCompleted } from '../steps/01-validate.js';
import { findTaskFileRelative } from '../dor/dispatch-readiness.js';
import {
  buildFinalSummary,
  normalizeAcceptanceCriteriaMet,
  outstandingAcceptanceCriteria,
} from '../steps/10-finalize.js';
import {
  DEFAULT_COMPLETION_SUBJECT,
  buildCommitMessage,
  completionSubject,
  loadCommitSettings,
  sanitizeCiSkipTokens,
  type CommitSettings,
} from '../steps/commit-message.js';
import {
  composeBody,
  composeTitle,
  noteFixedBy,
  notePrAcceptanceCriteria,
  readTitleTemplate,
} from '../steps/11-push-and-pr.js';
import { siblingPrs } from '../steps/12-sibling-prs.js';
import { cleanupTask } from '../steps/13-cleanup.js';
import { ensureWorkspaceBuilt } from '../steps/ensure-workspace-built.js';
import { isUntrustedProcess } from '../decisions/remote-persist.js';
import {
  TRUSTED_MARKER_AUTHOR_ASSOCIATIONS,
  TRUSTED_MARKER_AUTHOR_LOGINS,
  MARKER_PREFIX,
} from '../incremental-review/incremental.js';
import { attachVerdictRecordDraft } from './review-finalize.js';
import { isSlotWaitRefusal, runTrustedPush } from '../runtime/trusted-push.js';
import { VERIFY_SLOT_REFUSED_CAUSE } from '../runtime/verify-slots.js';
import { buildVerdictRefspec } from './verdict-ref-push.js';
import { markTaskDone } from './task-done.js';
import { clearRejectedPush, saveRejectedPush } from './rejected-push.js';
import { refreshClaimHeartbeat } from './session.js';
import type { DoneInstruction, NextStepContext, NextStepState, StopInstruction } from './types.js';

// ── lease-push preflight (AISDLC-798) ────────────────────────────────

/**
 * Evaluate the lease-push hook's own predicate for this task's worktree before the
 * pre-sign rebase, so a push the hook would refuse stops the run before any review
 * or signing is spent.
 */
export function leasePreflightStep(ctx: NextStepContext, state: NextStepState): LeasePreflight {
  // AISDLC-1717: a fix task only ever pushes plainly, so no lease condition applies to it.
  if (state.fixesPr !== undefined) {
    return { status: 'skipped', blocking: false, failing: [], message: 'fix task: no lease push' };
  }
  const dir = ctx.env['CLAUDE_PROJECT_DIR'];
  return leasePushPreflight({
    projectDir: dir && dir.startsWith('/') ? dir : ctx.workDir,
    cwd: state.worktreePath,
    taskId: state.taskId,
    branch: state.branch,
    env: ctx.env,
  });
}

const RUNTIME_UNTRACKED = ['.active-task', '.ai-sdlc/.last-build-sha', '.ai-sdlc/review-state/'];

// ── 10.5 pre-sign rebase ─────────────────────────────────────────────

export type PreSignRebaseResult =
  | { kind: 'skipped'; reason: string }
  | { kind: 'unchanged'; hash: string }
  | { kind: 'changed'; before: string; after: string }
  | {
      kind: 'failed';
      reason: string;
      conflictingFiles?: string[];
      cause?: 'rebase-conflict' | 'dirty-worktree' | 'rebase-failed' | 'ledger-not-staged';
    };

/**
 * Content identity of HEAD against its merge-base with `baseRef`: a hash of the
 * (path, new blob id) pairs the branch changes. The old blob id is left out because
 * it moves with the base; a path the base also touched gets a new blob, so a rebase
 * that merged content changes the hash. Empty when it cannot be computed.
 */
async function contentHash(
  ctx: NextStepContext,
  worktreePath: string,
  baseRef: string,
): Promise<string> {
  const mb = await ctx.runner('git', ['merge-base', baseRef, 'HEAD'], {
    cwd: worktreePath,
    allowFailure: true,
  });
  if (mb.code !== 0 || mb.stdout.trim() === '') return '';
  const diff = await ctx.runner(
    'git',
    ['diff', '--raw', '--no-abbrev', '--no-renames', mb.stdout.trim(), 'HEAD'],
    { cwd: worktreePath, allowFailure: true },
  );
  if (diff.code !== 0) return '';
  const pairs = diff.stdout
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const [meta = '', path = ''] = l.split('\t');
      return `${meta.split(' ')[3] ?? ''} ${path}`;
    });
  return createHash('sha256').update(pairs.join('\n')).digest('hex');
}

/**
 * Rebase onto the latest target branch before signing. Fetch trouble skips the
 * rebase (a flaky network must not block signing); a conflict fails the run, because conflict resolution is the operator's.
 */
export async function preSignRebase(
  ctx: NextStepContext,
  state: NextStepState,
): Promise<PreSignRebaseResult> {
  // AISDLC-1717: a fix task's branch is the target PR's history; it is never rewritten.
  if (state.fixesPr !== undefined) {
    return { kind: 'skipped', reason: `the branch of PR #${state.fixesPr} is not rebased` };
  }
  const wt = state.worktreePath;
  const target = resolveTargetBranch(ctx.workDir);
  const before = await contentHash(ctx, wt, `origin/${target}`);

  const fetch = await ctx.runner('git', ['fetch', 'origin', target], {
    cwd: wt,
    allowFailure: true,
    timeout: 30_000,
  });
  if (fetch.code !== 0) {
    return { kind: 'skipped', reason: `git fetch origin ${target} failed (timeout/network)` };
  }
  const anc = await ctx.runner('git', ['merge-base', '--is-ancestor', `origin/${target}`, 'HEAD'], {
    cwd: wt,
    allowFailure: true,
  });
  if (anc.code === 0) {
    return { kind: 'skipped', reason: `origin/${target} already ancestor of HEAD` };
  }

  // One rebase per run. A non-zero exit is a conflict, never a moved base:
  // under strict=false (AISDLC-727) a PR need not be current with the target,
  // so chasing a moving base buys nothing and a retry would only repeat the
  // same conflict (AISDLC-818).
  const baseBefore = await ctx.runner('git', ['rev-parse', `origin/${target}`], {
    cwd: wt,
    allowFailure: true,
  });
  // The task's review ledger is an untracked/modified file that makes git refuse the
  // rebase; commit it first. A non-empty porcelain means a real change, so no empty
  // commit is made when the ledger equals HEAD (AISDLC-951).
  // Empty root keeps the ledger path worktree-relative; the writer owns the
  // (lowercase) spelling, so it is never rebuilt by hand (AISDLC-1017).
  const owned = [reviewsLedgerPath(state.taskId, '')];
  // AISDLC-1257: step 4 rewrote the task file's status and nothing committed it, so the
  // rebase refused. Commit that edit with the ledger; a clean or already-moved
  // (backlog/completed/) file adds no path and no commit.
  const taskRel = findTaskFileRelative(state.taskId, wt);
  const taskOwned = taskRel?.startsWith('backlog/tasks/') ? taskRel : undefined;
  const stageable = taskOwned && existsSync(join(wt, taskOwned)) ? [...owned, taskOwned] : owned;
  const pending = await ctx.runner('git', ['status', '--porcelain', '--', ...stageable], {
    cwd: wt,
    allowFailure: true,
  });
  if (pending.code === 0 && pending.stdout.trim() !== '') {
    // One add per path: a pathspec that matches nothing (no ledger yet) fails the whole add.
    for (const path of stageable) {
      await ctx.runner('git', ['add', '--', path], { cwd: wt, allowFailure: true });
    }
    const taskOnly =
      taskOwned !== undefined &&
      pending.stdout.includes(taskOwned) &&
      !pending.stdout.includes(owned[0]!);
    const subject = taskOnly
      ? `chore: commit task status (${state.taskId})`
      : `chore: commit review ledger (${state.taskId})`;
    await ctx.runner('git', ['commit', '-m', subject], {
      cwd: wt,
      allowFailure: true,
      timeout: 300_000,
    });
  }
  // AISDLC-967: an ignored ledger makes the add above a silent no-op and the PR
  // would ship without it (the incremental review reads committed ledgers only).
  const ledger = owned[0]!;
  if (existsSync(join(wt, ledger))) {
    const tracked = await ctx.runner('git', ['ls-files', '--error-unmatch', '--', ledger], {
      cwd: wt,
      allowFailure: true,
    });
    if (tracked.code !== 0) {
      const rule = await ctx.runner('git', ['check-ignore', '-v', '--no-index', '--', ledger], {
        cwd: wt,
        allowFailure: true,
      });
      const named = rule.stdout.trim() || '(no ignore rule reported; git add did not stage it)';
      return {
        kind: 'failed',
        reason:
          `Step 10.5 cannot stage the review ledger ${ledger} (ledger-not-staged): ${named}. ` +
          `Remove the ignore rule, then re-run /ai-sdlc execute ${state.taskId}`,
        conflictingFiles: [],
        cause: 'ledger-not-staged',
      };
    }
  }
  // AISDLC-1776: the commit the build output belongs to, read before the rebase moves HEAD.
  const headBefore = await ctx.runner('git', ['rev-parse', 'HEAD'], {
    cwd: wt,
    allowFailure: true,
  });
  let rb = await ctx.runner('git', ['rebase', `origin/${target}`], {
    cwd: wt,
    allowFailure: true,
    timeout: 120_000,
  });
  // AISDLC-1511: reuse the late-rebase mechanical resolvers per conflicted file, then
  // continue the same rebase (still one rebase per run). Bounded by one pass per commit.
  for (let pass = 0; rb.code !== 0 && pass < 50; pass++) {
    const pendingConflicts = await ctx.runner('git', ['diff', '--name-only', '--diff-filter=U'], {
      cwd: wt,
      allowFailure: true,
    });
    const pendingFiles = pendingConflicts.stdout
      .split('\n')
      .map((f) => f.trim())
      .filter((f) => f !== '');
    if (pendingFiles.length === 0 || !pendingFiles.every((f) => tryResolveFile(f, wt))) break;
    for (const f of pendingFiles) {
      await ctx.runner('git', ['add', '--', f], { cwd: wt, allowFailure: true });
    }
    rb = await ctx.runner('git', ['-c', 'core.editor=true', 'rebase', '--continue'], {
      cwd: wt,
      allowFailure: true,
      timeout: 120_000,
    });
  }
  if (rb.code !== 0) {
    const conflicted = await ctx.runner('git', ['diff', '--name-only', '--diff-filter=U'], {
      cwd: wt,
      allowFailure: true,
    });
    const files = conflicted.stdout
      .split('\n')
      .map((f) => f.trim())
      .filter((f) => f !== '');
    await ctx.runner('git', ['rebase', '--abort'], { cwd: wt, allowFailure: true });
    if (files.length === 0) {
      const err = (rb.stderr || rb.stdout).trim();
      const cause = /uncommitted|unstaged|local changes|dirty/i.test(err)
        ? 'dirty-worktree'
        : 'rebase-failed';
      let dirtyNote = '';
      if (cause === 'dirty-worktree') {
        const dirty = await ctx.runner('git', ['status', '--porcelain'], {
          cwd: wt,
          allowFailure: true,
        });
        const lines = dirty.stdout
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l !== '');
        // AISDLC-1257: tracked paths are the cause; untracked runtime files never block
        // a rebase, so they get their own note and other untracked paths are dropped.
        const paths = lines.filter((l) => !l.startsWith('??'));
        const runtime = lines
          .filter((l) => l.startsWith('??'))
          .map((l) => l.slice(2).trim())
          .filter((p) => RUNTIME_UNTRACKED.some((r) => p === r || p.startsWith(r)));
        dirtyNote = paths.length > 0 ? ` Dirty paths: ${paths.join(', ')}.` : '';
        if (runtime.length > 0) {
          dirtyNote += ` Untracked runtime files (add to .gitignore): ${runtime.join(', ')}.`;
        }
      }
      return {
        kind: 'failed',
        reason:
          `Step 10.5 rebase refused (${cause}): ${err || '(no git output)'}.${dirtyNote} ` +
          `Fix in ${wt}, then re-run /ai-sdlc execute ${state.taskId} (${cause})`,
        conflictingFiles: [],
        cause,
      };
    }
    const named = files.join(', ');
    return {
      kind: 'failed',
      reason:
        `Step 10.5 rebase conflict in: ${named}. Resolve by hand: cd ${wt} && ` +
        `git fetch origin ${target} && git rebase origin/${target}; then re-run ` +
        `/ai-sdlc execute ${state.taskId} (rebase-conflict)`,
      conflictingFiles: files,
      cause: 'rebase-conflict',
    };
  }
  if (headBefore.code === 0 && headBefore.stdout.trim() !== '') {
    state.preRebaseSha ??= headBefore.stdout.trim();
  }
  const baseAfter = await ctx.runner('git', ['rev-parse', `origin/${target}`], {
    cwd: wt,
    allowFailure: true,
  });
  if (baseBefore.code === 0 && baseAfter.code === 0 && baseBefore.stdout !== baseAfter.stdout) {
    ctx.logger.progress(
      'step-10.5',
      `origin/${target} moved during the rebase (now ${baseAfter.stdout.trim()}); not an error under strict=false`,
    );
  }
  const after = await contentHash(ctx, wt, `origin/${target}`);
  if (before !== '' && before === after) return { kind: 'unchanged', hash: before };
  return { kind: 'changed', before, after };
}

// ── 10 chore commit ──────────────────────────────────────────────────

export { sanitizeCiSkipTokens };

export function choreCommitMessage(
  taskId: string,
  settings: CommitSettings = { attribution: true, completionSubject: DEFAULT_COMPLETION_SUBJECT },
): string {
  return buildCommitMessage(
    settings,
    completionSubject(taskId, settings),
    `Auto-generated by /ai-sdlc execute. Reviews approved; task lifecycle landed in this PR.\n` +
      `The review verdict is recorded outside the branch (RFC-0061); no attestation file is committed.`,
  );
}

// ── result builders ──────────────────────────────────────────────────

function stop(
  state: NextStepState,
  outcome: StopInstruction['outcome'],
  reason: string,
  extra: { cause?: string } = {},
): StopInstruction {
  return {
    ...extra,
    action: 'stop',
    taskId: state.taskId,
    outcome,
    reason,
    branch: state.branch,
    worktreePath: state.worktreePath,
    prUrl: null,
    developer: state.developer,
    notes: reason,
  };
}

function reviewsSummary(state: NextStepState): DoneInstruction['reviews'] {
  const v = state.verdict;
  if (!v) return null;
  return {
    iterations: state.iteration,
    harnessNote: v.harnessNote,
    verdicts: v.verdicts.map((x) => {
      const findings = { critical: 0, major: 0, minor: 0, suggestion: 0 };
      for (const f of x.findings ?? []) findings[f.severity] = (findings[f.severity] ?? 0) + 1;
      return { agentId: String(x.agentId), harness: x.harness, approved: x.approved, findings };
    }),
  };
}

// ── ship ─────────────────────────────────────────────────────────────

const PUSH_ATTEMPTS = 2;
/** A push that failed for a reason other than a real divergence (hook refusal, auth, network). */
const PUSH_FAILED_CAUSE = 'push-failed';
/** The target PR's branch gained commits; not a mechanical shape, so no playbook rebases it. */
const FIX_TARGET_MOVED_CAUSE = 'fix-target-moved';
/** Above the hook's 30-minute slot wait plus its other gates, so the refusal is reported. */
const PUSH_TIMEOUT_MS = 60 * 60_000;

/**
 * Close the run: mark Done, push, open the DRAFT PR, flip it ready. Returns the
 * terminal instruction (`done` or `stop`); the sentinel is always cleaned up.
 */
export async function shipTask(
  ctx: NextStepContext,
  state: NextStepState,
): Promise<DoneInstruction | StopInstruction> {
  try {
    return await shipInner(ctx, state);
  } finally {
    try {
      await cleanupTask({ taskId: state.taskId, worktreePath: state.worktreePath });
    } catch (err) {
      ctx.logger.warn(`Step 15 sentinel cleanup failed (non-fatal): ${(err as Error).message}`);
    }
  }
}

/**
 * AISDLC-1098: lease-push the pre-sign-rebased head. Honours the trusted push policy
 * (`allowForcePush: never`, protected or malformed branch refuse), pins the lease to the
 * remote-tracking sha held before the fetch, and refuses when the fetch shows the remote
 * moved. Returns null when the fallback does not apply.
 */
async function leasePushOwnRebaseShip(
  ctx: NextStepContext,
  runner: NextStepContext['runner'],
  wt: string,
  branch: string,
  env: NodeJS.ProcessEnv | undefined,
  seenBeforeFetch?: string,
  verdictRefspec?: string | null,
): Promise<Awaited<ReturnType<NextStepContext['runner']>> | null> {
  const policy = loadOperationalPolicy(ctx.workDir, ctx.workDir);
  if (policy.forcePushMode === 'never') return null;
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) ||
    branch.includes('..') ||
    isProtectedBranch(branch, policy.protectedBranches)
  ) {
    return null;
  }
  const ref = `refs/remotes/origin/${branch}`;
  const sha = async (): Promise<string> => {
    const r = await runner('git', ['rev-parse', ref], { cwd: wt, allowFailure: true });
    return r.code === 0 ? r.stdout.trim() : '';
  };
  const recorded = seenBeforeFetch ?? (await sha());
  if (!/^[0-9a-f]{40,64}$/i.test(recorded)) return null;
  const fetched = await runner('git', ['fetch', 'origin', branch], {
    cwd: wt,
    allowFailure: true,
    timeout: 30_000,
  });
  if (fetched.code !== 0 || (await sha()) !== recorded) return null;
  return runTrustedPush(
    runner,
    { mainCheckout: ctx.workDir, worktree: wt },
    [
      'push',
      '-u',
      ...(verdictRefspec ? ['--atomic'] : []),
      `--force-with-lease=refs/heads/${branch}:${recorded}`,
      'origin',
      `HEAD:refs/heads/${branch}`,
      ...(verdictRefspec ? [verdictRefspec] : []),
    ],
    { allowFailure: true, timeout: PUSH_TIMEOUT_MS, env },
  );
}
async function shipInner(
  ctx: NextStepContext,
  state: NextStepState,
): Promise<DoneInstruction | StopInstruction> {
  const { runner } = ctx;
  const wt = state.worktreePath;
  const developer = state.developer;
  const verdict = state.verdict;
  if (!developer || !verdict)
    return stop(state, 'aborted', 'ship called before a developer pass and a review verdict exist');

  // Missing acceptance evidence keeps the task open and routes through the
  // existing human-attention path. An APPROVED verdict never auto-fills it.
  const alreadyCompleted = isTaskFileCompleted(state.taskId, wt);
  const acceptanceCriteriaCheck = normalizeAcceptanceCriteriaMet(
    state.task,
    developer.acceptanceCriteriaMet,
  );
  const outstandingCriteria =
    verdict.decision === 'APPROVED' && !alreadyCompleted
      ? outstandingAcceptanceCriteria(state.task, acceptanceCriteriaCheck)
      : [];
  if (outstandingCriteria.length > 0) state.needsHumanAttention = true;
  const needsHuman = state.needsHumanAttention;

  const pushEnv = {
    AI_SDLC_ITERATION_COUNT: String(state.iteration),
    AI_SDLC_HARNESS_NOTE: verdict.harnessNote,
  };
  // AISDLC-1365: read once; the task file's summary carries the marker only when Step 11b opens the PR.
  // AISDLC-1717: a fix task's PR is the target, known without asking.
  const fixesPr = state.fixesPr;
  const priorPr = needsHuman
    ? null
    : fixesPr !== undefined
      ? { prNumber: fixesPr }
      : await detectDraftPrForBranch(runner, wt, state.branch);
  const referenceFilesUpdated: string[] = [];
  if (!needsHuman) {
    const { finalSummary } = buildFinalSummary({
      prOpenedByPipeline: !priorPr,
      taskId: state.taskId,
      workDir: ctx.workDir,
      worktreePath: wt,
      task: state.task,
      developerReturn: developer,
      verdict,
      iterations: state.iteration,
    });
    let choreMessage: string;
    try {
      choreMessage = choreCommitMessage(state.taskId, loadCommitSettings(ctx.workDir));
    } catch (err) {
      return stop(state, 'aborted', `Step 10: ${(err as Error).message}`);
    }
    const taskFile = findTaskFile(state.taskId, wt);
    if (taskFile) {
      markTaskDone(taskFile, { acceptanceCriteriaCheck, finalSummary }, referenceFilesUpdated);
    } else if (!ctx.exists(join(wt, 'backlog', 'completed'))) {
      return stop(
        state,
        'aborted',
        `Step 10: cannot locate task file for ${state.taskId} under ${wt}`,
      );
    }
    writeVerdictFile({
      taskId: state.taskId,
      worktreePath: wt,
      iteration: state.iteration,
      verdict,
    });

    await runner('git', ['add', 'backlog/tasks', 'backlog/completed'], {
      cwd: wt,
      allowFailure: true,
    });
    const staged = await runner('git', ['diff', '--cached', '--quiet'], {
      cwd: wt,
      allowFailure: true,
    });
    // Exit 0 means nothing staged (task file was pre-moved): skip the commit.
    const commit =
      staged.code === 0
        ? { code: 0, stdout: '', stderr: '' }
        : await runner('git', ['commit', '-m', choreMessage], {
            cwd: wt,
            allowFailure: true,
            timeout: 300_000,
          });
    if (commit.code !== 0) {
      return stop(
        state,
        'aborted',
        `Step 10 chore commit failed: ${(commit.stderr || commit.stdout).trim()}`,
      );
    }
  }

  // AISDLC-1776: the pre-sign rebase does not build, so the push check would read the output of
  // the old sources. An untrusted run never builds on the host (AISDLC-1278).
  if (state.preRebaseSha && !isUntrustedProcess() && ctx.exists(join(wt, 'node_modules'))) {
    const built = await ensureWorkspaceBuilt(wt, { runner, changedSince: state.preRebaseSha });
    if (!built.ok) return stop(state, 'aborted', `Step 11: ${built.reason}`);
  }

  // Step 11a — push. RFC-0061 Phase 2: no signing and no envelope check; the push fails for git
  // reasons only, and the verdict ref rides the same atomic push.
  let pushRc = 1;
  let slotRefused = false;
  let pushErr = '';
  let diverged = false;
  // Read once, before any push or fetch of this run: a ref created by our own fetch was never
  // seen by the developer pass, so '' (no lease) is the answer when it did not exist.
  const seenRef = await runner('git', ['rev-parse', `refs/remotes/origin/${state.branch}`], {
    cwd: wt,
    allowFailure: true,
  });
  // AISDLC-1788: a conflict round pins the head read at Step 3, so a fetch made during the
  // developer round cannot move the lease past a foreign push.
  const seenBeforeFetch = state.leaseHead ?? (seenRef.code === 0 ? seenRef.stdout.trim() : '');
  const verdictNotes: string[] = [];
  // AISDLC-1193: every approved push carries a verdict ref. Resumed, re-entered and no-reviewer
  // rounds never passed through finalizeReview, so build the draft here when it is missing.
  if (!needsHuman && verdict.approved && !verdict.verdictRecordDraft) {
    await attachVerdictRecordDraft(ctx, state, verdict);
  }
  // AISDLC-1777: if this push does not land, the next run retries it without a new round.
  await saveRejectedPush(ctx, state, seenBeforeFetch);
  // AISDLC-1197: the verdict record names the PR when it already exists (resumed rounds).
  for (let attempt = 0; attempt < PUSH_ATTEMPTS; attempt += 1) {
    // RFC-0061: branch and verdict ref in one atomic push (built per attempt: a pre-push fixup
    // can change the head).
    // AISDLC-1270: a record names its PR and PR 0 is no record, so with no PR yet the ref is
    // deferred and pushed right after `gh pr create` (Step 11b) once the number is known.
    const verdictRef =
      needsHuman || !priorPr
        ? { refspec: null }
        : await buildVerdictRefspec(
            runner,
            wt,
            verdict.verdictRecordDraft,
            `origin/${resolveTargetBranch(ctx.workDir)}`,
            undefined,
            priorPr.prNumber,
          );
    if ('note' in verdictRef && verdictRef.note) verdictNotes.push(verdictRef.note);
    const pushArgs = verdictRef.refspec
      ? ['push', '-u', '--atomic', 'origin', state.branch, verdictRef.refspec]
      : ['push', '-u', 'origin', state.branch];
    const push = await runTrustedPush(
      runner,
      { mainCheckout: ctx.workDir, worktree: wt },
      pushArgs,
      { allowFailure: true, timeout: PUSH_TIMEOUT_MS, env: pushEnv },
    );
    pushRc = push.code;
    pushErr = (push.stderr || push.stdout).trim();
    if (pushRc === 0) break;
    // AISDLC-1846: the retry limit is reached; another attempt would only wait again.
    slotRefused = isSlotWaitRefusal(push);
    if (slotRefused) break;
    // AISDLC-1717: nobody but this run may be overwritten on the target PR's branch, so a fix
    // task stops here; it never takes the lease fallback below.
    if (fixesPr !== undefined && /non-fast-forward|fetch first/i.test(pushErr)) {
      return stop(
        state,
        'aborted',
        `push to '${state.branch}', the head branch of PR #${fixesPr}, was refused as ` +
          `non-fast-forward: it holds commits this run does not. Nothing was overwritten. ` +
          `Keep the branch (PR #${fixesPr} is open on it); rebase this task's commits in ${wt} ` +
          `onto origin/${state.branch}, then run the task again`,
        { cause: FIX_TARGET_MOVED_CAUSE },
      );
    }
    if (/non-fast-forward/i.test(pushErr)) {
      // AISDLC-1164: only git's own non-fast-forward line, confirmed by a fetch showing the
      // remote tip is not an ancestor of HEAD, is a divergence. A remote that is an ancestor
      // means the refusal came from elsewhere (a hook); push plainly again, no lease.
      const fetched = await runner('git', ['fetch', 'origin', state.branch], {
        cwd: wt,
        allowFailure: true,
        timeout: 30_000,
      });
      // A failed fetch leaves the remote state unknown: report push-failed, not a divergence.
      if (fetched.code !== 0) break;
      const isAncestor =
        (
          await runner(
            'git',
            ['merge-base', '--is-ancestor', `refs/remotes/origin/${state.branch}`, 'HEAD'],
            { cwd: wt, allowFailure: true },
          )
        ).code === 0;
      if (isAncestor) continue;
      diverged = true;
      // AISDLC-1098: step 10.5 rebased a branch whose developer pass had already
      // force-pushed, so local and remote diverge. Push what we rebased with one
      // policy-checked lease push pinned to the remote tip this run last saw; a
      // remote that moved since (a foreign push) keeps the abort.
      const lease = await leasePushOwnRebaseShip(
        ctx,
        runner,
        wt,
        state.branch,
        pushEnv,
        seenBeforeFetch,
        verdictRef.refspec,
      );
      if (!verdictRef.refspec && !needsHuman && priorPr) {
        verdictNotes.push(
          'verdict ref not pushed on the lease fallback push: no verdict refspec could be built',
        );
      }
      if (lease) {
        pushRc = lease.code;
        pushErr = (lease.stderr || lease.stdout).trim();
        if (pushRc === 0) break;
        diverged = /non-fast-forward|stale info/i.test(pushErr);
      }
    }
  }
  if (pushRc !== 0) {
    const lastLines = pushErr.split('\n').slice(-12).join('\n');
    return stop(
      state,
      'aborted',
      diverged
        ? `non-fast-forward push to '${state.branch}'; cleanup is to delete the remote branch and rerun, but that is destructive, confirm with the operator first (no force-push is attempted)`
        : slotRefused
          ? `push to '${state.branch}' refused for a verify-slot wait; git output:\n${lastLines}`
          : `push to '${state.branch}' failed after ${PUSH_ATTEMPTS} attempts (last exit ${pushRc}); git output:\n${lastLines}`,
      {
        cause: diverged
          ? PUSH_NON_FAST_FORWARD_CAUSE
          : slotRefused
            ? VERIFY_SLOT_REFUSED_CAUSE
            : PUSH_FAILED_CAUSE,
      },
    );
  }

  clearRejectedPush(ctx, state);

  // Step 11b — DRAFT PR (CI must not fire until Step 13).
  const existing =
    fixesPr !== undefined ? null : await detectDraftPrForBranch(runner, wt, state.branch);
  let prUrl: string | null = existing?.prUrl || null;
  let prNumber: number | null = existing?.prNumber ?? null;
  const notes: string[] = [...new Set(verdictNotes)];
  if (referenceFilesUpdated.length > 0) {
    notes.push(`updated task references in: ${referenceFilesUpdated.join(', ')}`);
  }
  if (outstandingCriteria.length > 0) {
    notes.push(`unresolved acceptance criteria: #${outstandingCriteria.join(', #')}`);
  }
  if (fixesPr !== undefined) {
    // AISDLC-1717: the push landed on the target PR; no PR is created.
    const fixed = await noteFixedBy(
      {
        fixesPr,
        taskId: state.taskId,
        worktreePath: wt,
        logger: ctx.logger,
        needsHumanAttention: needsHuman,
        ...(outstandingCriteria.length > 0
          ? { outstandingAcceptanceCriteria: outstandingCriteria }
          : {}),
      },
      runner,
    );
    prUrl = fixed.prUrl;
    prNumber = fixesPr;
    notes.push(fixed.reason ?? `pushed to PR #${fixesPr}; its draft state is left as it was`);
  } else if (existing) {
    notes.push(`reused open PR #${existing.prNumber} for ${state.branch} (already opened)`);
    if (outstandingCriteria.length > 0) {
      const flagged = await notePrAcceptanceCriteria(
        {
          prNumber: existing.prNumber,
          worktreePath: wt,
          logger: ctx.logger,
          outstandingAcceptanceCriteria: outstandingCriteria,
        },
        runner,
      );
      if (!flagged.ok) {
        notes.push(
          `could not flag existing PR #${existing.prNumber} with unresolved acceptance criteria: ${flagged.reason}`,
        );
      }
    }
  } else {
    const template = readTitleTemplate(ctx.workDir, ctx.logger);
    const title = composeTitle(template, state.taskId, state.task.title, needsHuman);
    let body = composeBody({
      taskId: state.taskId,
      workDir: ctx.workDir,
      worktreePath: wt,
      branch: state.branch,
      task: state.task,
      developerReturn: developer,
      verdict,
      needsHumanAttention: needsHuman,
      ...(outstandingCriteria.length > 0
        ? { outstandingAcceptanceCriteria: outstandingCriteria }
        : {}),
      prOpenedByPipeline: true,
    });
    const footer = `\nReferences ${state.taskId}\n`;
    const line = state.classifierLine ? `\n${state.classifierLine}\n` : '';
    body = body.endsWith(footer) ? body.slice(0, -footer.length) + line + footer : body + line;
    const prDecision = decidePrDraft(
      ctx.workDir,
      loadOperationalPolicy(ctx.workDir, ctx.workDir).openTaskPrsReady,
    );
    ctx.logger.info(prDecision.reason);
    const create = await runner(
      'gh',
      [
        'pr',
        'create',
        ...(prDecision.draft ? ['--draft'] : []),
        '--title',
        title,
        '--body',
        body,
        '--base',
        resolveTargetBranch(ctx.workDir),
        '--head',
        state.branch,
      ],
      { cwd: wt, allowFailure: true },
    );
    if (create.code !== 0) {
      return stop(
        state,
        'aborted',
        `gh pr create failed: ${(create.stderr || create.stdout).trim()}`,
      );
    }
    prUrl = create.stdout.trim().split('\n').pop()?.trim() || null;
    const m = prUrl ? /\/pull\/(\d+)/.exec(prUrl) : null;
    prNumber = m ? Number(m[1]) : null;
  }

  // AISDLC-1270: the deferred verdict ref (no PR existed at Step 11a) goes out now, naming the PR.
  if (!needsHuman && !priorPr && prNumber !== null) {
    const late = await buildVerdictRefspec(
      runner,
      wt,
      verdict.verdictRecordDraft,
      `origin/${resolveTargetBranch(ctx.workDir)}`,
      undefined,
      prNumber,
    );
    if (late.note) notes.push(late.note);
    if (late.refspec) {
      const lp = await runTrustedPush(
        runner,
        { mainCheckout: ctx.workDir, worktree: wt },
        ['push', 'origin', late.refspec],
        { allowFailure: true, timeout: PUSH_TIMEOUT_MS, env: pushEnv },
      );
      if (lp.code !== 0) {
        notes.push(
          `verdict ref not pushed after PR creation: ${(lp.stderr || lp.stdout).trim().split('\n').pop()}`,
        );
      }
    }
  }

  // Step 11c — incremental-review marker, only ever bound to an APPROVED state.
  if (!needsHuman && prNumber !== null && state.review?.incremental.contentHash) {
    await upsertReviewMarker(ctx, state, prNumber, notes);
  }

  // Step 12 — sibling PRs (a failure here never rolls back the main PR).
  let siblingPrUrls: string[] = [];
  if (prUrl) {
    try {
      const sibs = await siblingPrs({
        taskId: state.taskId,
        workDir: ctx.workDir,
        task: state.task,
        developerReturn: developer,
        mainPrUrl: prUrl,
        runner,
      });
      siblingPrUrls = sibs.prs.map((p) => p.prUrl).filter((u): u is string => !!u);
      for (const p of sibs.prs)
        if (!p.prUrl) notes.push(`sibling PR for ${p.repo} not created: ${p.reason ?? 'unknown'}`);
    } catch (err) {
      notes.push(`sibling PR step failed (main PR unaffected): ${(err as Error).message}`);
    }
  }

  // Step 13 — flip draft to ready (CI fires exactly once). Non-fatal.
  // A fix task never flips its target PR: a draft stays a draft (AISDLC-1717).
  if (!needsHuman && prNumber !== null && fixesPr === undefined) {
    await flipReady(ctx, prNumber, notes);
  }
  refreshClaimHeartbeat(ctx, state.taskIdLower, 'done');

  return {
    action: 'done',
    taskId: state.taskId,
    branch: state.branch,
    worktreePath: wt,
    outcome: needsHuman ? 'needs-human-attention' : 'approved',
    prUrl,
    siblingPrUrls,
    iterations: state.iteration,
    developer,
    reviews: reviewsSummary(state),
    ...(notes.length > 0 ? { notes: notes.join('; ') } : {}),
  };
}

/**
 * Step 13. A conversion to draft is a person's stop, so it is never undone (AISDLC-1716); an
 * unreadable timeline also leaves the draft, and the reconciler decides on a later pass.
 */
async function flipReady(ctx: NextStepContext, prNumber: number, notes: string[]): Promise<void> {
  const opts = { cwd: ctx.workDir, allowFailure: true };
  const query = draftHoldQuery(prNumber);
  const timeline = await ctx.runner('gh', query.args, opts);
  const heldBy = query.read(timeline.code, timeline.stdout);
  if (heldBy === null) {
    notes.push(
      `PR #${prNumber} not flipped ready: its draft timeline could not be read; the reconciler decides on a later pass`,
    );
    return;
  }
  if (heldBy !== undefined) {
    notes.push(`PR #${prNumber} stays a draft, ${draftHeldMessage(heldBy, prNumber)}`);
    return;
  }
  const ready = await ctx.runner('gh', ['pr', 'ready', String(prNumber)], opts);
  if (ready.code !== 0) {
    notes.push(
      `gh pr ready failed (flip it manually): ${(ready.stderr || ready.stdout).trim() || 'unknown error'}`,
    );
  }
}

/**
 * Upsert the `last-reviewed-contenthash` marker comment. Best effort: a failure
 * only forces the next push back through a full review, never a safety loss.
 */
async function upsertReviewMarker(
  ctx: NextStepContext,
  state: NextStepState,
  prNumber: number,
  notes: string[],
): Promise<void> {
  const { runner } = ctx;
  const head = (
    await runner('git', ['rev-parse', 'HEAD'], { cwd: state.worktreePath, allowFailure: true })
  ).stdout.trim();
  const fmt = await runner(
    'node',
    [
      join(ctx.cliBinDir, 'cli-incremental-decide.mjs'),
      'format-marker',
      '--content-hash',
      state.review!.incremental.contentHash,
      '--reviewed-sha',
      head,
    ],
    { cwd: ctx.workDir, allowFailure: true },
  );
  if (fmt.code !== 0) {
    notes.push('review marker not written (format-marker failed; next push re-reviews in full)');
    return;
  }
  const commentBody =
    `## AI-SDLC: incremental review state\n\n` +
    `_Auto-managed by \`/ai-sdlc execute\`. Editing this comment will break incremental review for this PR until the next full review re-creates it._\n\n` +
    `${fmt.stdout.trim()}\n`;

  // Only a trusted author's comment may be updated or trusted (AISDLC-142 round 2).
  const list = await runner(
    'gh',
    ['api', `repos/{owner}/{repo}/issues/${prNumber}/comments`, '--paginate'],
    { cwd: ctx.workDir, allowFailure: true },
  );
  let existingId: number | null = null;
  if (list.code === 0) {
    try {
      const comments = JSON.parse(list.stdout || '[]') as Array<{
        id: number;
        body?: string;
        user?: { login?: string };
        author_association?: string;
      }>;
      for (const c of comments) {
        const trusted =
          TRUSTED_MARKER_AUTHOR_LOGINS.has(c.user?.login ?? '') ||
          TRUSTED_MARKER_AUTHOR_ASSOCIATIONS.has(c.author_association ?? '');
        if (trusted && (c.body ?? '').includes(MARKER_PREFIX)) existingId = c.id;
      }
    } catch {
      // fall through to create
    }
  }
  const write =
    existingId !== null
      ? await runner(
          'gh',
          [
            'api',
            `repos/{owner}/{repo}/issues/comments/${existingId}`,
            '-X',
            'PATCH',
            '-f',
            `body=${commentBody}`,
          ],
          { cwd: ctx.workDir, allowFailure: true },
        )
      : await runner('gh', ['pr', 'comment', String(prNumber), '--body', commentBody], {
          cwd: ctx.workDir,
          allowFailure: true,
        });
  if (write.code !== 0)
    notes.push('review marker write failed (non-fatal; next push re-creates it)');
}
