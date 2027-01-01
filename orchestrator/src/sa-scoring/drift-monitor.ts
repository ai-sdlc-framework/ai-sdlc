/**
 * SA Drift Monitor (RFC-0008 Addendum B §B.9.2).
 *
 * Periodically inspects `did_scoring_events` and triggers a
 * `SoulDriftDetected` event when SA-1 or SA-2 rolling statistics
 * indicate the scorer is drifting. Separately reports structural vs
 * LLM means so operators can tell whether the drift is coming from
 * the product (DID review needed) or the LLM layer (exemplar bank
 * recalibration needed).
 *
 * Trigger (per dimension):
 *   mean < 0.4  OR  stddev > 0.15   — for 3 consecutive windows
 *
 * Only rows whose score was measured are read (`selectDriftSamples`).
 *
 * Hysteresis: caller supplies `lastTriggerAt`; the monitor won't fire
 * again within `recoveryMs` (default 7d) of the previous emission.
 */

import type { DesignSystemBinding } from '@ai-sdlc/reference';
import type { StateStore } from '../state/store.js';
import type { DidScoringEventRecord, SaDimension } from '../state/types.js';

// ── Constants ───────────────────────────────────────────────────────

export const DEFAULT_MEAN_THRESHOLD = 0.4;
export const DEFAULT_STDDEV_THRESHOLD = 0.15;
/** Number of consecutive windows that must violate to trigger. */
export const DEFAULT_CONSECUTIVE_WINDOWS = 3;
export const DEFAULT_WINDOW_DAYS = 30;
export const DEFAULT_RECOVERY_MS = 7 * 24 * 60 * 60 * 1000;

// ── Shapes ──────────────────────────────────────────────────────────

export interface WindowStats {
  count: number;
  mean: number;
  stddev: number;
  structuralMean: number;
  llmMean: number;
  deterministicFlags: number;
  /** Inclusive window range — [start, end) in ms. */
  windowStartMs: number;
  windowEndMs: number;
  /** True if this window violated the drift threshold. */
  violates: boolean;
}

export type DriftTrend = 'increasing' | 'decreasing' | 'stable';

export interface SoulDriftDetectedEvent {
  type: 'SoulDriftDetected';
  dimension: SaDimension;
  rollingMean: number;
  rollingStdDev: number;
  sprintsInViolation: number;
  trend: DriftTrend;
  driftSource: {
    deterministicFlags: number;
    structuralScoreMean: number;
    llmScoreMean: number;
    note: string;
  };
  notifiedPrincipals: string[];
  triggeredAt: string;
}

// ── Pure helpers ────────────────────────────────────────────────────

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function stddev(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const m = mean(values);
  const variance = values.reduce((acc, v) => acc + (v - m) * (v - m), 0) / values.length;
  return Math.sqrt(variance);
}

function isHardGated(event: DidScoringEventRecord): boolean {
  if (!event.layer1ResultJson) return false;
  try {
    return Boolean((JSON.parse(event.layer1ResultJson) as { hardGated?: boolean }).hardGated);
  } catch {
    return false;
  }
}

export function computeWindowStats(
  events: readonly DidScoringEventRecord[],
  windowStartMs: number,
  windowEndMs: number,
  meanThreshold: number,
  stddevThreshold: number,
): WindowStats {
  const composites: number[] = [];
  const structural: number[] = [];
  const llm: number[] = [];
  let deterministicFlags = 0;
  for (const e of events) {
    if (typeof e.compositeScore === 'number') composites.push(e.compositeScore);
    if (e.layer2ResultJson) {
      try {
        // SA-1 rows store `score`; SA-2 rows store `overallCoverage`.
        const parsed = JSON.parse(e.layer2ResultJson) as {
          score?: number;
          overallCoverage?: number;
        };
        const candidate = parsed.score ?? parsed.overallCoverage;
        if (typeof candidate === 'number') structural.push(candidate);
      } catch {
        // ignore malformed entry
      }
    }
    if (e.layer3ResultJson) {
      try {
        const parsed = JSON.parse(e.layer3ResultJson) as {
          domainIntent?: number;
          principleAlignment?: number;
        };
        const candidate = parsed.domainIntent ?? parsed.principleAlignment;
        if (typeof candidate === 'number') llm.push(candidate);
      } catch {
        // ignore malformed entry
      }
    }
    if (isHardGated(e)) deterministicFlags++;
  }
  const m = mean(composites);
  const s = stddev(composites);
  return {
    count: composites.length,
    mean: m,
    stddev: s,
    structuralMean: mean(structural),
    llmMean: mean(llm),
    deterministicFlags,
    windowStartMs,
    windowEndMs,
    violates: composites.length > 0 && (m < meanThreshold || s > stddevThreshold),
  };
}

export function computeTrend(windows: readonly WindowStats[]): DriftTrend {
  if (windows.length < 2) return 'stable';
  // Windows ordered newest-first; trend is the direction of mean over time.
  const newestMean = windows[0].mean;
  const oldestMean = windows[windows.length - 1].mean;
  const delta = newestMean - oldestMean;
  if (Math.abs(delta) < 0.05) return 'stable';
  return delta > 0 ? 'increasing' : 'decreasing';
}

export function describeDriftSource(windows: readonly WindowStats[]): {
  structuralScoreMean: number;
  llmScoreMean: number;
  note: string;
  deterministicFlags: number;
} {
  const structural = mean(windows.map((w) => w.structuralMean));
  const llm = mean(windows.map((w) => w.llmMean));
  const flags = windows.reduce((acc, w) => acc + w.deterministicFlags, 0);
  let note: string;
  if (llm < structural - 0.15) note = 'LLM-layer drift (consider recalibrating exemplar bank)';
  else if (structural < llm - 0.15)
    note = 'Structural drift (review DID corpus + compile artifacts)';
  else if (flags > 0) note = `Mixed drift with ${flags} hard-gated events (review DID scope)`;
  else note = 'Uniform drift across layers (product review recommended)';
  return {
    structuralScoreMean: structural,
    llmScoreMean: llm,
    note,
    deterministicFlags: flags,
  };
}

/** SQLite `datetime('now')` stamps are UTC but carry no zone marker. */
export function parseScoringTimestamp(value: string): number {
  return Date.parse(
    /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? `${value.replace(' ', 'T')}Z` : value,
  );
}

/**
 * The rows that measure coherence, judged per window of `windowMs` back from
 * `nowMs`.
 *
 * A phase 2a (shadow) row has weights (0, 0), so its composite is fixed by
 * construction. A row without a Layer 3 (LLM) result lacks the LLM share of the
 * score. Neither is a sample. The exception is a hard-gated SA-1 row, whose 0
 * is final without Layer 3; it counts only in a window that also holds a row
 * with a Layer 3 result, so that hard gates are never the only samples.
 */
export function selectDriftSamples(
  events: readonly DidScoringEventRecord[],
  nowMs: number,
  windowMs: number,
): DidScoringEventRecord[] {
  const windowOf = (e: DidScoringEventRecord): number => {
    const t = e.createdAt ? parseScoringTimestamp(e.createdAt) : NaN;
    // Window i is [now - (i+1)w, now - iw).
    return Math.max(0, Math.ceil((nowMs - t) / windowMs) - 1);
  };
  const scored = events.filter((e) => e.phase !== '2a');
  const llmWindows = new Set(scored.filter((e) => e.layer3ResultJson).map(windowOf));
  return scored.filter(
    (e) =>
      llmWindows.has(windowOf(e)) &&
      (Boolean(e.layer3ResultJson) || (e.saDimension === 'SA-1' && isHardGated(e))),
  );
}

// ── Detector orchestration ──────────────────────────────────────────

export interface DriftDetectorDeps {
  stateStore: StateStore;
  /** Restrict the evaluation to one soul (DID name). Defaults to all. */
  didName?: string;
  /** Resolve the DSB that owns this DID (for notification principals). */
  getBinding?: (dimension: SaDimension) => DesignSystemBinding | undefined;
  /** Previous trigger timestamp (for hysteresis). */
  getLastTriggerAt?: (dimension: SaDimension) => string | undefined;
  /** Clock injection for tests. */
  now?: () => number;
  /** Configuration overrides. */
  config?: Partial<{
    meanThreshold: number;
    stddevThreshold: number;
    consecutiveWindows: number;
    windowDays: number;
    recoveryMs: number;
  }>;
}

export function detectSoulDrift(
  dimension: SaDimension,
  deps: DriftDetectorDeps,
): SoulDriftDetectedEvent | undefined {
  const cfg = deps.config ?? {};
  const meanThreshold = cfg.meanThreshold ?? DEFAULT_MEAN_THRESHOLD;
  const stddevThreshold = cfg.stddevThreshold ?? DEFAULT_STDDEV_THRESHOLD;
  const consecutive = cfg.consecutiveWindows ?? DEFAULT_CONSECUTIVE_WINDOWS;
  const windowDays = cfg.windowDays ?? DEFAULT_WINDOW_DAYS;
  const recoveryMs = cfg.recoveryMs ?? DEFAULT_RECOVERY_MS;
  const nowMs = (deps.now ?? (() => Date.now()))();

  // Hysteresis
  const lastTriggerAt = deps.getLastTriggerAt?.(dimension);
  if (lastTriggerAt) {
    const lastMs = Date.parse(lastTriggerAt);
    if (!Number.isNaN(lastMs) && nowMs - lastMs < recoveryMs) return undefined;
  }

  const windowMs = windowDays * 24 * 60 * 60 * 1000;
  const earliestMs = nowMs - consecutive * windowMs;

  // Fetch events for the combined range. The store compares `since` as text,
  // so it takes the form of SQLite `datetime('now')`: a space sorts before `T`.
  const since = new Date(earliestMs).toISOString().slice(0, 19).replace('T', ' ');
  const events = selectDriftSamples(
    deps.stateStore.getDidScoringEvents({
      didName: deps.didName,
      saDimension: dimension,
      since,
      limit: 10_000,
    }),
    nowMs,
    windowMs,
  );

  // Partition into consecutive windows (newest → oldest).
  const windows: WindowStats[] = [];
  for (let i = 0; i < consecutive; i++) {
    const endMs = nowMs - i * windowMs;
    const startMs = endMs - windowMs;
    const inWindow = events.filter((e) => {
      const t = e.createdAt ? parseScoringTimestamp(e.createdAt) : NaN;
      return !Number.isNaN(t) && t >= startMs && t < endMs;
    });
    windows.push(computeWindowStats(inWindow, startMs, endMs, meanThreshold, stddevThreshold));
  }

  const allViolate = windows.every((w) => w.violates);
  if (!allViolate) return undefined;

  // All windows violated — fire the event.
  const compositeMeans = windows.map((w) => w.mean);
  const compositeStddevs = windows.map((w) => w.stddev);
  const rollingMean = mean(compositeMeans);
  const rollingStdDev = mean(compositeStddevs);
  const trend = computeTrend(windows);
  const driftSource = describeDriftSource(windows);

  const binding = deps.getBinding?.(dimension);
  const principals = binding ? collectPrincipals(binding) : [];

  return {
    type: 'SoulDriftDetected',
    dimension,
    rollingMean,
    rollingStdDev,
    sprintsInViolation: consecutive,
    trend,
    driftSource,
    notifiedPrincipals: principals,
    triggeredAt: new Date(nowMs).toISOString(),
  };
}

function collectPrincipals(binding: DesignSystemBinding): string[] {
  const design = binding.spec.stewardship.designAuthority.principals;
  const engineering = binding.spec.stewardship.engineeringAuthority.principals;
  return Array.from(new Set([...design, ...engineering]));
}
