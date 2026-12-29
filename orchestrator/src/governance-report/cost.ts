/**
 * Cost figures (RFC-0033 section 6.2), from the usage ledger.
 *
 * The allowance belongs to the subscription, so these figures cover every call
 * in the ledger, not only this project's.
 */

import {
  bucketStarter,
  buildAllotmentSeries,
  deriveUnitWeights,
  latestAllotments,
  loadUsageConfig,
  recordTimes,
  snapshotsFromObservations,
  unitsForCall,
  type LoadUsageConfigOptions,
} from '@ai-sdlc/pipeline-cli/governance-inputs';
import { readPriceHistory, type ModelCallRecord } from '@ai-sdlc/reference';
import type { SourceData, WindowObservation } from './sources.js';
import { NO_DATA, type CostSection } from './types.js';

export interface CostInput {
  ledger: SourceData<ModelCallRecord>;
  snapshots: SourceData<WindowObservation>;
  start: number;
  end: number;
  usageDir: string;
  repoRoot: string;
  readBaseConfig?: LoadUsageConfigOptions['readBaseConfig'];
}

function windowFigures(
  input: CostInput,
): Pick<CostSection, 'subscriptionUtilization' | 'spilloverSpend'> {
  const none = { subscriptionUtilization: NO_DATA, spilloverSpend: NO_DATA } as const;
  const { ledger, snapshots, start, end } = input;
  if (ledger.row.state !== 'present' || snapshots.row.state !== 'present') return none;

  const config = loadUsageConfig({
    dir: input.usageDir,
    workDir: input.repoRoot,
    readBaseConfig: input.readBaseConfig,
  });
  // The longest window is the one that bounds spend over a reporting period.
  const window = [...config.windows].sort((a, b) => b.lengthHours - a.lengthHours)[0];
  if (!window) return none;
  // Prices as of the period end, so a later price change does not alter the report.
  const weights = deriveUnitWeights(
    readPriceHistory({ dir: input.usageDir }),
    new Date(end - 1).toISOString(),
    config.weights,
  );
  const recorded = snapshots.records.flatMap((s) => ('units' in s ? [s] : []));
  const observed = snapshots.records.flatMap((s) => ('units' in s ? [] : [s]));
  const series = buildAllotmentSeries(
    [...recorded, ...snapshotsFromObservations(observed, ledger.records, config.windows, weights)],
    config,
  );
  const allotment = latestAllotments(series).get(window.name);
  if (allotment === undefined) return none;

  const inPeriod = ledger.records.filter((r) => Date.parse(r.ts) >= start);
  if (inPeriod.length === 0) return none;
  const bucketOf = bucketStarter(window, recordTimes(inPeriod));
  const used = new Map<number, number>();
  for (const r of inPeriod) {
    const bucket = bucketOf(Date.parse(r.ts));
    used.set(bucket, (used.get(bucket) ?? 0) + unitsForCall(r, weights));
  }
  const units = [...used.values()];
  return {
    subscriptionUtilization:
      units.reduce((sum, u) => sum + Math.min(1, u / allotment), 0) / units.length,
    spilloverSpend: units.reduce((sum, u) => sum + Math.max(0, u - allotment), 0),
  };
}

export function costSection(input: CostInput): CostSection {
  return {
    ...windowFigures(input),
    // Neither has a recorded source yet.
    meanERCostEffortAtAdmission: NO_DATA,
    tierRecommendation: NO_DATA,
  };
}
