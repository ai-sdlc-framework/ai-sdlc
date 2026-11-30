/**
 * RFC-0018 Phase 4 — MetricSnapshot resource read API (OQ-5 resolution).
 *
 * Implements:
 *   AC #1: MetricSnapshot schema (spec/schemas/metric-snapshot.v1.schema.json)
 *   AC #2: MetricSnapshot read API — `getLatestMetricSnapshot(journey, metricId)`
 *   AC #3: Stale-metric detection (default 30d; per-Soul configurable) with
 *          `Decision: journey-metric-stale` + warn-and-unknown Cκ behavior
 *   AC #4: Graduated Eρ₅ degradation (0-30/30-60/60-90/90+ thresholds + Decisions)
 *   AC #5: Per-Soul `accessibility.auditOverdueGracePolicy` modes
 *   AC #6: RFC-0022 multi-posture composition (strictest cadence applies)
 *
 * ### OQ-5 design summary
 *
 * Operators supply MetricSnapshot resources from their analytics pipeline
 * (Mixpanel, Amplitude, Heap, internal-pipeline). The framework reads
 * `completion-rate` and other journey-success values; it does NOT compute
 * them from an analytics backend.
 *
 * Staleness: when `recordedAt` is older than `thresholdDays` (default 30),
 * the scorer treats the metric as an unknown input (warn-and-unknown, NOT
 * fail-closed). A `Decision: journey-metric-stale` is emitted for operator
 * batch review.
 *
 * ### OQ-6 design summary
 *
 * When a journey's accessibility audit is overdue, Eρ₅ degrades on this
 * graduated schedule (per-Soul policy `auditOverdueGracePolicy`):
 *
 *   Policy `graduated` (default):
 *     0–30d past cadence  → warn only  (`journey-audit-overdue-warn`)
 *     30–60d              → Eρ₅ -25%   (`journey-audit-overdue-graduated`)
 *     60–90d              → Eρ₅ -50%   (`journey-audit-overdue-graduated`)
 *     90d+                → effective block (`journey-audit-overdue-blocking`)
 *
 *   Policy `binary-30d`:
 *     0–30d → no impact (SOC2/HIPAA early-warning model)
 *     30d+  → immediate Eρ₅ fail
 *
 *   Policy `hard-block`:
 *     Immediate Eρ₅ fail at cadence+0d (strictest, no grace)
 *
 * ### Audit due dates (RFC-0018 OQ-6 v0.4 + v0.4.1, AISDLC-1403)
 *
 * `computeJourneyAuditDue` reads operator-recorded `AccessibilityAudit`
 * resources, the journey's `declaredAt`, release tags and targeting merges,
 * and the accessibility posture regimes, and returns the earliest outstanding
 * due date with the days overdue that feed `computeAuditOverdueErho5`.
 *
 * ### RFC-0022 multi-posture composition (AC #6)
 *
 * When the RFC-0022 compliance posture declares a stricter cadence than
 * the soul-default, the strictest constraint wins. This mirrors the
 * RFC-0030 OQ-13.3 UNION precedent for multi-posture composition.
 *
 * ### Decision-routing must-consume contract
 *
 * `getLatestMetricSnapshot` emits `decision: 'journey-metric-stale'` when a
 * snapshot is present but older than `thresholdDays`. Callers MUST inspect
 * `result.decision` and route it — typically to the RFC-0035 G0 batch-review
 * queue — before using `result.snapshot.spec.value` for Cκ scoring. Silently
 * dropping `result.decision` defeats the operator-visibility guarantee that
 * makes warn-and-unknown safe (non-fail-closed). A typed must-consume pattern:
 *
 *   ```ts
 *   const result = getLatestMetricSnapshot(journey, metricId, opts);
 *   if (result.decision) emitDecision(result.decision); // required
 *   if (result.freshness === 'fresh') useValue(result.snapshot!.spec.value);
 *   ```
 *
 * @see spec/rfcs/RFC-0018-in-soul-journey-pattern.md §10.1 OQ-5 + OQ-6
 * @see spec/schemas/metric-snapshot.v1.schema.json
 */

import { now as clockNow } from '../clock.js';

// ── MetricSnapshot types ───────────────────────────────────────────────

/**
 * A single journey success-metric snapshot as supplied by the operator's
 * analytics pipeline. Matches `spec/schemas/metric-snapshot.v1.schema.json`.
 */
export interface MetricSnapshot {
  /** Always 'ai-sdlc.io/v1alpha1'. */
  readonly apiVersion: 'ai-sdlc.io/v1alpha1';
  /** Always 'MetricSnapshot'. */
  readonly kind: 'MetricSnapshot';
  readonly metadata: {
    /**
     * Path-style journey URI.
     * Soul-scoped:    `<soul-id>/<journey-id>`
     * Variant-scoped: `<soul-id>/<variant-id>/<journey-id>`
     */
    readonly journey: string;
    /**
     * Metric identifier (kebab-case). MUST match a `successMetrics[].id`
     * on the parent journey declaration.
     * Examples: 'completion-rate', 'median-time-to-first-task-done'
     */
    readonly metricId: string;
    readonly labels?: Record<string, string>;
    readonly annotations?: Record<string, string>;
  };
  readonly spec: {
    /** Metric value. Unit convention shared between operator and framework. */
    readonly value: number;
    /**
     * ISO 8601 timestamp when this metric was recorded / sampled.
     * Used to compute staleness relative to `thresholdDays`.
     */
    readonly recordedAt: string;
    /**
     * Free-text analytics tool identifier.
     * Examples: 'mixpanel', 'amplitude', 'heap', 'internal-pipeline'
     */
    readonly sourceTool: string;
    /** Optional ISO 8601 window start (informational). */
    readonly windowStart?: string;
    /** Optional ISO 8601 window end (informational). */
    readonly windowEnd?: string;
  };
}

// ── Staleness config ───────────────────────────────────────────────────

/**
 * Staleness configuration for `journey.successMetrics.staleness`.
 * Matches the corresponding block in `journey-config.v1.schema.json`.
 */
export interface MetricStalenessConfig {
  /** Days after last MetricSnapshot before the metric is stale. Default 30. */
  readonly thresholdDays?: number;
}

/** Default staleness threshold per OQ-5 resolution (30 days). */
export const DEFAULT_STALENESS_THRESHOLD_DAYS = 30;

// ── Stale-metric result types ──────────────────────────────────────────

/**
 * Possible states for a metric lookup result.
 *
 * - `'fresh'`   — snapshot found AND within staleness threshold
 * - `'stale'`   — snapshot found BUT older than threshold (warn-and-unknown)
 * - `'missing'` — no snapshot found for the journey/metricId pair
 */
export type MetricFreshness = 'fresh' | 'stale' | 'missing';

/**
 * Result returned by `getLatestMetricSnapshot`.
 *
 * - When `freshness === 'fresh'`:  `snapshot` is populated; use `snapshot.spec.value`
 * - When `freshness === 'stale'`:  `snapshot` is populated but `decision` is emitted
 *   (warn-and-unknown — Cκ treats metric as unknown input, pipeline continues)
 * - When `freshness === 'missing'`: no snapshot; Cκ scores as unknown input
 */
export interface MetricSnapshotResult {
  /** Journey path URI (e.g. 'spry-engage/onboarding'). */
  readonly journey: string;
  /** Metric ID (e.g. 'completion-rate'). */
  readonly metricId: string;
  /** Freshness state. */
  readonly freshness: MetricFreshness;
  /** The matched snapshot (populated when freshness is 'fresh' or 'stale'). */
  readonly snapshot?: MetricSnapshot;
  /**
   * Decision emitted when `freshness === 'stale'`.
   * Value: `'journey-metric-stale'`.
   * Routing: RFC-0035 G0 (non-blocking batch review — warn-and-unknown, not fail-closed).
   */
  readonly decision?: 'journey-metric-stale';
  /** Days since `recordedAt` (populated when snapshot is present). */
  readonly ageInDays?: number;
  /** Staleness threshold in days that was applied. */
  readonly thresholdDays: number;
}

// ── MetricSnapshot read API ────────────────────────────────────────────

/**
 * Options for `getLatestMetricSnapshot`.
 */
export interface GetLatestMetricSnapshotOptions {
  /**
   * Collection of all MetricSnapshot records known to the framework.
   * Callers are responsible for loading these from their persistence layer
   * (filesystem, in-memory fixture, database) before calling.
   */
  readonly snapshots: readonly MetricSnapshot[];
  /**
   * Per-Soul staleness config (from the soul's `spec.journeyConfig.successMetrics.staleness`
   * or the org-wide `.ai-sdlc/journey-config.yaml` default).
   * When omitted, the default 30d threshold applies.
   */
  readonly stalenessConfig?: MetricStalenessConfig;
  /**
   * Reference "now" timestamp (ISO 8601). Defaults to `new Date().toISOString()`.
   * Provided for deterministic testing.
   */
  readonly now?: string;
}

/**
 * Retrieve the **latest** MetricSnapshot for the given journey + metricId pair
 * and classify it as fresh, stale, or missing.
 *
 * Selection: when multiple snapshots match, the one with the most recent
 * `spec.recordedAt` is returned (latest-wins). This covers the case where
 * the operator's pipeline emits snapshots on a periodic schedule.
 *
 * Staleness: `ageInDays = (now - recordedAt) / (1000 * 60 * 60 * 24)`.
 * When `ageInDays > thresholdDays`, the result carries:
 *   - `freshness: 'stale'`
 *   - `decision: 'journey-metric-stale'`
 *
 * This Decision routes through RFC-0035 G0 (non-blocking batch review):
 * the Cκ scorer treats a stale metric as an unknown input (same behavior as
 * `freshness: 'missing'`), NOT as a hard fail. The pipeline continues.
 *
 * @param journey   Path-style journey URI (e.g. 'spry-engage/onboarding')
 * @param metricId  Metric identifier (e.g. 'completion-rate')
 * @param options   Snapshot collection + optional per-Soul config
 */
export function getLatestMetricSnapshot(
  journey: string,
  metricId: string,
  options: GetLatestMetricSnapshotOptions,
): MetricSnapshotResult {
  const { snapshots, stalenessConfig, now } = options;
  const thresholdDays = stalenessConfig?.thresholdDays ?? DEFAULT_STALENESS_THRESHOLD_DAYS;
  const nowMs = now ? new Date(now).getTime() : Date.now();

  // Filter to snapshots matching this journey + metricId pair.
  const matching = snapshots.filter(
    (s) => s.metadata.journey === journey && s.metadata.metricId === metricId,
  );

  if (matching.length === 0) {
    return {
      journey,
      metricId,
      freshness: 'missing',
      thresholdDays,
    };
  }

  // Select the most recent by recordedAt (latest-wins).
  const latest = matching.reduce((best, candidate) => {
    const bestMs = new Date(best.spec.recordedAt).getTime();
    const candidateMs = new Date(candidate.spec.recordedAt).getTime();
    return candidateMs > bestMs ? candidate : best;
  });

  const recordedAtMs = new Date(latest.spec.recordedAt).getTime();
  // Guard: a future-dated recordedAt (recordedAt > now) would yield a negative
  // ageInDays, making the metric appear perpetually fresh and suppressing the
  // journey-metric-stale Decision. Clamp negative ages to stale so a
  // misconfigured analytics pipeline cannot silently defeat staleness checks.
  const rawAgeInDays = (nowMs - recordedAtMs) / (1000 * 60 * 60 * 24);
  const ageInDays = rawAgeInDays < 0 ? thresholdDays + 1 : rawAgeInDays;

  if (ageInDays > thresholdDays) {
    return {
      journey,
      metricId,
      freshness: 'stale',
      snapshot: latest,
      decision: 'journey-metric-stale',
      ageInDays,
      thresholdDays,
    };
  }

  return {
    journey,
    metricId,
    freshness: 'fresh',
    snapshot: latest,
    ageInDays,
    thresholdDays,
  };
}

// ── Accessibility cadence / Eρ₅ degradation ───────────────────────────

/**
 * Per-Soul policy for Eρ₅ degradation when the accessibility audit is overdue.
 * Matches `journey-config.v1.schema.json` `accessibility.auditOverdueGracePolicy`.
 *
 * - `'graduated'`  — default; progressive reduction matching Vanta/Drata/Secureframe pattern
 * - `'binary-30d'` — SOC2/HIPAA strict: no impact within 30d, then fail-closed
 * - `'hard-block'` — immediate fail at cadence+0d (no grace)
 */
export type AuditOverdueGracePolicy = 'graduated' | 'binary-30d' | 'hard-block';

/**
 * Eρ₅ impact tiers for graduated degradation.
 *
 * - `'warn'`           — Eρ₅ unchanged; Decision emitted for operator visibility
 * - `'reduced-25'`     — Eρ₅ multiplied by 0.75 (−25%)
 * - `'reduced-50'`     — Eρ₅ multiplied by 0.50 (−50%)
 * - `'effective-block'`— Eρ₅ set to 0 (admission blocked)
 */
export type Erho5Impact = 'warn' | 'reduced-25' | 'reduced-50' | 'effective-block';

/** Eρ₅ multiplier for each impact tier. */
export const ERHO5_MULTIPLIERS: Record<Erho5Impact, number> = {
  warn: 1.0,
  'reduced-25': 0.75,
  'reduced-50': 0.5,
  'effective-block': 0.0,
};

/**
 * Graduated thresholds configuration (days past audit cadence).
 * Matches `accessibility.graduatedThresholds` in `journey-config.v1.schema.json`.
 */
export interface GraduatedThresholds {
  /** Days past cadence at which 'warn' Decision fires. Default 0. */
  readonly warnAt?: number;
  /** Days past cadence at which −25% reduction fires. Default 30. */
  readonly reduced25At?: number;
  /** Days past cadence at which −50% reduction fires. Default 60. */
  readonly reduced50At?: number;
  /** Days past cadence at which effective-block fires. Default 90. */
  readonly effectiveBlockAt?: number;
}

/** Default graduated thresholds per OQ-6 resolution. */
export const DEFAULT_GRADUATED_THRESHOLDS: Required<GraduatedThresholds> = {
  warnAt: 0,
  reduced25At: 30,
  reduced50At: 60,
  effectiveBlockAt: 90,
};

/**
 * Decision kinds emitted for accessibility audit overdue events.
 * Routes through RFC-0035 G0 non-blocking pipeline contract.
 */
export type AuditOverdueDecision =
  | 'journey-audit-overdue-warn'
  | 'journey-audit-overdue-graduated'
  | 'journey-audit-overdue-blocking';

/**
 * Result of the Eρ₅ degradation calculation for an overdue accessibility audit.
 */
export interface AuditOverdueResult {
  /** Soul identifier for which the result was computed. */
  readonly soulId: string;
  /** Journey identifier. */
  readonly journeyId: string;
  /** Days the audit is past cadence (0 means exactly at cadence). */
  readonly daysOverdue: number;
  /** The grace policy that was applied. */
  readonly policy: AuditOverdueGracePolicy;
  /** Eρ₅ impact tier. */
  readonly impact: Erho5Impact;
  /**
   * Eρ₅ multiplier to apply to the base Eρ₅ score.
   * 1.0 = no impact; 0.75 = -25%; 0.50 = -50%; 0.0 = effective block.
   */
  readonly erho5Multiplier: number;
  /**
   * Decision to emit for this result.
   * `null` only when daysOverdue < 0 (audit not yet due). At daysOverdue >= 0
   * (cadence+0d — no grace) a Decision is emitted per the policy.
   */
  readonly decision: AuditOverdueDecision | null;
}

/**
 * Options for `computeAuditOverdueErho5`.
 */
export interface ComputeAuditOverdueOptions {
  /** Soul identifier for event attribution. */
  readonly soulId: string;
  /** Journey identifier for event attribution. */
  readonly journeyId: string;
  /**
   * Days the journey's audit is past its declared cadence.
   * 0 = exactly at cadence; positive = overdue; negative = not yet overdue.
   */
  readonly daysOverdue: number;
  /**
   * Per-Soul grace policy.
   * Defaults to `'graduated'`.
   */
  readonly policy?: AuditOverdueGracePolicy;
  /**
   * Per-org graduated threshold configuration.
   * Only used when `policy === 'graduated'`.
   * Defaults to `DEFAULT_GRADUATED_THRESHOLDS`.
   */
  readonly graduatedThresholds?: GraduatedThresholds;
}

/**
 * Compute the Eρ₅ impact and Decision for an overdue accessibility audit.
 *
 * Implements RFC-0018 §10.1 OQ-6 graduated Eρ₅ degradation:
 *
 * Policy `graduated` (default):
 *   - 0 ≤ daysOverdue < 30  → `warn`           (multiplier 1.0)
 *   - 30 ≤ daysOverdue < 60 → `reduced-25`     (multiplier 0.75)
 *   - 60 ≤ daysOverdue < 90 → `reduced-50`     (multiplier 0.50)
 *   - daysOverdue ≥ 90      → `effective-block` (multiplier 0.0)
 *
 * Policy `binary-30d` (SOC2/HIPAA strict):
 *   - daysOverdue < 30  → no impact (multiplier 1.0, no Decision)
 *   - daysOverdue ≥ 30  → `effective-block` (multiplier 0.0)
 *
 * Policy `hard-block` (HIPAA/PCI-DSS ultra-strict):
 *   - daysOverdue < 0   → no impact (multiplier 1.0, no Decision; not yet due)
 *   - daysOverdue ≥ 0   → `effective-block` (multiplier 0.0) — cadence+0d, no grace
 *
 * When `daysOverdue < 0`, returns multiplier 1.0 and `decision: null`
 * regardless of policy (audit is not yet due). At daysOverdue ≥ 0 each policy
 * emits its Decision (no implicit grace day).
 */
export function computeAuditOverdueErho5(options: ComputeAuditOverdueOptions): AuditOverdueResult {
  const { soulId, journeyId, daysOverdue, policy = 'graduated', graduatedThresholds } = options;

  // Strictly negative daysOverdue means the audit is not yet due — no impact
  // regardless of policy. Note: daysOverdue === 0 means "exactly at cadence
  // boundary (cadence+0d)" and is intentionally NOT caught here so the
  // policy-specific logic below can apply. In particular, `hard-block`
  // specifies "no grace at cadence+0d", meaning it must fire at daysOverdue=0.
  if (daysOverdue < 0) {
    return {
      soulId,
      journeyId,
      daysOverdue,
      policy,
      impact: 'warn',
      erho5Multiplier: 1.0,
      decision: null,
    };
  }

  if (policy === 'hard-block') {
    return {
      soulId,
      journeyId,
      daysOverdue,
      policy,
      impact: 'effective-block',
      erho5Multiplier: ERHO5_MULTIPLIERS['effective-block'],
      decision: 'journey-audit-overdue-blocking',
    };
  }

  if (policy === 'binary-30d') {
    const threshold = 30;
    if (daysOverdue < threshold) {
      // SOC2/HIPAA grace window: warn only, no Eρ₅ impact.
      return {
        soulId,
        journeyId,
        daysOverdue,
        policy,
        impact: 'warn',
        erho5Multiplier: 1.0,
        decision: 'journey-audit-overdue-warn',
      };
    }
    return {
      soulId,
      journeyId,
      daysOverdue,
      policy,
      impact: 'effective-block',
      erho5Multiplier: ERHO5_MULTIPLIERS['effective-block'],
      decision: 'journey-audit-overdue-blocking',
    };
  }

  // policy === 'graduated' (default)
  // Guard: NaN daysOverdue (e.g. from a division by zero or bad caller) must
  // not fall through to the warn/1.0 return at the bottom of the graduated
  // path, producing a fail-open result. Treat non-finite values as
  // effective-block (conservative) so the pipeline aborts rather than silently
  // continuing with an unknown overdue duration.
  if (!Number.isFinite(daysOverdue)) {
    return {
      soulId,
      journeyId,
      daysOverdue,
      policy,
      impact: 'effective-block',
      erho5Multiplier: ERHO5_MULTIPLIERS['effective-block'],
      decision: 'journey-audit-overdue-blocking',
    };
  }

  const thresholds = {
    warnAt: graduatedThresholds?.warnAt ?? DEFAULT_GRADUATED_THRESHOLDS.warnAt,
    reduced25At: graduatedThresholds?.reduced25At ?? DEFAULT_GRADUATED_THRESHOLDS.reduced25At,
    reduced50At: graduatedThresholds?.reduced50At ?? DEFAULT_GRADUATED_THRESHOLDS.reduced50At,
    effectiveBlockAt:
      graduatedThresholds?.effectiveBlockAt ?? DEFAULT_GRADUATED_THRESHOLDS.effectiveBlockAt,
  };

  if (daysOverdue >= thresholds.effectiveBlockAt) {
    return {
      soulId,
      journeyId,
      daysOverdue,
      policy,
      impact: 'effective-block',
      erho5Multiplier: ERHO5_MULTIPLIERS['effective-block'],
      decision: 'journey-audit-overdue-blocking',
    };
  }

  if (daysOverdue >= thresholds.reduced50At) {
    return {
      soulId,
      journeyId,
      daysOverdue,
      policy,
      impact: 'reduced-50',
      erho5Multiplier: ERHO5_MULTIPLIERS['reduced-50'],
      decision: 'journey-audit-overdue-graduated',
    };
  }

  if (daysOverdue >= thresholds.reduced25At) {
    return {
      soulId,
      journeyId,
      daysOverdue,
      policy,
      impact: 'reduced-25',
      erho5Multiplier: ERHO5_MULTIPLIERS['reduced-25'],
      decision: 'journey-audit-overdue-graduated',
    };
  }

  // daysOverdue >= warnAt (default 0) but below reduced25At
  return {
    soulId,
    journeyId,
    daysOverdue,
    policy,
    impact: 'warn',
    erho5Multiplier: 1.0,
    decision: 'journey-audit-overdue-warn',
  };
}

// ── RFC-0022 multi-posture cadence composition ─────────────────────────

/**
 * Audit cadence values from the journey declaration (RFC-0018 §5.2).
 * Ordered strictest → least strict for UNION selection.
 */
export type AuditCadence = 'continuous' | 'release-gated' | 'quarterly' | 'annually';

/**
 * Numeric strictness order for cadence values.
 * Higher = stricter (shorter audit interval).
 * Used by `resolveStrictestCadence` to pick the UNION result.
 */
export const AUDIT_CADENCE_STRICTNESS: Record<AuditCadence, number> = {
  continuous: 4,
  'release-gated': 3,
  quarterly: 2,
  annually: 1,
};

/**
 * Options for `resolveStrictestCadence`.
 */
export interface ResolveStrictestCadenceOptions {
  /**
   * Journey-level cadence declared in `accessibility.auditCadence`.
   */
  readonly journeyCadence: AuditCadence;
  /**
   * Cadences required by the active RFC-0022 compliance posture(s).
   * An empty array means no posture constraint — journey cadence is used as-is.
   * When multiple postures are active, all are included here.
   */
  readonly postureCadences: readonly AuditCadence[];
}

/**
 * Resolve the effective audit cadence by applying the strictest constraint
 * from the journey declaration and all active RFC-0022 compliance postures.
 *
 * RFC-0018 OQ-6 v0.4 replaces ranking cadences by strictness with the
 * earliest due date across cadences; `computeJourneyAuditDue` implements that.
 *
 * This implements RFC-0018 AC #6 + RFC-0030 OQ-13.3 UNION precedent:
 * the strictest constraint among all active postures and the journey's own
 * declaration wins.
 *
 * @example
 * // Journey declares 'annually', but SOC2 posture requires 'quarterly'
 * resolveStrictestCadence({
 *   journeyCadence: 'annually',
 *   postureCadences: ['quarterly'],
 * })
 * // → 'quarterly' (posture wins — stricter)
 *
 * @example
 * // Journey declares 'continuous' (strictest possible)
 * resolveStrictestCadence({
 *   journeyCadence: 'continuous',
 *   postureCadences: ['quarterly', 'annually'],
 * })
 * // → 'continuous' (journey wins — already strictest)
 */
export function resolveStrictestCadence(options: ResolveStrictestCadenceOptions): AuditCadence {
  const { journeyCadence, postureCadences } = options;

  const all: AuditCadence[] = [journeyCadence, ...postureCadences];

  // UNION = strictest (highest strictness number wins).
  return all.reduce((strictest, candidate) => {
    const currentOrder = AUDIT_CADENCE_STRICTNESS[strictest] ?? 0;
    const candidateOrder = AUDIT_CADENCE_STRICTNESS[candidate] ?? 0;
    return candidateOrder > currentOrder ? candidate : strictest;
  });
}

/**
 * Options for `resolveStrictestGracePolicy`.
 */
export interface ResolveStrictestGracePolicyOptions {
  /**
   * Per-Soul grace policy from `accessibility.auditOverdueGracePolicy`.
   * Defaults to `'graduated'`.
   */
  readonly soulPolicy?: AuditOverdueGracePolicy;
  /**
   * Grace policies required by the active RFC-0022 compliance postures.
   * An empty array means no posture constraint — soul policy is used as-is.
   * SOC2/HIPAA postures typically impose 'binary-30d' or 'hard-block'.
   */
  readonly posturesPolicies: readonly AuditOverdueGracePolicy[];
}

/**
 * Policy strictness order (higher = stricter).
 */
export const GRACE_POLICY_STRICTNESS: Record<AuditOverdueGracePolicy, number> = {
  graduated: 1,
  'binary-30d': 2,
  'hard-block': 3,
};

/**
 * Resolve the effective grace policy by picking the STRICTEST among the
 * soul-level policy and all active RFC-0022 compliance posture policies.
 *
 * RFC-0022 + RFC-0018 AC #6: multi-posture UNION → strictest applies.
 *
 * @example
 * // Soul defaults to 'graduated'; SOC2 posture requires 'binary-30d'
 * resolveStrictestGracePolicy({
 *   soulPolicy: 'graduated',
 *   posturesPolicies: ['binary-30d'],
 * })
 * // → 'binary-30d' (posture wins — stricter)
 */
export function resolveStrictestGracePolicy(
  options: ResolveStrictestGracePolicyOptions,
): AuditOverdueGracePolicy {
  const { soulPolicy = 'graduated', posturesPolicies } = options;
  const all: AuditOverdueGracePolicy[] = [soulPolicy, ...posturesPolicies];
  return all.reduce((strictest, candidate) => {
    const currentOrder = GRACE_POLICY_STRICTNESS[strictest] ?? 0;
    const candidateOrder = GRACE_POLICY_STRICTNESS[candidate] ?? 0;
    return candidateOrder > currentOrder ? candidate : strictest;
  });
}

// ── Accessibility audit due dates (RFC-0018 OQ-6 v0.4 + v0.4.1) ────────

/**
 * Operator-recorded accessibility audit (RFC-0018 OQ-6 Engineering amendment
 * v0.4.1 item 1). Matches `spec/schemas/accessibility-audit.v1.schema.json`.
 * The framework reads the date, scope and covered states; it does not verify
 * the audit (the RFC-0022 `attestedBy` model).
 */
export interface AccessibilityAudit {
  readonly apiVersion: 'ai-sdlc.io/v1alpha1';
  readonly kind: 'AccessibilityAudit';
  readonly metadata: {
    /** Path-style journey URI, as on MetricSnapshot. */
    readonly journey: string;
    readonly labels?: Record<string, string>;
    readonly annotations?: Record<string, string>;
  };
  readonly spec: {
    /** Date (`YYYY-MM-DD`) the audit was completed. */
    readonly auditedAt: string;
    /** `full` covers every state; `partial` covers `statesCovered` only. */
    readonly scope: 'full' | 'partial';
    /** Required when `scope` is `partial`; every id is a state of the journey. */
    readonly statesCovered?: readonly string[];
    readonly auditor: string;
    readonly reportUrl: string;
  };
}

/**
 * Check an audit against the journey it names, beyond what the JSON Schema
 * can see: the URI matches and every `statesCovered` id is a state of the
 * journey. Returns one message per problem; empty when the audit is valid.
 *
 * @param audit    The recorded audit (already schema-valid).
 * @param journey  The journey URI and its declared state ids.
 */
export function validateAccessibilityAudit(
  audit: AccessibilityAudit,
  journey: { readonly uri: string; readonly states: readonly string[] },
): string[] {
  const problems: string[] = [];
  if (audit.metadata.journey !== journey.uri) {
    problems.push(
      `AccessibilityAudit names journey '${audit.metadata.journey}', not '${journey.uri}'.`,
    );
  }
  if (audit.spec.scope === 'partial' && !audit.spec.statesCovered?.length) {
    problems.push(
      `AccessibilityAudit for '${journey.uri}' has scope 'partial' but no statesCovered.`,
    );
  }
  const known = new Set(journey.states);
  for (const state of audit.spec.statesCovered ?? []) {
    if (!known.has(state)) {
      problems.push(
        `AccessibilityAudit for '${journey.uri}' covers state '${state}', which is not a ` +
          `state of the journey (states: ${journey.states.join(', ')}).`,
      );
    }
  }
  return problems;
}

/** A merged PR and the journeys its work item targets (`targetedJourneys`). */
export interface JourneyTargetingMerge {
  /** ISO 8601 date or timestamp the PR was merged. */
  readonly mergedAt: string;
  /** Journey URIs from the work item's `targetedJourneys[]`. */
  readonly targetedJourneys: readonly string[];
}

/** A git tag and the date it was created. */
export interface ReleaseTagInput {
  readonly name: string;
  /** ISO 8601 date or timestamp of the tag. */
  readonly createdAt: string;
}

/** Default `accessibility.releaseTagPattern` (RFC-0018 v0.4.1 §10.1). */
export const DEFAULT_RELEASE_TAG_PATTERN = 'v*';

/**
 * RFC-0022 regime ids whose `auditFrequency` feeds the earliest-due-date rule
 * by default (RFC-0018 OQ-6 v0.4.1 item 4). Orgs extend the list with
 * `accessibility.accessibilityRegimes` in `journey-config`.
 */
export const DEFAULT_ACCESSIBILITY_REGIMES: readonly string[] = [
  'Section-508',
  'EN-301-549',
  'EAA',
  'ADA-Title-II',
  'ADA-Title-III',
  'AODA',
];

/** Months between audits for the calendar cadences. */
const CALENDAR_CADENCE_MONTHS = { quarterly: 3, annually: 12 } as const;

/** For `release-gated` and `continuous`, a full audit is due this long after the last full one. */
const FULL_AUDIT_INTERVAL_MONTHS = 12;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * True when a git tag name matches a `releaseTagPattern` glob. `*` matches
 * any run of characters and `?` one character; everything else is literal and
 * the whole name must match.
 */
export function matchesReleaseTagPattern(
  tagName: string,
  pattern: string = DEFAULT_RELEASE_TAG_PATTERN,
): boolean {
  const source = pattern
    .split('')
    .map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${source}$`).test(tagName);
}

/**
 * Release dates that ship work targeting the journey (RFC-0018 OQ-6 v0.4.1
 * item 2). A release is a tag matching `releaseTagPattern`; the work it ships
 * is the targeting merges after the previous matching tag and up to this one.
 * A release with no targeting merge sets no due date. Returns `YYYY-MM-DD`
 * dates, oldest first.
 */
export function findJourneyReleaseDates(options: {
  readonly journey: string;
  readonly tags: readonly ReleaseTagInput[];
  readonly merges: readonly JourneyTargetingMerge[];
  readonly releaseTagPattern?: string;
}): string[] {
  const { journey, tags, merges, releaseTagPattern = DEFAULT_RELEASE_TAG_PATTERN } = options;
  const releases = tags
    .filter((t) => matchesReleaseTagPattern(t.name, releaseTagPattern))
    .map((t) => ({ name: t.name, at: Date.parse(t.createdAt) }))
    .filter((t) => Number.isFinite(t.at))
    .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
  const mergeTimes = merges
    .filter((m) => m.targetedJourneys.includes(journey))
    .map((m) => Date.parse(m.mergedAt))
    .filter((at) => Number.isFinite(at));

  const dates: string[] = [];
  let previous = Number.NEGATIVE_INFINITY;
  for (const release of releases) {
    if (mergeTimes.some((at) => at > previous && at <= release.at)) {
      dates.push(toDateString(release.at));
    }
    previous = release.at;
  }
  return dates;
}

/**
 * Merge dates of PRs whose work item targets the journey, the due dates of a
 * `continuous` cadence (RFC-0018 OQ-6 v0.4.1 item 2). `YYYY-MM-DD`, oldest first.
 */
export function findJourneyMergeDates(options: {
  readonly journey: string;
  readonly merges: readonly JourneyTargetingMerge[];
}): string[] {
  return options.merges
    .filter((m) => m.targetedJourneys.includes(options.journey))
    .map((m) => Date.parse(m.mergedAt))
    .filter((at) => Number.isFinite(at))
    .sort((a, b) => a - b)
    .map(toDateString);
}

/** The fields of an RFC-0022 regime this rule reads. */
export interface PostureRegimeInput {
  readonly id: string;
  readonly auditFrequency?: 'annual' | 'continuous' | 'on-demand';
}

/**
 * Audit cadences that active RFC-0022 posture regimes add to a journey
 * (RFC-0018 OQ-6 v0.4 + v0.4.1 item 4). Only regimes whose id is in the
 * accessibility regime list count (the defaults plus `accessibilityRegimes`);
 * `annual` maps to `annually`, `continuous` to `continuous`, and `on-demand`
 * (or no `auditFrequency`) sets no due date.
 */
export function accessibilityPostureCadences(options: {
  readonly regimes: readonly PostureRegimeInput[];
  /** Org additions from `journey-config` `accessibility.accessibilityRegimes`. */
  readonly accessibilityRegimes?: readonly string[];
}): AuditCadence[] {
  const allowed = new Set([
    ...DEFAULT_ACCESSIBILITY_REGIMES,
    ...(options.accessibilityRegimes ?? []),
  ]);
  const cadences = new Set<AuditCadence>();
  for (const regime of options.regimes) {
    if (!allowed.has(regime.id)) continue;
    if (regime.auditFrequency === 'annual') cadences.add('annually');
    if (regime.auditFrequency === 'continuous') cadences.add('continuous');
  }
  return [...cadences];
}

/** Why an audit falls due. */
export type AuditDueReason =
  | 'calendar'
  | 'release'
  | 'merge'
  /** release-gated / continuous: a full audit 12 months after the last full one. */
  | 'full-audit-interval';

/** One outstanding audit due date. */
export interface AuditObligation {
  /** `journey` for the journey's own cadence, `posture` for an RFC-0022 regime. */
  readonly source: 'journey' | 'posture';
  readonly cadence: AuditCadence;
  readonly reason: AuditDueReason;
  /** `YYYY-MM-DD` date the audit falls due. */
  readonly dueDate: string;
  /**
   * States the audit must cover to clear this due date. Empty for a release
   * or merge, which any later audit clears: its scope is the operator's
   * record of the states the release or change touched (OQ-6 v0.4 item 2).
   */
  readonly states: readonly string[];
}

/** Options for `computeJourneyAuditDue`. */
export interface ComputeJourneyAuditDueOptions {
  /** Path-style journey URI (e.g. 'spry-engage/onboarding'). */
  readonly journey: string;
  /** State ids declared on the journey. */
  readonly states: readonly string[];
  /** Journey `declaredAt` (`YYYY-MM-DD`); counts as a full audit on that date. */
  readonly declaredAt: string;
  /** Journey `accessibility.auditCadence`. */
  readonly auditCadence: AuditCadence;
  /** Recorded audits; those for other journeys are ignored. */
  readonly audits: readonly AccessibilityAudit[];
  /** Cadences from `accessibilityPostureCadences`. */
  readonly postureCadences?: readonly AuditCadence[];
  /** Git tags, for `release-gated`. */
  readonly tags?: readonly ReleaseTagInput[];
  /** Merged PRs with their `targetedJourneys`, for `release-gated` and `continuous`. */
  readonly merges?: readonly JourneyTargetingMerge[];
  /** `accessibility.releaseTagPattern` from `journey-config`. Default `v*`. */
  readonly releaseTagPattern?: string;
  /** Reference "now" (ISO 8601). Defaults to the clock seam. */
  readonly now?: string;
}

/** Result of `computeJourneyAuditDue`. */
export interface JourneyAuditDueResult {
  readonly journey: string;
  /** Earliest outstanding due date across the journey and posture cadences. */
  readonly dueDate: string;
  /**
   * Whole days from `dueDate` to today (UTC). Negative when the audit is not
   * yet due, 0 on the due date. Feeds `computeAuditOverdueErho5`.
   */
  readonly daysOverdue: number;
  /** Every outstanding due date, earliest first. */
  readonly obligations: readonly AuditObligation[];
}

/**
 * Compute when a journey's accessibility audit falls due (RFC-0018 OQ-6 v0.4
 * amendment items 2-3 and the v0.4.1 Engineering amendment).
 *
 * - `declaredAt` counts as a full audit, so a new journey is not overdue.
 * - `annually` / `quarterly`: due 12 / 3 months after the last audit, tracked
 *   per state; a partial audit moves only the states it covers, a full audit
 *   moves them all.
 * - `release-gated`: due on each release date that ships targeting work;
 *   `continuous`: due on each targeting merge date. Any audit on or after that
 *   date clears it. A full audit is also due 12 months after the last full
 *   one, whatever partial audits happened in between.
 * - Posture cadences (`accessibilityPostureCadences`) add their own due
 *   dates; the earliest outstanding date wins (no ranking by strictness).
 *
 * Audits dated after today are ignored until their date arrives.
 */
export function computeJourneyAuditDue(
  options: ComputeJourneyAuditDueOptions,
): JourneyAuditDueResult {
  const {
    journey,
    states,
    declaredAt,
    auditCadence,
    postureCadences = [],
    tags = [],
    merges = [],
    releaseTagPattern,
  } = options;
  const today = (options.now ?? clockNow().toISOString()).slice(0, 10);

  // The declaration date is the implied first full audit.
  const audits: { readonly date: string; readonly covers: readonly string[] | 'all' }[] = [
    { date: declaredAt, covers: 'all' },
    ...options.audits
      .filter((a) => a.metadata.journey === journey && a.spec.auditedAt.slice(0, 10) <= today)
      .map((a) => ({
        date: a.spec.auditedAt.slice(0, 10),
        covers: a.spec.scope === 'full' ? ('all' as const) : (a.spec.statesCovered ?? []),
      })),
  ];
  const lastAuditOf = (state: string): string =>
    audits
      .filter((a) => a.covers === 'all' || a.covers.includes(state))
      .reduce((latest, a) => (a.date > latest ? a.date : latest), declaredAt);
  const lastFullAudit = audits
    .filter((a) => a.covers === 'all')
    .reduce((latest, a) => (a.date > latest ? a.date : latest), declaredAt);
  const lastAnyAudit = audits.reduce(
    (latest, a) => (a.date > latest ? a.date : latest),
    declaredAt,
  );

  const obligations: AuditObligation[] = [];
  const addCadence = (cadence: AuditCadence, source: AuditObligation['source']): void => {
    if (cadence === 'quarterly' || cadence === 'annually') {
      const byDue = new Map<string, string[]>();
      for (const state of states) {
        const due = addMonths(lastAuditOf(state), CALENDAR_CADENCE_MONTHS[cadence]);
        byDue.set(due, [...(byDue.get(due) ?? []), state]);
      }
      // A journey with no declared states (schema-invalid) still falls due.
      if (states.length === 0) {
        byDue.set(addMonths(lastFullAudit, CALENDAR_CADENCE_MONTHS[cadence]), []);
      }
      for (const [dueDate, dueStates] of byDue) {
        obligations.push({ source, cadence, reason: 'calendar', dueDate, states: dueStates });
      }
      return;
    }
    const eventDates =
      cadence === 'release-gated'
        ? findJourneyReleaseDates({ journey, tags, merges, releaseTagPattern })
        : findJourneyMergeDates({ journey, merges });
    const reason: AuditDueReason = cadence === 'release-gated' ? 'release' : 'merge';
    for (const dueDate of new Set(eventDates)) {
      // An audit on or after the release / merge date clears it.
      if (lastAnyAudit >= dueDate) continue;
      obligations.push({ source, cadence, reason, dueDate, states: [] });
    }
    if (source === 'journey') {
      obligations.push({
        source,
        cadence,
        reason: 'full-audit-interval',
        dueDate: addMonths(lastFullAudit, FULL_AUDIT_INTERVAL_MONTHS),
        states: [...states],
      });
    }
  };

  addCadence(auditCadence, 'journey');
  for (const cadence of new Set(postureCadences)) addCadence(cadence, 'posture');

  obligations.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const dueDate = obligations[0].dueDate;
  return {
    journey,
    dueDate,
    daysOverdue: Math.round((Date.parse(today) - Date.parse(dueDate)) / DAY_MS),
    obligations,
  };
}

/**
 * Due date plus the OQ-6 graduated Eρ₅ result for one journey: the days
 * overdue from `computeJourneyAuditDue` feed `computeAuditOverdueErho5`.
 */
export function computeJourneyAuditOverdue(
  options: ComputeJourneyAuditDueOptions & {
    readonly soulId: string;
    readonly journeyId: string;
    readonly policy?: AuditOverdueGracePolicy;
    readonly graduatedThresholds?: GraduatedThresholds;
  },
): { readonly due: JourneyAuditDueResult; readonly overdue: AuditOverdueResult } {
  const due = computeJourneyAuditDue(options);
  const overdue = computeAuditOverdueErho5({
    soulId: options.soulId,
    journeyId: options.journeyId,
    daysOverdue: due.daysOverdue,
    policy: options.policy,
    graduatedThresholds: options.graduatedThresholds,
  });
  return { due, overdue };
}

/** `YYYY-MM-DD` (UTC) of an epoch-ms instant. */
function toDateString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Add calendar months to a `YYYY-MM-DD` date, clamping to the month's last day. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const monthIndex = m - 1 + months;
  const year = y + Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return toDateString(Date.UTC(year, month, Math.min(d, lastDay)));
}
