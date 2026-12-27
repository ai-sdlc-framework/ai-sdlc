/**
 * AISDLC-1761 — backfill `fixesPr` on done verdicts written before AISDLC-1717.
 *
 * The chain rule reads `fixesPr` from the done verdict. An older `writeVerdict` never wrote it,
 * so a follower on the same PR waits until that PR merges. The manifest kept beside the verdict
 * still has it, but that alone is not proof: the old version delivered on a PR stacked on the
 * target branch, and until that PR is merged the target branch lacks the work.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { collectVerdicts, patchDoneVerdict, TASK_ID_RE } from '../dispatch/board.js';
import { DONE_MANIFEST_SUFFIX } from '../dispatch/resume.js';
import type { DispatchManifest, DispatchVerdict } from '../dispatch/types.js';
import type { CommandRunner } from './types.js';
import { cachedGh, GH_READ_TTL_MS } from './gh-read-cache.js';

/** True when the verdict's work is on the branch of the manifest's `fixesPr`. */
function workIsOnTarget(
  run: CommandRunner,
  cwd: string,
  prNumber: number,
  manifest: DispatchManifest,
): boolean {
  if (prNumber === manifest.fixesPr) return true;
  if (!manifest.prHeadRef) return false;
  const viewed = cachedGh(
    run,
    `fixes-pr-backfill|${cwd}|${prNumber}`,
    ['pr', 'view', String(prNumber), '--json', 'state,baseRefName'],
    { cwd, events: true },
    GH_READ_TTL_MS,
  );
  if (viewed.status !== 0) return false;
  const pr = JSON.parse(viewed.stdout) as { state?: string; baseRefName?: string };
  return pr.state === 'MERGED' && pr.baseRefName === manifest.prHeadRef;
}

function backfillOne(
  boardDir: string,
  run: CommandRunner,
  cwd: string,
  verdict: DispatchVerdict,
): boolean {
  const { taskId, prNumber } = verdict;
  if (prNumber === undefined || !TASK_ID_RE.test(taskId)) return false;
  const file = path.join(boardDir, 'done', `${taskId}${DONE_MANIFEST_SUFFIX}`);
  const manifest = JSON.parse(readFileSync(file, 'utf-8')) as DispatchManifest;
  const { fixesPr } = manifest;
  if (fixesPr === undefined || !Number.isSafeInteger(fixesPr)) return false;
  if (!workIsOnTarget(run, cwd, prNumber, manifest)) return false;
  return patchDoneVerdict(boardDir, taskId, { fixesPr });
}

/**
 * Add `fixesPr` to every unlanded success verdict that provably delivered onto it. Writes nothing
 * else. Returns the task ids it patched; a task it cannot prove is left for the next pass.
 */
export function backfillFixesPr(boardDir: string, run: CommandRunner, cwd: string): string[] {
  const patched: string[] = [];
  for (const verdict of collectVerdicts(boardDir, { includeFailed: false })) {
    if (verdict.outcome !== 'success' || verdict.landed || verdict.fixesPr !== undefined) continue;
    try {
      if (backfillOne(boardDir, run, cwd, verdict)) patched.push(verdict.taskId);
    } catch {
      /* no manifest, or an unreadable one or GitHub answer: the verdict stays as it is */
    }
  }
  return patched;
}
