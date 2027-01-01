/**
 * Statistical soul drift per soul (RFC-0028 §7.2 rule 2).
 *
 * Joins the two existing detectors over `did_scoring_events`: the cold-start
 * rule of `evaluateStatisticalDrift` (30 days of samples) and the three
 * sustained breaching windows of `detectSoulDrift`. A soul is one DID name;
 * its SA-1 and SA-2 findings compose into at most one decision request. The
 * caller files the request; nothing here writes.
 */

import { now as clockNow } from '../clock.js';
import type { StateStore } from '../state/store.js';
import type { SaDimension } from '../state/types.js';
import {
  composeDrift,
  evaluateStatisticalDrift,
  type DriftDecisionRequest,
  type StatisticalDriftResult,
} from '../substrate/drift-composition.js';
import {
  DEFAULT_WINDOW_DAYS,
  detectSoulDrift,
  parseScoringTimestamp,
  selectDriftSamples,
} from './drift-monitor.js';

const DIMENSIONS: readonly SaDimension[] = ['SA-1', 'SA-2'];
const SAMPLE_LIMIT = 100_000;
const WINDOW_MS = DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export interface SoulDriftStatus {
  soulId: string;
  status: StatisticalDriftResult['status'];
  drifted: boolean;
  reason: string;
}

export interface SoulDriftEvaluation {
  statuses: SoulDriftStatus[];
  /** At most one per drifted soul. */
  requests: Array<{ soulId: string; request: DriftDecisionRequest }>;
}

export function evaluateSoulDrift(
  stateStore: StateStore,
  opts: { soulId?: string; now?: Date } = {},
): SoulDriftEvaluation {
  const at = opts.now ?? clockNow();
  const soulIds = new Set(
    stateStore.getDidScoringEvents({ limit: SAMPLE_LIMIT }).map((e) => e.didName),
  );
  if (opts.soulId) soulIds.add(opts.soulId);

  const evaluation: SoulDriftEvaluation = { statuses: [], requests: [] };
  for (const soulId of [...soulIds].sort()) {
    const results = DIMENSIONS.map((dimension) => {
      const rows = stateStore.getDidScoringEvents({
        didName: soulId,
        saDimension: dimension,
        limit: SAMPLE_LIMIT,
      });
      const samples = selectDriftSamples(rows, at.getTime(), WINDOW_MS).flatMap((e) => {
        const time = e.createdAt ? parseScoringTimestamp(e.createdAt) : NaN;
        return typeof e.compositeScore === 'number' && !Number.isNaN(time)
          ? [{ at: new Date(time).toISOString(), value: e.compositeScore }]
          : [];
      });
      const sustained = detectSoulDrift(dimension, {
        stateStore,
        didName: soulId,
        now: () => at.getTime(),
      });
      const flags = new Array<boolean>(sustained?.sprintsInViolation ?? 0).fill(true);
      return { dimension, result: evaluateStatisticalDrift(samples, flags, at) };
    });

    const drifted = results.filter((r) => r.result.drifted);
    const active = results.filter((r) => r.result.status === 'active');
    const shown = drifted.length > 0 ? drifted : active.length > 0 ? active : results;
    const reason = shown.map((r) => `${r.dimension}: ${r.result.reason}`).join(' ');
    evaluation.statuses.push({
      soulId,
      status: active.length > 0 ? 'active' : 'calibrating',
      drifted: drifted.length > 0,
      reason,
    });

    if (drifted.length === 0) continue;
    const composed = composeDrift({ passed: true, coldStart: false, failures: [] }, [
      { soulId, result: { ...drifted[0].result, reason } },
    ]);
    for (const request of composed.requests) evaluation.requests.push({ soulId, request });
  }
  return evaluation;
}
