/**
 * RFC-0018 Phase 4 — MetricSnapshot + Eρ₅ degradation hermetic tests.
 *
 * Covers acceptance criteria:
 *   AC #2: MetricSnapshot read API (getLatestMetricSnapshot)
 *   AC #3: Stale-metric detection + Decision: journey-metric-stale + warn-and-unknown behavior
 *   AC #4: Graduated Eρ₅ degradation (0/30/60/90 thresholds + correct Decisions)
 *   AC #5: Per-Soul policy overrides: binary-30d + hard-block modes
 *   AC #6: RFC-0022 multi-posture composition (strictest cadence + grace policy applies)
 *   AC #8: Hermetic tests: round-trip, stale detection, graduated thresholds, per-Soul overrides
 *
 * Test groups:
 *   1. MetricSnapshot round-trip (write, read, query latest)
 *   2. Stale-metric detection: threshold boundaries; Decision emission; Cκ warn-and-unknown
 *   3. Graduated Eρ₅ degradation: each threshold (0/30/60/90) emits correct Decision + impact
 *   4. Per-Soul override: binary-30d and hard-block modes
 *   5. Multi-posture composition with RFC-0022 (strictest cadence + policy applies)
 */

import { describe, it, expect } from 'vitest';

import {
  getLatestMetricSnapshot,
  computeAuditOverdueErho5,
  resolveStrictestCadence,
  resolveStrictestGracePolicy,
  DEFAULT_STALENESS_THRESHOLD_DAYS,
  DEFAULT_GRADUATED_THRESHOLDS,
  ERHO5_MULTIPLIERS,
  AUDIT_CADENCE_STRICTNESS,
  GRACE_POLICY_STRICTNESS,
  computeJourneyAuditDue,
  computeJourneyAuditOverdue,
  validateAccessibilityAudit,
  matchesReleaseTagPattern,
  findJourneyReleaseDates,
  findJourneyMergeDates,
  accessibilityPostureCadences,
  addMonths,
  DEFAULT_RELEASE_TAG_PATTERN,
  DEFAULT_ACCESSIBILITY_REGIMES,
  type AccessibilityAudit,
  type ComputeJourneyAuditDueOptions,
  type MetricSnapshot,
  type AuditCadence,
  type AuditOverdueGracePolicy,
} from './metric-snapshot.js';

// ── Fixture helpers ────────────────────────────────────────────────────

const NOW = '2026-06-01T00:00:00.000Z';
const nowMs = new Date(NOW).getTime();

function daysAgo(days: number): string {
  return new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();
}

function makeSnapshot(
  journey: string,
  metricId: string,
  value: number,
  recordedAt: string,
  sourceTool = 'mixpanel',
): MetricSnapshot {
  return {
    apiVersion: 'ai-sdlc.io/v1alpha1',
    kind: 'MetricSnapshot',
    metadata: { journey, metricId },
    spec: { value, recordedAt, sourceTool },
  };
}

// ── 1. MetricSnapshot round-trip ──────────────────────────────────────

describe('getLatestMetricSnapshot — round-trip', () => {
  it('returns missing when no snapshots exist', () => {
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots: [],
      now: NOW,
    });
    expect(result.freshness).toBe('missing');
    expect(result.snapshot).toBeUndefined();
    expect(result.decision).toBeUndefined();
    expect(result.thresholdDays).toBe(DEFAULT_STALENESS_THRESHOLD_DAYS);
  });

  it('returns missing when no snapshot matches the journey', () => {
    const snapshots = [
      makeSnapshot('other-soul/other-journey', 'completion-rate', 0.7, daysAgo(5)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('missing');
  });

  it('returns missing when no snapshot matches the metricId', () => {
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'median-time-to-done', 1200, daysAgo(5)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('missing');
  });

  it('returns fresh when snapshot is within threshold', () => {
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.65, daysAgo(10)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('fresh');
    expect(result.snapshot?.spec.value).toBe(0.65);
    expect(result.decision).toBeUndefined();
    expect(result.ageInDays).toBeCloseTo(10, 0);
  });

  it('selects the latest snapshot when multiple exist for same journey+metricId', () => {
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.55, daysAgo(20)),
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.65, daysAgo(5)), // latest
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.6, daysAgo(12)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('fresh');
    expect(result.snapshot?.spec.value).toBe(0.65); // latest wins
  });

  it('handles variant-scoped journey URI', () => {
    const snapshots = [
      makeSnapshot('spry-engage/annual-test/submit-results', 'completion-rate', 0.9, daysAgo(5)),
    ];
    const result = getLatestMetricSnapshot(
      'spry-engage/annual-test/submit-results',
      'completion-rate',
      { snapshots, now: NOW },
    );
    expect(result.freshness).toBe('fresh');
    expect(result.snapshot?.spec.value).toBe(0.9);
  });
});

// ── 2. Stale-metric detection ─────────────────────────────────────────

describe('getLatestMetricSnapshot — stale-metric detection', () => {
  it('returns fresh at exactly threshold boundary (threshold = 30)', () => {
    // Age exactly equal to threshold is NOT stale (> threshold, not >=)
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.65, daysAgo(30)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('fresh');
    expect(result.decision).toBeUndefined();
  });

  it('returns stale just past threshold (30.01 days)', () => {
    // 30 days + 1 minute past threshold = stale
    const justPastThreshold = new Date(nowMs - (30 * 24 * 60 + 1) * 60 * 1000).toISOString();
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.65, justPastThreshold),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('stale');
    expect(result.decision).toBe('journey-metric-stale');
    expect(result.snapshot).toBeDefined();
  });

  it('emits Decision: journey-metric-stale for stale snapshot', () => {
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.65, daysAgo(45)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('stale');
    expect(result.decision).toBe('journey-metric-stale');
    // Cκ warn-and-unknown: snapshot is still returned (warn, not fail-closed)
    expect(result.snapshot?.spec.value).toBe(0.65);
    expect(result.ageInDays).toBeGreaterThan(30);
  });

  it('respects per-Soul staleness threshold override (thresholdDays=7)', () => {
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.65, daysAgo(10)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      stalenessConfig: { thresholdDays: 7 },
      now: NOW,
    });
    expect(result.freshness).toBe('stale');
    expect(result.decision).toBe('journey-metric-stale');
    expect(result.thresholdDays).toBe(7);
  });

  it('respects per-Soul staleness threshold override (thresholdDays=90)', () => {
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.65, daysAgo(60)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      stalenessConfig: { thresholdDays: 90 },
      now: NOW,
    });
    expect(result.freshness).toBe('fresh');
    expect(result.decision).toBeUndefined();
    expect(result.thresholdDays).toBe(90);
  });

  it('warn-and-unknown: stale result still includes snapshot value (not fail-closed)', () => {
    const snapshots = [
      makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.42, daysAgo(60)),
    ];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    // Cκ pipeline: warn-and-unknown means decision routes to batch review,
    // but the pipeline does NOT fail closed — snapshot value is still accessible.
    expect(result.freshness).toBe('stale');
    expect(result.snapshot?.spec.value).toBe(0.42);
    expect(result.decision).toBe('journey-metric-stale');
  });
});

// ── 3. Graduated Eρ₅ degradation ─────────────────────────────────────

describe('computeAuditOverdueErho5 — graduated policy', () => {
  const soul = 'spry-engage';
  const journey = 'onboarding';

  it('returns warn at daysOverdue=0 (cadence+0d fires graduated warn, no grace)', () => {
    // daysOverdue=0 means exactly at the cadence boundary. The graduated policy
    // warnAt threshold defaults to 0, so a warn Decision is emitted at day 0.
    // (The early-exit only catches daysOverdue < 0 — truly not-yet-due audits.)
    const result = computeAuditOverdueErho5({ soulId: soul, journeyId: journey, daysOverdue: 0 });
    expect(result.impact).toBe('warn');
    expect(result.erho5Multiplier).toBe(1.0);
    expect(result.decision).toBe('journey-audit-overdue-warn');
  });

  it('returns no impact when audit is negative days overdue (not yet due)', () => {
    const result = computeAuditOverdueErho5({ soulId: soul, journeyId: journey, daysOverdue: -10 });
    expect(result.erho5Multiplier).toBe(1.0);
    expect(result.decision).toBeNull();
  });

  it('0-30d range: emits journey-audit-overdue-warn, multiplier 1.0', () => {
    for (const days of [1, 15, 29]) {
      const result = computeAuditOverdueErho5({
        soulId: soul,
        journeyId: journey,
        daysOverdue: days,
        policy: 'graduated',
      });
      expect(result.impact).toBe('warn');
      expect(result.erho5Multiplier).toBe(1.0);
      expect(result.decision).toBe('journey-audit-overdue-warn');
    }
  });

  it('30-60d range: emits journey-audit-overdue-graduated, multiplier 0.75 (-25%)', () => {
    for (const days of [30, 45, 59]) {
      const result = computeAuditOverdueErho5({
        soulId: soul,
        journeyId: journey,
        daysOverdue: days,
        policy: 'graduated',
      });
      expect(result.impact).toBe('reduced-25');
      expect(result.erho5Multiplier).toBe(ERHO5_MULTIPLIERS['reduced-25']);
      expect(result.decision).toBe('journey-audit-overdue-graduated');
    }
  });

  it('60-90d range: emits journey-audit-overdue-graduated, multiplier 0.50 (-50%)', () => {
    for (const days of [60, 75, 89]) {
      const result = computeAuditOverdueErho5({
        soulId: soul,
        journeyId: journey,
        daysOverdue: days,
        policy: 'graduated',
      });
      expect(result.impact).toBe('reduced-50');
      expect(result.erho5Multiplier).toBe(ERHO5_MULTIPLIERS['reduced-50']);
      expect(result.decision).toBe('journey-audit-overdue-graduated');
    }
  });

  it('90d+ range: emits journey-audit-overdue-blocking, multiplier 0.0 (effective block)', () => {
    for (const days of [90, 120, 365]) {
      const result = computeAuditOverdueErho5({
        soulId: soul,
        journeyId: journey,
        daysOverdue: days,
        policy: 'graduated',
      });
      expect(result.impact).toBe('effective-block');
      expect(result.erho5Multiplier).toBe(0.0);
      expect(result.decision).toBe('journey-audit-overdue-blocking');
    }
  });

  it('respects custom graduated thresholds', () => {
    const custom = { warnAt: 0, reduced25At: 7, reduced50At: 14, effectiveBlockAt: 21 };

    // At 10 days with custom thresholds: should be in reduced-25 range (7-14)
    const result = computeAuditOverdueErho5({
      soulId: soul,
      journeyId: journey,
      daysOverdue: 10,
      policy: 'graduated',
      graduatedThresholds: custom,
    });
    expect(result.impact).toBe('reduced-25');
    expect(result.decision).toBe('journey-audit-overdue-graduated');
  });

  it('uses default graduated thresholds when none provided', () => {
    const result = computeAuditOverdueErho5({
      soulId: soul,
      journeyId: journey,
      daysOverdue: 45,
    });
    // Default thresholds: reduced25At=30, reduced50At=60
    expect(result.impact).toBe('reduced-25');
    expect(result.erho5Multiplier).toBe(0.75);
  });

  it('includes soulId and journeyId in the result', () => {
    const result = computeAuditOverdueErho5({
      soulId: 'my-soul',
      journeyId: 'my-journey',
      daysOverdue: 45,
    });
    expect(result.soulId).toBe('my-soul');
    expect(result.journeyId).toBe('my-journey');
    expect(result.daysOverdue).toBe(45);
  });
});

// ── 4. Per-Soul override: binary-30d and hard-block ───────────────────

describe('computeAuditOverdueErho5 — binary-30d policy', () => {
  const soul = 'hipaa-shop';
  const journey = 'patient-portal-onboarding';

  it('within grace window (< 30d): warn only, no Eρ₅ impact', () => {
    for (const days of [1, 15, 29]) {
      const result = computeAuditOverdueErho5({
        soulId: soul,
        journeyId: journey,
        daysOverdue: days,
        policy: 'binary-30d',
      });
      expect(result.impact).toBe('warn');
      expect(result.erho5Multiplier).toBe(1.0);
      expect(result.decision).toBe('journey-audit-overdue-warn');
    }
  });

  it('at 30d: immediate effective-block', () => {
    const result = computeAuditOverdueErho5({
      soulId: soul,
      journeyId: journey,
      daysOverdue: 30,
      policy: 'binary-30d',
    });
    expect(result.impact).toBe('effective-block');
    expect(result.erho5Multiplier).toBe(0.0);
    expect(result.decision).toBe('journey-audit-overdue-blocking');
  });

  it('past 30d: still effective-block', () => {
    const result = computeAuditOverdueErho5({
      soulId: soul,
      journeyId: journey,
      daysOverdue: 90,
      policy: 'binary-30d',
    });
    expect(result.impact).toBe('effective-block');
    expect(result.erho5Multiplier).toBe(0.0);
    expect(result.decision).toBe('journey-audit-overdue-blocking');
  });
});

describe('computeAuditOverdueErho5 — hard-block policy', () => {
  const soul = 'pci-shop';
  const journey = 'payment-checkout';

  it('fires effective-block at daysOverdue=0 (cadence+0d, no grace)', () => {
    // hard-block design: "Immediate Eρ₅ fail at cadence+0d (strictest, no grace)".
    // daysOverdue=0 means exactly at the cadence boundary → effective-block.
    const result = computeAuditOverdueErho5({
      soulId: soul,
      journeyId: journey,
      daysOverdue: 0,
      policy: 'hard-block',
    });
    expect(result.impact).toBe('effective-block');
    expect(result.erho5Multiplier).toBe(0.0);
    expect(result.decision).toBe('journey-audit-overdue-blocking');
  });

  it('even 1 day overdue: immediate effective-block', () => {
    const result = computeAuditOverdueErho5({
      soulId: soul,
      journeyId: journey,
      daysOverdue: 1,
      policy: 'hard-block',
    });
    expect(result.impact).toBe('effective-block');
    expect(result.erho5Multiplier).toBe(0.0);
    expect(result.decision).toBe('journey-audit-overdue-blocking');
  });

  it('50 days overdue: effective-block', () => {
    const result = computeAuditOverdueErho5({
      soulId: soul,
      journeyId: journey,
      daysOverdue: 50,
      policy: 'hard-block',
    });
    expect(result.impact).toBe('effective-block');
    expect(result.erho5Multiplier).toBe(0.0);
    expect(result.decision).toBe('journey-audit-overdue-blocking');
  });
});

// ── 5. RFC-0022 multi-posture composition ──────────────────────────────

describe('resolveStrictestCadence — RFC-0022 multi-posture composition', () => {
  it('returns journey cadence when no posture constraints', () => {
    const result = resolveStrictestCadence({
      journeyCadence: 'annually',
      postureCadences: [],
    });
    expect(result).toBe('annually');
  });

  it('posture beats journey when posture is stricter', () => {
    const result = resolveStrictestCadence({
      journeyCadence: 'annually',
      postureCadences: ['quarterly'],
    });
    expect(result).toBe('quarterly');
  });

  it('journey beats posture when journey is stricter', () => {
    const result = resolveStrictestCadence({
      journeyCadence: 'continuous',
      postureCadences: ['quarterly', 'annually'],
    });
    expect(result).toBe('continuous');
  });

  it('multiple postures: picks the strictest among all', () => {
    const result = resolveStrictestCadence({
      journeyCadence: 'annually',
      postureCadences: ['quarterly', 'release-gated', 'annually'],
    });
    expect(result).toBe('release-gated');
  });

  it('strictness ordering is correct', () => {
    const cadences: AuditCadence[] = ['annually', 'quarterly', 'release-gated', 'continuous'];
    const strictnesses = cadences.map((c) => AUDIT_CADENCE_STRICTNESS[c]);
    for (let i = 1; i < strictnesses.length; i++) {
      expect(strictnesses[i]).toBeGreaterThan(strictnesses[i - 1]);
    }
  });
});

describe('resolveStrictestGracePolicy — RFC-0022 multi-posture composition', () => {
  it('returns soul policy when no posture constraints', () => {
    const result = resolveStrictestGracePolicy({
      soulPolicy: 'graduated',
      posturesPolicies: [],
    });
    expect(result).toBe('graduated');
  });

  it('uses default graduated when no soulPolicy provided', () => {
    const result = resolveStrictestGracePolicy({
      posturesPolicies: [],
    });
    expect(result).toBe('graduated');
  });

  it('posture beats soul when posture is stricter', () => {
    const result = resolveStrictestGracePolicy({
      soulPolicy: 'graduated',
      posturesPolicies: ['binary-30d'],
    });
    expect(result).toBe('binary-30d');
  });

  it('soul beats posture when soul is stricter', () => {
    const result = resolveStrictestGracePolicy({
      soulPolicy: 'hard-block',
      posturesPolicies: ['graduated', 'binary-30d'],
    });
    expect(result).toBe('hard-block');
  });

  it('multiple postures: picks the strictest', () => {
    const result = resolveStrictestGracePolicy({
      soulPolicy: 'graduated',
      posturesPolicies: ['binary-30d', 'hard-block', 'graduated'],
    });
    expect(result).toBe('hard-block');
  });

  it('strictness ordering: graduated < binary-30d < hard-block', () => {
    const policies: AuditOverdueGracePolicy[] = ['graduated', 'binary-30d', 'hard-block'];
    const strictnesses = policies.map((p) => GRACE_POLICY_STRICTNESS[p]);
    for (let i = 1; i < strictnesses.length; i++) {
      expect(strictnesses[i]).toBeGreaterThan(strictnesses[i - 1]);
    }
  });

  it('SOC2 posture promotes graduated → binary-30d, then compute still produces correct result', () => {
    // Simulate: soul has graduated, SOC2 compliance posture requires binary-30d
    const effectivePolicy = resolveStrictestGracePolicy({
      soulPolicy: 'graduated',
      posturesPolicies: ['binary-30d'],
    });
    expect(effectivePolicy).toBe('binary-30d');

    // At 45d with binary-30d: should be effective-block (not reduced-25 as graduated would give)
    const erho5 = computeAuditOverdueErho5({
      soulId: 'my-soul',
      journeyId: 'my-journey',
      daysOverdue: 45,
      policy: effectivePolicy,
    });
    expect(erho5.impact).toBe('effective-block');
    expect(erho5.erho5Multiplier).toBe(0.0);
  });
});

// ── Future-dated recordedAt guard ─────────────────────────────────────

describe('getLatestMetricSnapshot — future-dated recordedAt guard', () => {
  it('treats future-dated recordedAt as stale (clamps negative age)', () => {
    // A snapshot with recordedAt in the future would yield negative ageInDays,
    // making it appear perpetually fresh. The guard clamps this to stale.
    const futureDate = new Date(new Date(NOW).getTime() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const snapshots = [makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.99, futureDate)];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('stale');
    expect(result.decision).toBe('journey-metric-stale');
  });

  it('treats present-day recordedAt (equal to now) as fresh (age=0, within threshold)', () => {
    const snapshots = [makeSnapshot('spry-engage/onboarding', 'completion-rate', 0.5, NOW)];
    const result = getLatestMetricSnapshot('spry-engage/onboarding', 'completion-rate', {
      snapshots,
      now: NOW,
    });
    expect(result.freshness).toBe('fresh');
    expect(result.decision).toBeUndefined();
  });
});

// ── NaN guard in graduated path ────────────────────────────────────────

describe('computeAuditOverdueErho5 — NaN / non-finite guard', () => {
  it('treats NaN daysOverdue as effective-block (fail-closed, not fail-open)', () => {
    const result = computeAuditOverdueErho5({
      soulId: 'test-soul',
      journeyId: 'test-journey',
      daysOverdue: NaN,
      policy: 'graduated',
    });
    expect(result.impact).toBe('effective-block');
    expect(result.erho5Multiplier).toBe(0.0);
    expect(result.decision).toBe('journey-audit-overdue-blocking');
  });

  it('treats Infinity daysOverdue as effective-block', () => {
    const result = computeAuditOverdueErho5({
      soulId: 'test-soul',
      journeyId: 'test-journey',
      daysOverdue: Infinity,
      policy: 'graduated',
    });
    expect(result.impact).toBe('effective-block');
    expect(result.erho5Multiplier).toBe(0.0);
    expect(result.decision).toBe('journey-audit-overdue-blocking');
  });
});

// ── Truly-negative daysOverdue (not-yet-due) ──────────────────────────

describe('computeAuditOverdueErho5 — strictly negative (not-yet-due)', () => {
  it('returns null decision for daysOverdue=-1 (audit not yet due)', () => {
    const result = computeAuditOverdueErho5({
      soulId: 'test-soul',
      journeyId: 'test-journey',
      daysOverdue: -1,
      policy: 'graduated',
    });
    expect(result.erho5Multiplier).toBe(1.0);
    expect(result.decision).toBeNull();
  });

  it('returns null decision for daysOverdue=-10 with hard-block policy', () => {
    const result = computeAuditOverdueErho5({
      soulId: 'test-soul',
      journeyId: 'test-journey',
      daysOverdue: -10,
      policy: 'hard-block',
    });
    expect(result.erho5Multiplier).toBe(1.0);
    expect(result.decision).toBeNull();
  });
});

// ── Constants and exports sanity checks ───────────────────────────────

describe('exported constants', () => {
  it('DEFAULT_STALENESS_THRESHOLD_DAYS is 30', () => {
    expect(DEFAULT_STALENESS_THRESHOLD_DAYS).toBe(30);
  });

  it('DEFAULT_GRADUATED_THRESHOLDS matches RFC-0018 §10.1 OQ-6 values', () => {
    expect(DEFAULT_GRADUATED_THRESHOLDS.warnAt).toBe(0);
    expect(DEFAULT_GRADUATED_THRESHOLDS.reduced25At).toBe(30);
    expect(DEFAULT_GRADUATED_THRESHOLDS.reduced50At).toBe(60);
    expect(DEFAULT_GRADUATED_THRESHOLDS.effectiveBlockAt).toBe(90);
  });

  it('ERHO5_MULTIPLIERS values match design', () => {
    expect(ERHO5_MULTIPLIERS['warn']).toBe(1.0);
    expect(ERHO5_MULTIPLIERS['reduced-25']).toBe(0.75);
    expect(ERHO5_MULTIPLIERS['reduced-50']).toBe(0.5);
    expect(ERHO5_MULTIPLIERS['effective-block']).toBe(0.0);
  });
});

// Note: AJV schema round-trip tests for metric-snapshot.v1.schema.json live in
// reference/src/core/metric-snapshot-schema.test.ts — AJV is a dependency of
// @ai-sdlc/reference, not @ai-sdlc/orchestrator. The round-trip tests there
// cover: accept well-formed, reject missing-required, reject wrong apiVersion const,
// reject metricId pattern violations, and reject unknown properties.

// ── AISDLC-1403: audit due dates per cadence (RFC-0018 OQ-6 v0.4 + v0.4.1) ──

const J = 'acme/onboarding';
const STATES = ['arrived', 'profile', 'done'] as const;
const DECLARED = '2025-01-01';

function audit(
  auditedAt: string,
  statesCovered?: string[],
  journey: string = J,
): AccessibilityAudit {
  return {
    apiVersion: 'ai-sdlc.io/v1alpha1',
    kind: 'AccessibilityAudit',
    metadata: { journey },
    spec: {
      auditedAt,
      scope: statesCovered ? 'partial' : 'full',
      ...(statesCovered ? { statesCovered } : {}),
      auditor: 'Acme Accessibility Team',
      reportUrl: 'https://example.com/vpat.pdf',
    },
  };
}

function due(
  overrides: Partial<ComputeJourneyAuditDueOptions> & Pick<ComputeJourneyAuditDueOptions, 'now'>,
) {
  return computeJourneyAuditDue({
    journey: J,
    states: STATES,
    declaredAt: DECLARED,
    auditCadence: 'annually',
    audits: [],
    ...overrides,
  });
}

function overdue(
  overrides: Partial<ComputeJourneyAuditDueOptions> & Pick<ComputeJourneyAuditDueOptions, 'now'>,
) {
  return computeJourneyAuditOverdue({
    soulId: 'acme',
    journeyId: 'onboarding',
    journey: J,
    states: STATES,
    declaredAt: DECLARED,
    auditCadence: 'annually',
    audits: [],
    ...overrides,
  });
}

describe('validateAccessibilityAudit (AISDLC-1403 AC #1)', () => {
  const journey = { uri: J, states: STATES };

  it('accepts a full audit and a partial audit over declared states', () => {
    expect(validateAccessibilityAudit(audit('2026-01-01'), journey)).toEqual([]);
    expect(validateAccessibilityAudit(audit('2026-01-01', ['profile']), journey)).toEqual([]);
  });

  it('rejects a statesCovered id that is not a state of the journey', () => {
    const problems = validateAccessibilityAudit(audit('2026-01-01', ['profile', 'cart']), journey);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("covers state 'cart'");
  });

  it('rejects a partial audit without statesCovered and an audit for another journey', () => {
    const partial: AccessibilityAudit = {
      ...audit('2026-01-01'),
      metadata: { journey: 'acme/checkout' },
      spec: { ...audit('2026-01-01').spec, scope: 'partial' },
    };
    const problems = validateAccessibilityAudit(partial, journey);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("names journey 'acme/checkout'");
    expect(problems[1]).toContain('no statesCovered');
  });
});

describe('computeJourneyAuditDue — due date per cadence (AISDLC-1403 AC #3)', () => {
  it('annually: due 12 months after the last audit; days overdue walk the graduated tiers', () => {
    const audits = [audit('2025-06-01')];
    const steps: [string, number, string, number][] = [
      ['2026-05-31T12:00:00Z', -1, 'warn', 1.0],
      ['2026-06-01T00:00:00Z', 0, 'warn', 1.0],
      ['2026-07-01T00:00:00Z', 30, 'reduced-25', 0.75],
      ['2026-07-31T00:00:00Z', 60, 'reduced-50', 0.5],
      ['2026-08-30T00:00:00Z', 90, 'effective-block', 0],
    ];
    for (const [now, days, impact, multiplier] of steps) {
      const r = overdue({ audits, now });
      expect(r.due.dueDate).toBe('2026-06-01');
      expect(r.due.daysOverdue).toBe(days);
      expect(r.overdue.impact).toBe(impact);
      expect(r.overdue.erho5Multiplier).toBe(multiplier);
    }
    expect(overdue({ audits, now: '2026-05-31T00:00:00Z' }).overdue.decision).toBeNull();
    expect(overdue({ audits, now: '2026-08-30T00:00:00Z' }).overdue.decision).toBe(
      'journey-audit-overdue-blocking',
    );
  });

  it('quarterly: due 3 months after the last audit', () => {
    const r = overdue({
      auditCadence: 'quarterly',
      audits: [audit('2026-01-15')],
      now: '2026-05-15T00:00:00Z',
    });
    expect(r.due.dueDate).toBe('2026-04-15');
    expect(r.due.daysOverdue).toBe(30);
    expect(r.overdue.decision).toBe('journey-audit-overdue-graduated');
  });

  it('release-gated: due on the date of a release that ships targeting work', () => {
    const r = overdue({
      auditCadence: 'release-gated',
      audits: [audit('2026-01-01')],
      tags: [{ name: 'v1.0.0', createdAt: '2026-03-01T10:00:00Z' }],
      merges: [{ mergedAt: '2026-02-20T09:00:00Z', targetedJourneys: [J] }],
      now: '2026-05-30T00:00:00Z',
    });
    expect(r.due.dueDate).toBe('2026-03-01');
    expect(r.due.obligations[0]).toMatchObject({ reason: 'release', source: 'journey' });
    expect(r.due.daysOverdue).toBe(90);
    expect(r.overdue.impact).toBe('effective-block');
  });

  it('continuous: due on the date each targeting change merges', () => {
    const r = overdue({
      auditCadence: 'continuous',
      audits: [audit('2026-01-01')],
      merges: [
        { mergedAt: '2026-04-01T15:00:00Z', targetedJourneys: [J] },
        { mergedAt: '2026-04-20T15:00:00Z', targetedJourneys: ['acme/checkout'] },
      ],
      now: '2026-05-01T00:00:00Z',
    });
    expect(r.due.dueDate).toBe('2026-04-01');
    expect(r.due.obligations.filter((o) => o.reason === 'merge')).toHaveLength(1);
    expect(r.due.daysOverdue).toBe(30);
    expect(r.overdue.impact).toBe('reduced-25');
  });

  it('an audit on or after a release or merge date clears it', () => {
    const r = due({
      auditCadence: 'continuous',
      audits: [audit('2026-04-01', ['profile'])],
      merges: [{ mergedAt: '2026-04-01T15:00:00Z', targetedJourneys: [J] }],
      now: '2026-05-01T00:00:00Z',
    });
    expect(r.obligations.map((o) => o.reason)).toEqual(['full-audit-interval']);
  });

  it('ignores audits dated after today and audits of other journeys', () => {
    const r = due({
      audits: [audit('2026-03-01'), audit('2025-12-01', undefined, 'acme/checkout')],
      now: '2026-02-01T00:00:00Z',
    });
    expect(r.dueDate).toBe('2026-01-01');
    expect(r.daysOverdue).toBe(31);
  });

  it('falls due even for a journey with no states', () => {
    expect(due({ states: [], now: '2025-01-02T00:00:00Z' }).dueDate).toBe('2026-01-01');
  });
});

describe('computeJourneyAuditDue — partial and full audits (AISDLC-1403 AC #4)', () => {
  it('a partial audit clears due dates only for the states it covers', () => {
    const r = due({
      auditCadence: 'quarterly',
      audits: [audit('2026-01-01'), audit('2026-03-01', ['arrived'])],
      now: '2026-04-10T00:00:00Z',
    });
    expect(r.dueDate).toBe('2026-04-01');
    expect(r.daysOverdue).toBe(9);
    expect(r.obligations.map((o) => [o.dueDate, o.states])).toEqual([
      ['2026-04-01', ['profile', 'done']],
      ['2026-06-01', ['arrived']],
    ]);
  });

  it('a full audit clears all due dates', () => {
    const r = due({
      auditCadence: 'quarterly',
      audits: [audit('2026-01-01'), audit('2026-03-01')],
      now: '2026-04-10T00:00:00Z',
    });
    expect(r.dueDate).toBe('2026-06-01');
    expect(r.daysOverdue).toBeLessThan(0);
    expect(r.obligations).toHaveLength(1);
  });

  for (const cadence of ['release-gated', 'continuous'] as const) {
    it(`${cadence}: a full audit falls due 12 months after the last full one despite partials`, () => {
      const r = due({
        auditCadence: cadence,
        audits: [
          audit('2025-03-01'),
          audit('2025-09-01', ['profile']),
          audit('2026-02-15', ['done']),
        ],
        tags: [
          { name: 'v1.1.0', createdAt: '2025-08-30T00:00:00Z' },
          { name: 'v1.2.0', createdAt: '2026-02-14T00:00:00Z' },
        ],
        merges: [
          { mergedAt: '2025-08-29T00:00:00Z', targetedJourneys: [J] },
          { mergedAt: '2026-02-13T00:00:00Z', targetedJourneys: [J] },
        ],
        now: '2026-03-31T00:00:00Z',
      });
      expect(r.obligations.map((o) => o.reason)).toEqual(['full-audit-interval']);
      expect(r.dueDate).toBe('2026-03-01');
      expect(r.daysOverdue).toBe(30);
      expect(r.obligations[0].states).toEqual([...STATES]);
    });
  }
});

describe('computeJourneyAuditDue — new journey grace (AISDLC-1403 AC #5)', () => {
  for (const auditCadence of ['annually', 'quarterly', 'release-gated', 'continuous'] as const) {
    it(`${auditCadence}: not overdue on its declaredAt date with no audit`, () => {
      const r = overdue({
        auditCadence,
        declaredAt: '2026-05-04',
        tags: [{ name: 'v2.0.0', createdAt: '2026-05-04T08:00:00Z' }],
        merges: [{ mergedAt: '2026-05-04T07:00:00Z', targetedJourneys: [J] }],
        now: '2026-05-04T18:00:00Z',
      });
      expect(r.due.daysOverdue).toBeLessThan(0);
      expect(r.overdue.decision).toBeNull();
      expect(r.overdue.erho5Multiplier).toBe(1);
    });
  }
});

describe('release detection from releaseTagPattern (AISDLC-1403 AC #6)', () => {
  it(`default '${DEFAULT_RELEASE_TAG_PATTERN}' matches v1.2.0 but not nightly-1`, () => {
    expect(matchesReleaseTagPattern('v1.2.0')).toBe(true);
    expect(matchesReleaseTagPattern('nightly-1')).toBe(false);
    expect(matchesReleaseTagPattern('release-1.0', 'release-?.*')).toBe(true);
    expect(matchesReleaseTagPattern('release-10.0', 'release-?.?')).toBe(false);
  });

  const merges = [{ mergedAt: '2026-03-01T00:00:00Z', targetedJourneys: [J] }];

  it('a v1.2.0 tag is a release for a release-gated journey', () => {
    const tags = [{ name: 'v1.2.0', createdAt: '2026-03-05T00:00:00Z' }];
    expect(findJourneyReleaseDates({ journey: J, tags, merges })).toEqual(['2026-03-05']);
    const r = due({
      auditCadence: 'release-gated',
      audits: [audit('2026-01-01')],
      tags,
      merges,
      now: '2026-03-10T00:00:00Z',
    });
    expect(r.dueDate).toBe('2026-03-05');
    expect(r.daysOverdue).toBe(5);
  });

  it('a nightly-1 tag is not a release', () => {
    const tags = [{ name: 'nightly-1', createdAt: '2026-03-05T00:00:00Z' }];
    expect(findJourneyReleaseDates({ journey: J, tags, merges })).toEqual([]);
    const r = due({ auditCadence: 'release-gated', tags, merges, now: '2026-03-10T00:00:00Z' });
    expect(r.obligations.map((o) => o.reason)).toEqual(['full-audit-interval']);
  });

  it('a release whose merges do not target the journey sets no due date', () => {
    const tags = [
      { name: 'v1.0.0', createdAt: '2026-02-01T00:00:00Z' },
      { name: 'v1.1.0', createdAt: '2026-04-01T00:00:00Z' },
      { name: 'bad-date', createdAt: 'not-a-date' },
    ];
    const mixed = [
      { mergedAt: '2026-01-15T00:00:00Z', targetedJourneys: [J] },
      { mergedAt: '2026-03-15T00:00:00Z', targetedJourneys: ['acme/checkout'] },
      { mergedAt: 'not-a-date', targetedJourneys: [J] },
    ];
    expect(findJourneyReleaseDates({ journey: J, tags, merges: mixed })).toEqual(['2026-02-01']);
    expect(findJourneyMergeDates({ journey: J, merges: mixed })).toEqual(['2026-01-15']);
  });
});

describe('posture cadences filtered by accessibility regime (AISDLC-1403 AC #7)', () => {
  const annualJourney = {
    auditCadence: 'annually' as const,
    audits: [audit('2026-01-01')],
    merges: [{ mergedAt: '2026-05-01T00:00:00Z', targetedJourneys: [J] }],
    now: '2026-05-31T00:00:00Z',
  };

  it('defaults to the six accessibility regimes', () => {
    expect(DEFAULT_ACCESSIBILITY_REGIMES).toEqual([
      'Section-508',
      'EN-301-549',
      'EAA',
      'ADA-Title-II',
      'ADA-Title-III',
      'AODA',
    ]);
  });

  it('an EN-301-549 posture with continuous tightens an annually journey', () => {
    const postureCadences = accessibilityPostureCadences({
      regimes: [{ id: 'EN-301-549', auditFrequency: 'continuous' }],
    });
    expect(postureCadences).toEqual(['continuous']);
    const r = due({ ...annualJourney, postureCadences });
    expect(r.dueDate).toBe('2026-05-01');
    expect(r.daysOverdue).toBe(30);
    expect(r.obligations[0]).toMatchObject({ source: 'posture', reason: 'merge' });
  });

  it('a SOC2 posture with continuous does not', () => {
    const postureCadences = accessibilityPostureCadences({
      regimes: [{ id: 'SOC2-T2', auditFrequency: 'continuous' }],
    });
    expect(postureCadences).toEqual([]);
    const r = due({ ...annualJourney, postureCadences });
    expect(r.dueDate).toBe('2027-01-01');
    expect(r.daysOverdue).toBeLessThan(0);
  });

  it('an org-added regime id in accessibilityRegimes does', () => {
    const regimes = [{ id: 'ACME-A11Y-POLICY', auditFrequency: 'continuous' as const }];
    expect(accessibilityPostureCadences({ regimes })).toEqual([]);
    const postureCadences = accessibilityPostureCadences({
      regimes,
      accessibilityRegimes: ['ACME-A11Y-POLICY'],
    });
    expect(due({ ...annualJourney, postureCadences }).dueDate).toBe('2026-05-01');
  });

  it('maps annual to annually and on-demand to no due date', () => {
    expect(
      accessibilityPostureCadences({
        regimes: [
          { id: 'Section-508', auditFrequency: 'annual' },
          { id: 'EAA', auditFrequency: 'on-demand' },
          { id: 'AODA' },
        ],
      }),
    ).toEqual(['annually']);
    // An annual posture on a quarterly journey: the earlier date (quarterly) wins.
    const r = due({
      auditCadence: 'quarterly',
      postureCadences: ['annually'],
      audits: [audit('2026-01-01')],
      now: '2026-02-01T00:00:00Z',
    });
    expect(r.dueDate).toBe('2026-04-01');
    expect(r.obligations.map((o) => o.source)).toEqual(['journey', 'posture']);
  });
});

describe('addMonths', () => {
  it('clamps to the last day of the target month and crosses years', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2025-11-30', 3)).toBe('2026-02-28');
    expect(addMonths('2025-06-15', 12)).toBe('2026-06-15');
  });
});
