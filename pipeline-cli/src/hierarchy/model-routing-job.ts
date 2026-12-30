/**
 * The model routing tick job (RFC-0050 A6 and B5).
 *
 * Runs the daily price refresh, the automatic routing revert and the weekly
 * routing proposal in one detached `tick-job` child. Each of the three limits
 * its own rate and never throws, so a failing price source leaves the tick green
 * and only marks `pricing.feed` degraded.
 *
 * @module hierarchy/model-routing-job
 */

import { reportCapabilityOutcome } from '@ai-sdlc/reference';
import { nextDecisionIdDurable } from '../decisions/remote-persist.js';
import {
  runDailyPriceRefresh,
  type DailyPriceRefreshOptions,
} from '../orchestrator/price-refresh.js';
import { runWeeklyRoutingProposal } from '../orchestrator/routing-proposal.js';
import { runRoutingReverts, type RoutingRevertOptions } from '../orchestrator/routing-revert.js';
import { resolveArtifactsDir, resolveProjectRoot } from '../routing/artifacts-dir.js';
import type { RouteDeps } from '../usage/route-commands.js';
import { persistBoardDecisionLog } from './decision-sync.js';
import type { EventEmitter, HierarchyEvent } from './emit.js';

/** Test replacements for the collaborators of the three steps. */
export interface ModelRoutingJobOverrides {
  priceRefresh?: Partial<DailyPriceRefreshOptions>;
  routingDeps?: Partial<RouteDeps>;
  collectEvidence?: RoutingRevertOptions['collectEvidence'];
}

export interface ModelRoutingJobOptions {
  repoRoot: string;
  boardDir: string;
  emit: EventEmitter;
  now: () => Date;
  warn: (message: string) => void;
  overrides?: ModelRoutingJobOverrides;
}

export async function runModelRoutingJob(o: ModelRoutingJobOptions): Promise<void> {
  // The directory `resolveModel` reads: the project root's, also from a worktree.
  const artifactsDir = resolveArtifactsDir(resolveProjectRoot(o.repoRoot));
  const emit = (event: object): void => o.emit(event as HierarchyEvent);
  const routingDeps: Partial<RouteDeps> = {
    newDecisionId: () => nextDecisionIdDurable({ workDir: o.repoRoot }),
    ...o.overrides?.routingDeps,
  };

  await runDailyPriceRefresh({
    now: o.now,
    emit,
    onCapability: (outcome, reason) =>
      reportCapabilityOutcome('pricing.feed', outcome, { reason, artifactsDir }),
    ...o.overrides?.priceRefresh,
  });
  const reverts = await runRoutingReverts({
    workDir: o.repoRoot,
    artifactsDir,
    now: o.now,
    emit,
    warn: o.warn,
    deps: routingDeps,
    ...(o.overrides?.collectEvidence ? { collectEvidence: o.overrides.collectEvidence } : {}),
  });
  const proposal = await runWeeklyRoutingProposal({
    workDir: o.repoRoot,
    artifactsDir,
    now: o.now,
    warn: o.warn,
    deps: routingDeps,
  });

  // A Decision filed here has to reach main like every other one the tick files.
  const filed =
    (typeof reverts === 'object' && reverts.applied.some((a) => a.decisionId)) ||
    (typeof proposal === 'object' && proposal.outcome === 'filed');
  if (filed) persistBoardDecisionLog({ workDir: o.repoRoot, boardDir: o.boardDir });
}
