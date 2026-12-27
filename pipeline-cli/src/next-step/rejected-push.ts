/**
 * A rejected push is retried without a developer or review round (AISDLC-1777).
 *
 * Step 11 records the approved round before it pushes and removes the record when the push
 * lands. A later run whose branch content still matches that head, by the clean-replay rule the
 * verdict record uses, goes straight to the push step. The record lives in the artifacts
 * directory of the main checkout, outside the worktree a developer writes to.
 *
 * @module next-step/rejected-push
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cleanReplayCarriesForward, type ReplaySubject } from '../attestation/clean-replay.js';
import { defaultArtifactsDir, resolveProjectRoot } from '../routing/artifacts-dir.js';
import { resolveTargetBranch } from '../steps/02-compute-branch.js';
import type { AggregatedVerdict, DeveloperReturn } from '../types.js';
import type { NextStepContext, NextStepState, ReviewRoundState } from './types.js';

type Ctx = Pick<NextStepContext, 'workDir' | 'runner'> & Partial<Pick<NextStepContext, 'env'>>;

/** The approved round whose push did not land. */
export interface RejectedPush extends ReplaySubject {
  schemaVersion: 1;
  taskId: string;
  developer: DeveloperReturn;
  verdict: AggregatedVerdict;
  review: ReviewRoundState | null;
  iteration: number;
  reviewRound: number;
  classifierLine: string;
  preRebaseSha?: string;
  /**
   * The remote branch head the first push saw, '' when there was none. The retry's lease stays
   * pinned to it: its own Step 3 fetch would otherwise read a foreign push as already seen.
   */
  remoteHead: string;
}

const SHA = /^[0-9a-f]{40,64}$/;

export function rejectedPushFile(ctx: Ctx, worktree: string, taskId: string): string {
  const artifactsDir = ctx.env?.ARTIFACTS_DIR || defaultArtifactsDir(resolveProjectRoot(worktree));
  return join(artifactsDir, 'rejected-push', `${taskId.toLowerCase()}.json`);
}

/** HEAD and its merge-base with the target branch; null when either is unreadable. */
async function subjectOf(ctx: Ctx, worktree: string): Promise<ReplaySubject | null> {
  const sha = async (args: string[]): Promise<string> => {
    const r = await ctx.runner('git', args, { cwd: worktree, allowFailure: true });
    return r.code === 0 ? r.stdout.trim() : '';
  };
  const headSha = await sha(['rev-parse', 'HEAD']);
  const baseSha = await sha(['merge-base', `origin/${resolveTargetBranch(ctx.workDir)}`, 'HEAD']);
  return SHA.test(headSha) && SHA.test(baseSha) ? { headSha, baseSha } : null;
}

/**
 * Called before the push. Never throws: without a record the next run is a full round. A round
 * that is not approved drops any earlier record.
 */
export async function saveRejectedPush(
  ctx: NextStepContext,
  state: NextStepState,
  remoteHead: string,
): Promise<void> {
  const { developer, verdict } = state;
  if (state.needsHumanAttention || !developer || !verdict?.approved) {
    clearRejectedPush(ctx, state);
    return;
  }
  try {
    const subject = await subjectOf(ctx, state.worktreePath);
    if (!subject) return;
    const record: RejectedPush = {
      schemaVersion: 1,
      taskId: state.taskId,
      ...subject,
      developer,
      verdict,
      review: state.review,
      iteration: state.iteration,
      reviewRound: state.reviewRound,
      classifierLine: state.classifierLine,
      remoteHead,
      ...(state.preRebaseSha ? { preRebaseSha: state.preRebaseSha } : {}),
    };
    const file = rejectedPushFile(ctx, state.worktreePath, state.taskId);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(record, null, 2) + '\n', 'utf8');
  } catch (err) {
    ctx.logger.warn(`rejected-push record not written (non-fatal): ${(err as Error).message}`);
  }
}

/** Called once the push landed, or when the round to be pushed is not an approved one. */
export function clearRejectedPush(ctx: NextStepContext, state: NextStepState): void {
  try {
    rmSync(rejectedPushFile(ctx, state.worktreePath, state.taskId), { force: true });
  } catch {
    // a stale record still has to match the branch content to be used
  }
}

/**
 * The record of `taskId` when the worktree's content is still what was approved. Null on any
 * doubt: no record, another task's, unreadable git, or changed content.
 */
export async function matchRejectedPush(
  ctx: Ctx,
  worktree: string,
  taskId: string,
): Promise<RejectedPush | null> {
  try {
    const record = JSON.parse(
      readFileSync(rejectedPushFile(ctx, worktree, taskId), 'utf8'),
    ) as RejectedPush;
    if (
      record.schemaVersion !== 1 ||
      record.taskId.toLowerCase() !== taskId.toLowerCase() ||
      record.verdict.approved !== true ||
      typeof record.remoteHead !== 'string' ||
      !SHA.test(record.headSha) ||
      !SHA.test(record.baseSha)
    ) {
      return null;
    }
    const subject = await subjectOf(ctx, worktree);
    if (!subject) return null;
    // The same commit needs no replay (and no git 2.40).
    if (subject.headSha === record.headSha) return record;
    return (await cleanReplayCarriesForward(ctx.runner, worktree, record, subject)) ? record : null;
  } catch {
    return null;
  }
}

/** Put the approved round back into a fresh run's state, so it continues at the push step. */
export function restoreRejectedPush(state: NextStepState, record: RejectedPush): void {
  state.developer = record.developer;
  state.verdict = record.verdict;
  state.review = record.review;
  state.iteration = record.iteration;
  state.reviewRound = record.reviewRound;
  state.classifierLine = record.classifierLine;
  state.leaseHead = record.remoteHead;
  if (record.preRebaseSha) state.preRebaseSha = record.preRebaseSha;
}
