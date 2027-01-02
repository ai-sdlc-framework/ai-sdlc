/**
 * Feeds the cost model from the usage ledger and reports, in shadow, where a
 * cost-weighted claim order would differ from the live one (RFC-0062 Phase 2).
 *
 * Nothing is recorded: sizes come from the estimate log, costs from the ledger.
 *
 * @module dispatch/cost-shadow
 */

import { readModelCalls, readPriceHistory, type ModelCallRecord } from '@ai-sdlc/reference';

import { now as clockNow } from '../clock.js';
import { buildDependencyGraph } from '../deps/dependency-graph.js';
import { estimateCost, fitCostModel, type CostSample } from '../estimation/cost-model.js';
import { resolveArtifactsDir } from '../routing/artifacts-dir.js';
import { repoNameFor } from '../usage/attribution.js';
import { repoIdFor, selectByRepo } from '../usage/repo-id.js';
import { loadEstimatedSizes } from '../usage/scorecard-sources.js';
import { deriveUnitWeights, unitsForCall } from '../usage/units.js';
import { loadUsageConfig } from '../usage/usage-config.js';
import { repoRootOfBoard } from './board-dir.js';
import { costRankingShadow } from './board.js';
import type { CostOf } from './ranking.js';

export interface CostShadowOptions {
  artifactsDir?: string;
  usageDir?: string;
  now?: () => Date;
}

/**
 * Median expected cost per task of the repository at `root`. Samples are the
 * completed tasks that have both a size estimate and recorded usage.
 */
export async function loadTaskCosts(root: string, opts: CostShadowOptions = {}): Promise<CostOf> {
  const sizes = loadEstimatedSizes(resolveArtifactsDir(root, opts.artifactsDir));
  const finished = new Set(
    [...buildDependencyGraph({ workDir: root }).nodes]
      .filter(([key, node]) => node.status === 'completed' && sizes.has(key))
      .map(([key]) => key),
  );
  const samples: CostSample[] = [];
  // The ledger is large; read it only when some task can be a sample.
  if (finished.size > 0) {
    const calls: ModelCallRecord[] = [];
    for await (const r of readModelCalls({ scope: 'framework' }, { dir: opts.usageDir })) {
      if (r.taskId && finished.has(r.taskId.toLowerCase())) calls.push(r);
    }
    const now = (opts.now ?? clockNow)().toISOString();
    const config = loadUsageConfig({ dir: opts.usageDir, workDir: root });
    const weights = deriveUnitWeights(
      readPriceHistory({ dir: opts.usageDir }),
      now,
      config.weights,
    );
    const identity = { repoName: repoNameFor(root), repoId: repoIdFor(root) };
    const totals = new Map<string, number>();
    for (const r of selectByRepo(calls, identity).records) {
      const id = r.taskId!.toLowerCase();
      totals.set(id, (totals.get(id) ?? 0) + unitsForCall(r, weights));
    }
    for (const [id, cost] of totals) samples.push({ size: sizes.get(id)!, cost });
  }
  const model = fitCostModel(samples);
  return (taskId) => estimateCost(model, sizes.get(taskId.toLowerCase())).median;
}

/** The shadow line for `cli-dispatch board`; never fails the command. */
export async function costShadowLine(
  boardDir: string,
  opts: CostShadowOptions = {},
): Promise<string | undefined> {
  const root = repoRootOfBoard(boardDir);
  if (!root) return undefined;
  try {
    return await costRankingShadow(boardDir, () => loadTaskCosts(root, opts), opts.now);
  } catch (err) {
    return `cost-ranking: unavailable (${err instanceof Error ? err.message : String(err)})`;
  }
}
