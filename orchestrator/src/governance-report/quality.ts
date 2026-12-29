/**
 * Quality figures (RFC-0033 section 6.3).
 */

import type { CalibrationEntry } from '@ai-sdlc/pipeline-cli/governance-inputs';
import type { ReviewOverride, ReviewRecord, SourceData } from './sources.js';
import { NO_DATA, type GateFailure, type QualitySection } from './types.js';

/** RFC-0011 rubric gate names. */
const GATE_NAMES: Record<number, string> = {
  1: 'Acceptance criteria are binary-testable',
  2: 'No unresolved markers in the body',
  3: 'Named-thing references resolve',
  4: 'Scope is bounded',
  5: 'Affected surface is named',
  6: 'Done-state is describable',
  7: 'No invisible dependencies',
};

type Readiness = Pick<QualitySection, 'dorPassRate' | 'dorRoundsToReady' | 'dorCommonFailures'>;

function readiness(source: SourceData<CalibrationEntry>, start: number): Readiness {
  if (source.row.state !== 'present') {
    return { dorPassRate: NO_DATA, dorRoundsToReady: NO_DATA, dorCommonFailures: NO_DATA };
  }
  // An override row is the maintainer's bypass, not an evaluation of the item.
  const evaluations = source.records
    .filter((e) => e.outcome !== 'override')
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const byIssue = new Map<string, CalibrationEntry[]>();
  for (const e of evaluations) byIssue.set(e.issueId, [...(byIssue.get(e.issueId) ?? []), e]);

  let first = 0;
  let firstPassed = 0;
  const rounds: Record<string, number> = {};
  for (const history of byIssue.values()) {
    if (Date.parse(history[0]!.ts) >= start) {
      first += 1;
      if (history[0]!.overallVerdict === 'admit') firstPassed += 1;
    }
    const ready = history.findIndex((e) => e.overallVerdict === 'admit');
    if (ready >= 0 && Date.parse(history[ready]!.ts) >= start) {
      const n = String(ready + 1);
      rounds[n] = (rounds[n] ?? 0) + 1;
    }
  }

  const counts = new Map<number, number>();
  for (const e of evaluations) {
    if (Date.parse(e.ts) < start) continue;
    for (const gate of e.failedGates) {
      if (GATE_NAMES[gate]) counts.set(gate, (counts.get(gate) ?? 0) + 1);
    }
  }
  const failures: GateFailure[] = [...counts]
    .map(([gate, count]) => ({ gate, count, pattern: GATE_NAMES[gate]! }))
    .sort((a, b) => b.count - a.count || a.gate - b.gate);

  return {
    dorPassRate: first === 0 ? NO_DATA : firstPassed / first,
    dorRoundsToReady: Object.keys(rounds).length === 0 ? NO_DATA : rounds,
    dorCommonFailures: failures,
  };
}

/** Overrides in the period divided by gating review rounds in the period. */
function overrideRate(
  reviews: SourceData<ReviewRecord>,
  overrides: SourceData<ReviewOverride>,
  start: number,
): QualitySection['reviewerOverrideRate'] {
  if (reviews.row.state !== 'present' || overrides.row.state !== 'present') return NO_DATA;
  const rounds = new Set(
    reviews.records
      .filter((r) => r.gating !== false && Date.parse(r.timestamp) >= start)
      .map((r) => `${r.taskId} ${r.commitSha} ${r.iteration}`),
  );
  if (rounds.size === 0) return NO_DATA;
  const overridden = overrides.records.filter((o) => Date.parse(o.ts) >= start).length;
  return Math.min(1, overridden / rounds.size);
}

export function qualitySection(
  calibration: SourceData<CalibrationEntry>,
  reviews: SourceData<ReviewRecord>,
  overrides: SourceData<ReviewOverride>,
  start: number,
): QualitySection {
  return {
    ...readiness(calibration, start),
    reviewerOverrideRate: overrideRate(reviews, overrides, start),
    // Nothing records defects against the work item that caused them.
    postShipDefectsAttributed: NO_DATA,
  };
}
