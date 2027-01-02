/**
 * One read-only reader per source. Each returns the records dated before the
 * period end and the source's row, so a report over a closed period does not
 * change when records are appended later.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LIMIT_EVENTS_FILE,
  SNAPSHOTS_FILE,
  foldDecisionEvents,
  loadAllReviewLedgers,
  loadEntries,
  readDecisionEvents,
  readLimitObservations,
  readSnapshots,
  resolveCalibrationLogPath,
  resolveEventLogPath,
  resolveEventsDir,
  sha256Hex,
  type CalibrationEntry,
  type Decision,
  type DecisionEvent,
} from '@ai-sdlc/pipeline-cli/governance-inputs';
import { readModelCalls, type ModelCallRecord } from '@ai-sdlc/reference';
import type { SourceName, SourceRow } from './types.js';

export interface SourceData<T> {
  records: T[];
  row: SourceRow;
}

export interface ReviewOverride {
  ts: string;
  taskId: string;
}

function collect<T>(
  name: SourceName,
  exists: boolean,
  all: readonly T[],
  timeOf: (record: T) => string,
  end: number,
): SourceData<T> {
  const records = all.filter((r) => Date.parse(timeOf(r)) < end);
  let newest: number | undefined;
  for (const r of records) {
    const t = Date.parse(timeOf(r));
    if (newest === undefined || t > newest) newest = t;
  }
  const lines = records.map((r) => JSON.stringify(r)).sort();
  return {
    records,
    row: {
      name,
      newestRecordAt: newest === undefined ? null : new Date(newest).toISOString(),
      recordCount: records.length,
      state: !exists ? 'missing' : records.length === 0 ? 'empty' : 'present',
      digest: `sha256:${sha256Hex(lines.join('\n'))}`,
    },
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** RFC-0011 readiness verdicts, `$ARTIFACTS_DIR/_dor/calibration.jsonl`. */
export function readDorCalibration(
  artifactsDir: string,
  end: number,
): SourceData<CalibrationEntry> {
  const path = resolveCalibrationLogPath({ artifactsDir });
  const entries = loadEntries(path).filter(
    (e) => isObject(e) && typeof e.issueId === 'string' && Array.isArray(e.failedGates),
  );
  return collect('dor-calibration', existsSync(path), entries, (e) => e.ts, end);
}

export type ReviewRecord = ReturnType<typeof loadAllReviewLedgers>[number];

/** Reviewer verdicts, `.ai-sdlc/reviews/*.jsonl`. */
export function readReviewLedger(repoRoot: string, end: number): SourceData<ReviewRecord> {
  const dir = join(repoRoot, '.ai-sdlc', 'reviews');
  return collect(
    'review-ledger',
    existsSync(dir),
    loadAllReviewLedgers(repoRoot),
    (r) => r.timestamp,
    end,
  );
}

/** Recorded operator overrides of a review verdict, `$ARTIFACTS_DIR/_reviews/overrides.jsonl`. */
export function readReviewOverrides(artifactsDir: string, end: number): SourceData<ReviewOverride> {
  const path = join(artifactsDir, '_reviews', 'overrides.jsonl');
  const exists = existsSync(path);
  const overrides: ReviewOverride[] = [];
  for (const line of exists ? readFileSync(path, 'utf8').split('\n') : []) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (isObject(value) && typeof value.ts === 'string' && typeof value.taskId === 'string') {
        overrides.push({ ts: value.ts, taskId: value.taskId });
      }
    } catch {
      // A partial line from a killed writer is skipped.
    }
  }
  return collect('review-overrides', exists, overrides, (o) => o.ts, end);
}

/** RFC-0050 usage ledger, `ledger-YYYY-MM.jsonl` in the usage directory. */
export async function readUsageLedger(
  usageDir: string,
  end: number,
): Promise<SourceData<ModelCallRecord>> {
  const exists =
    existsSync(usageDir) &&
    readdirSync(usageDir).some((f) => /^ledger-\d{4}-\d{2}\.jsonl$/.test(f));
  const records: ModelCallRecord[] = [];
  for await (const r of readModelCalls({ to: new Date(end) }, { dir: usageDir })) records.push(r);
  return collect('usage-ledger', exists, records, (r) => r.ts, end);
}

export type WindowObservation =
  ReturnType<typeof readSnapshots>[number] | ReturnType<typeof readLimitObservations>[number];

/** Recorded used-percent points: manual snapshots and harness limit observations. */
export function readUsageSnapshots(usageDir: string, end: number): SourceData<WindowObservation> {
  const exists = [SNAPSHOTS_FILE, LIMIT_EVENTS_FILE].some((f) => existsSync(join(usageDir, f)));
  const all: WindowObservation[] = [
    ...readSnapshots({ dir: usageDir }),
    ...readLimitObservations({ dir: usageDir }),
  ];
  return collect('usage-snapshots', exists, all, (s) => s.ts, end);
}

export interface DecisionLog extends SourceData<DecisionEvent> {
  /**
   * The records as they stand now, not at the period end: one withdrawn or
   * superseded since then is no longer listed.
   */
  decisions: Decision[];
}

/** RFC-0035 decision event log, `.ai-sdlc/_decisions/`. */
export function readDecisionLog(repoRoot: string, end: number): DecisionLog {
  const exists =
    existsSync(resolveEventsDir(repoRoot)) || existsSync(resolveEventLogPath(repoRoot));
  const { events } = readDecisionEvents({ workDir: repoRoot });
  return {
    ...collect('decision-log', exists, events, (e) => e.ts, end),
    decisions: [...foldDecisionEvents(events).values()],
  };
}
