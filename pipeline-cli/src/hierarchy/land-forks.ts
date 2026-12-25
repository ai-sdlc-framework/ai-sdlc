/**
 * The reconciler's fork pass (AISDLC-1758). Every open, non-draft fork PR goes through
 * `runForkMerge`, which merges it only when a maintainer approved its current head and the gate is
 * green. One that waits for that approval is reported to the planner once per head.
 */

import { defaultBacklogAuditWriter, resolveTargetRepo } from '../governance/merge-if-eligible.js';
import { runForkMerge } from '../governance/fork-merge.js';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { firstRoute } from './reconcile.js';

export const FORK_AWAITS_APPROVAL =
  'a fork PR waits for an approval of its current head by a mergeAuthors account';

export interface ForkPr {
  number: number;
  headSha?: string;
  isDraft?: boolean;
}

export interface ForkOutcome {
  merged: boolean;
  awaitingApproval?: boolean;
  reason: string;
}

export type ForkLander = (pr: number) => Promise<ForkOutcome>;

export async function landForkPrs(deps: {
  boardDir: string;
  prs: readonly ForkPr[];
  land: ForkLander;
  notifyPlanner?: (text: string) => void;
}): Promise<{ pr: number; merged: boolean; reason: string }[]> {
  const report: { pr: number; merged: boolean; reason: string }[] = [];
  for (const pr of deps.prs) {
    if (pr.isDraft) continue;
    let outcome: ForkOutcome;
    try {
      outcome = await deps.land(pr.number);
    } catch (err) {
      outcome = { merged: false, reason: err instanceof Error ? err.message : String(err) };
    }
    if (outcome.awaitingApproval) {
      firstRoute(deps.boardDir, pr.number, pr.headSha, FORK_AWAITS_APPROVAL, deps.notifyPlanner);
    }
    report.push({ pr: pr.number, merged: outcome.merged, reason: outcome.reason });
  }
  return report;
}

/** The production lander: `runForkMerge` against the target repo's `main`, read through GitHub. */
export function createForkLander(opts: { repoRoot: string; runner?: Runner }): ForkLander {
  const runner = opts.runner ?? defaultRunner;
  return async (pr) => {
    const target = await resolveTargetRepo({ runner, cwd: opts.repoRoot });
    if (target.slug === null) return { merged: false, reason: target.reason };
    const r = await runForkMerge({
      prNumber: pr,
      repoSlug: target.slug,
      runner,
      cwd: opts.repoRoot,
      mergeMethod: 'squash',
      auditWriter: defaultBacklogAuditWriter(),
    });
    return {
      merged: r.merged,
      ...(r.awaitingApproval ? { awaitingApproval: true } : {}),
      reason: r.eligibility.reason,
    };
  };
}
