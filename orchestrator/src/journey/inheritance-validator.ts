/**
 * RFC-0018 Phase 1 — Journey Inheritance Validator.
 *
 * Implements RFC-0018 §5.3 bounded-inheritance enforcement for journey
 * declarations on Soul DIDs and Variants. When a violation is detected the
 * validator emits a `JourneyInheritanceViolation` event (RFC-0008 §C5).
 *
 * Covers the following AC items (AISDLC-465):
 *   AC #5: JourneyInheritanceViolation event emitted for all 5 violation classes.
 *   AC #7: Journey count thresholds emit Decisions (journey-count-soft-warning at >=10;
 *           journey-count-hard-limit-exceeded at >=50).
 *   AC #8: State count thresholds emit Decisions (journey-state-count-soft-warning at >=12
 *           with v1-workaround message; journey-state-count-hard-limit-exceeded at >=100).
 *   AC #9: Nested journeys[] rejected at schema validation (schema-enforced flat, OQ-3).
 *  AC #10: Decision: journey-sub-flow-activation-request Stage A counter wired.
 *
 * ### Bounded inheritance (§5.3)
 *
 * Journeys MUST NOT attempt to override the following fields inherited from
 * the parent Soul DID (or Variant when scope=variant):
 *
 *   1. `complianceRegimes`    — per-soul (locked at soul/variant level)
 *   2. `targetAudience`       — inherits from soul or variant
 *   3. `substrateInvariants`  — locked at soul level
 *   4. `complianceFloor`      — when scope=variant, MUST be 'inherit' (never a custom value)
 *   5. `wcagLevel` lowering   — journeys MAY raise WCAG above parent but NEVER lower it
 *   6. `wcagVersion` lowering — journeys MAY declare a later WCAG version than the
 *                               parent but NEVER an earlier one (RFC-0018 v0.4 §5.3).
 *                               Level and version are checked separately.
 *
 * ### v0.4 declaration shape (RFC-0018 v0.4 §5.4, §6.3)
 *
 * Metric ids are unique within a journey (`DuplicateJourneyMetricId`). A
 * declaration still in the v0.3 shape (`conformanceTarget` below 100,
 * `wcagVersion: 3.0`, no `auditCadence`, metrics with `targetSeconds` or
 * without `unit` / `direction`) is rejected with one
 * `JourneyV03DeclarationRejected` event naming each offending field and its
 * v0.4 replacement (AISDLC-1400). A journey without `declaredAt` (v0.4.1) is
 * reported the same way.
 *
 * ### Declaration date (RFC-0018 v0.4.1 OQ-6 Engineering amendment item 3)
 *
 * `declaredAt` counts as the journey's first accessibility audit. A future
 * date is rejected (`JourneyDeclaredAtInvalid`), and
 * `compareJourneyDeclarationRevisions` compares the PR base and head
 * declarations to reject any change of `declaredAt` on a journey that already
 * exists (`JourneyDeclaredAtChanged`). A new journey on the head passes.
 *
 * ### Additional criteria (RFC-0018 v0.4.1 §5.3, OQ-7 Engineering amendment item 2)
 *
 * Each `accessibility.additionalCriteria` entry MUST exist in the declared WCAG
 * version and sit above the declared level; at `wcagLevel: AAA` the list MUST be
 * empty. Checked against the vendored table generated from W3C's `wcag.json`
 * (`wcag-criteria-table.ts`); a failing entry emits
 * `JourneyAdditionalCriterionInvalid` (blocking).
 *
 * ### `wcag-version-not-latest` (OQ-7 Engineering amendment item 1)
 *
 * `compareJourneyDeclarationRevisions` emits the advisory (non-blocking
 * `JourneyWcagVersionNotLatest`) when a PR adds a journey at an
 * older-than-latest version or changes a journey's `wcagVersion` to one. An
 * unchanged journey and the scoring pass emit nothing.
 *
 * ### Count + state limits (OQ-1, OQ-2)
 *
 * Per-org configurable via `.ai-sdlc/journey-config.yaml`:
 *   journey.limits.softWarnAt (default 10) / journey.limits.hardLimit (default 50)
 *   journey.stateLimits.softWarnAt (default 12) / journey.stateLimits.hardLimit (default 100)
 *
 * ### Nested-journey rejection (OQ-3)
 *
 * Schema-enforced flat: a journey declaration MUST NOT contain a `journeys[]`
 * field. Emits `NestedJourneyRejected` (blocking).
 *
 * ### Sub-flow activation counter (OQ-3)
 *
 * Tracks distinct adopter requests for journey-sub-flow activation. When a
 * journey declaration contains a nested `journeys[]` field, the validator:
 *   1. Emits `NestedJourneyRejected` (blocking).
 *   2. Records the request in the sub-flow activation counter.
 *   3. When distinctAdopterCount >= threshold (default 2), marks
 *      `promotedToOperatorReview: true` in the counter result, signalling
 *      that a follow-on RFC discussion should be surfaced.
 *
 * @see spec/rfcs/RFC-0018-in-soul-journey-pattern.md §5.3 + §10.1
 * @see orchestrator/src/variant/inheritance-validator.ts — parallel RFC-0017 validator
 */

import { now as clockNow } from '../clock.js';
import { evaluateWcagVersion, type WcagVersionNotLatestDecision } from '../journey-sa2-router.js';
import { WCAG_CRITERIA, type WcagCriterion } from './wcag-criteria-table.js';

// ── Inherited (locked) field names per RFC-0018 §5.3 ──────────────────────────

/**
 * Field names that are INHERITED from the parent Soul DID and cannot be
 * overridden by any journey declaration. Attempting to declare these on a
 * journey triggers a `JourneyInheritanceViolation`.
 *
 * Note: `complianceFloor` is validated separately (it must be 'inherit' when
 * scope=variant, not merely absent) — see `validateComplianceFloor`.
 */
export const JOURNEY_INHERITED_LOCKED_FIELDS = [
  'complianceRegimes',
  'targetAudience',
  'substrateInvariants',
] as const;

export type JourneyInheritedLockedField = (typeof JOURNEY_INHERITED_LOCKED_FIELDS)[number];

// ── WCAG level ordering ────────────────────────────────────────────────────────

/**
 * Numeric ordering for WCAG levels. Higher = stricter.
 * Used to detect lowering of WCAG level below parent.
 */
export const WCAG_LEVEL_ORDER: Record<string, number> = {
  A: 1,
  AA: 2,
  AAA: 3,
};

/**
 * Numeric ordering for WCAG versions. Later = higher. Content conforming to a
 * later 2.x version also conforms to the earlier ones, so a later version is
 * never a weaker floor (RFC-0018 v0.4 §5.3).
 */
export const WCAG_VERSION_ORDER: Record<string, number> = {
  '2.0': 1,
  '2.1': 2,
  '2.2': 3,
};

// ── Event types ────────────────────────────────────────────────────────────────

/**
 * Discriminated event kind for journey-level events emitted to events.jsonl.
 */
export type JourneyEventKind =
  | 'JourneyInheritanceViolation'
  | 'JourneyCountSoftWarning'
  | 'JourneyCountHardLimitExceeded'
  | 'JourneyStateCountSoftWarning'
  | 'JourneyStateCountHardLimitExceeded'
  | 'NestedJourneyRejected'
  | 'DuplicateJourneyMetricId'
  | 'JourneyV03DeclarationRejected'
  | 'JourneyDeclaredAtInvalid'
  | 'JourneyDeclaredAtChanged'
  | 'JourneyAdditionalCriterionInvalid'
  | 'JourneyWcagVersionNotLatest';

/**
 * The 5 violation classes per RFC-0018 §5.3 bounded inheritance.
 *
 * Each violation class corresponds to a field (or semantic constraint)
 * that a journey may NOT override from its parent Soul DID or Variant.
 */
export type JourneyViolationClass =
  | 'complianceRegimes'
  | 'targetAudience'
  | 'substrateInvariants'
  | 'complianceFloor'
  | 'wcagLevel-lowered-below-parent'
  | 'wcagVersion-earlier-than-parent';

/**
 * Emitted when a journey attempts to override an inherited locked field per
 * RFC-0018 §5.3. This is an Engineering vertex error (RFC-0008 §C5).
 *
 * The result is `blocking: true` — the declaring Soul DID is invalid until
 * the offending override is removed.
 */
export interface JourneyInheritanceViolation {
  readonly kind: 'JourneyInheritanceViolation';
  /** Identifier of the Soul DID that contains the offending journey. */
  readonly soulId: string;
  /** The journey's `id` field value. */
  readonly journeyId: string;
  /** The violation class (which inheritance constraint was broken). */
  readonly violationClass: JourneyViolationClass;
  /** Human-readable description of the violation. */
  readonly message: string;
  /** Always true — inheritance violations are blocking errors. */
  readonly blocking: true;
  readonly timestamp: string;
}

/**
 * Non-blocking warning emitted when a Soul DID's journey count reaches the
 * soft-warn threshold (default 10 per OQ-1). Routes through Decision Catalog
 * as `Decision: journey-count-soft-warning` for operator batch review.
 */
export interface JourneyCountSoftWarning {
  readonly kind: 'JourneyCountSoftWarning';
  readonly soulId: string;
  readonly journeyCount: number;
  readonly threshold: number;
  readonly message: string;
  readonly blocking: false;
  readonly timestamp: string;
}

/**
 * Hard-blocking rejection emitted when a Soul DID's journey count reaches the
 * hard limit (default 50 per OQ-1). The Soul DID declaration is rejected.
 * Routes through Decision Catalog as `Decision: journey-count-hard-limit-exceeded`
 * plus a clarification task.
 */
export interface JourneyCountHardLimitExceeded {
  readonly kind: 'JourneyCountHardLimitExceeded';
  readonly soulId: string;
  readonly journeyCount: number;
  readonly limit: number;
  readonly message: string;
  readonly blocking: true;
  readonly timestamp: string;
}

/**
 * Non-blocking warning emitted when a journey's state count reaches the
 * soft-warn threshold (default 12 per OQ-2). Includes concrete v1 workaround
 * message pointing at the split-journeys pattern.
 */
export interface JourneyStateCountSoftWarning {
  readonly kind: 'JourneyStateCountSoftWarning';
  readonly soulId: string;
  readonly journeyId: string;
  readonly stateCount: number;
  readonly threshold: number;
  readonly message: string;
  readonly v1WorkaroundMessage: string;
  readonly blocking: false;
  readonly timestamp: string;
}

/**
 * Hard-blocking rejection emitted when a journey's state count reaches the
 * hard limit (default 100 per OQ-2). This is a sanity guard (typo /
 * runaway-loop), NOT an architectural constraint.
 */
export interface JourneyStateCountHardLimitExceeded {
  readonly kind: 'JourneyStateCountHardLimitExceeded';
  readonly soulId: string;
  readonly journeyId: string;
  readonly stateCount: number;
  readonly limit: number;
  readonly message: string;
  readonly blocking: true;
  readonly timestamp: string;
}

/**
 * Emitted when a nested `journeys[]` field is detected inside a journey
 * declaration. Schema-enforced flat per RFC-0018 OQ-3. Blocking.
 */
export interface NestedJourneyRejected {
  readonly kind: 'NestedJourneyRejected';
  readonly soulId: string;
  readonly journeyId: string;
  readonly message: string;
  readonly blocking: true;
  readonly timestamp: string;
}

/**
 * Emitted when a journey declares two success metrics with the same id
 * (RFC-0018 v0.4 §5.4: metric ids are unique within the journey). Blocking.
 */
export interface DuplicateJourneyMetricId {
  readonly kind: 'DuplicateJourneyMetricId';
  readonly soulId: string;
  readonly journeyId: string;
  readonly metricId: string;
  readonly message: string;
  readonly blocking: true;
  readonly timestamp: string;
}

/** One v0.3-shaped field on a journey declaration and its v0.4 replacement. */
export interface JourneyV03Field {
  /** Path of the offending field, e.g. `accessibility.conformanceTarget`. */
  readonly field: string;
  /** What to declare instead under RFC-0018 v0.4 (§6.3 migration). */
  readonly replacement: string;
}

/**
 * Emitted when a journey declaration still uses the RFC-0018 v0.3 shape
 * (§6.3 migration). One event per journey lists every offending field with
 * its v0.4 replacement. Blocking.
 */
export interface JourneyV03DeclarationRejected {
  readonly kind: 'JourneyV03DeclarationRejected';
  readonly soulId: string;
  readonly journeyId: string;
  readonly fields: readonly JourneyV03Field[];
  readonly message: string;
  readonly blocking: true;
  readonly timestamp: string;
}

/**
 * Emitted when a journey's `declaredAt` is not a calendar date or lies after
 * today (RFC-0018 v0.4.1 §5.2: MUST NOT be in the future). A future date
 * would push the implied first audit, and so every due date, forward. Blocking.
 */
export interface JourneyDeclaredAtInvalid {
  readonly kind: 'JourneyDeclaredAtInvalid';
  readonly soulId: string;
  readonly journeyId: string;
  readonly declaredAt: string;
  readonly message: string;
  readonly blocking: true;
  readonly timestamp: string;
}

/**
 * Emitted by `compareJourneyDeclarationRevisions` when a PR changes the
 * `declaredAt` of a journey that exists on the base (RFC-0018 v0.4.1 §5.2:
 * MUST NOT change once the journey exists). Moving the date forward would
 * reset the audit clock. Blocking.
 */
export interface JourneyDeclaredAtChanged {
  readonly kind: 'JourneyDeclaredAtChanged';
  readonly soulId: string;
  readonly journeyId: string;
  /**
   * `declaredAt` on the PR base. A base without it (pre-v0.4.1) emits nothing:
   * the §6.3 migration adds the date the journey was first declared.
   */
  readonly baseDeclaredAt: string;
  /** `declaredAt` on the PR head (absent when the head removes it). */
  readonly headDeclaredAt?: string;
  readonly message: string;
  readonly blocking: true;
  readonly timestamp: string;
}

/** Why an `additionalCriteria` entry was rejected (RFC-0018 v0.4.1 §5.3). */
export type AdditionalCriterionProblem =
  'unknown-criterion' | 'not-in-version' | 'not-above-level' | 'level-aaa';

/**
 * Emitted when an `accessibility.additionalCriteria` entry is not a WCAG
 * success criterion, does not exist in the declared version, is not above the
 * declared level, or is declared at `wcagLevel: AAA` (RFC-0018 v0.4.1 §5.3).
 * Blocking.
 */
export interface JourneyAdditionalCriterionInvalid {
  readonly kind: 'JourneyAdditionalCriterionInvalid';
  readonly soulId: string;
  readonly journeyId: string;
  /** The offending entry, as declared. */
  readonly criterion: string;
  readonly problem: AdditionalCriterionProblem;
  readonly message: string;
  readonly blocking: true;
  readonly timestamp: string;
}

/**
 * Emitted by `compareJourneyDeclarationRevisions` when a PR adds a journey at
 * an older-than-latest `wcagVersion` or changes a journey's version to one
 * (RFC-0018 v0.4.1 OQ-7 Engineering amendment item 1). Advisory only: never
 * blocking and no scoring impact.
 */
export interface JourneyWcagVersionNotLatest {
  readonly kind: 'JourneyWcagVersionNotLatest';
  readonly soulId: string;
  readonly journeyId: string;
  /** The `wcag-version-not-latest` Decision to route through the catalog. */
  readonly decision: WcagVersionNotLatestDecision;
  readonly message: string;
  readonly blocking: false;
  readonly timestamp: string;
}

export type JourneyEvent =
  | JourneyInheritanceViolation
  | JourneyCountSoftWarning
  | JourneyCountHardLimitExceeded
  | JourneyStateCountSoftWarning
  | JourneyStateCountHardLimitExceeded
  | NestedJourneyRejected
  | DuplicateJourneyMetricId
  | JourneyV03DeclarationRejected
  | JourneyDeclaredAtInvalid
  | JourneyDeclaredAtChanged
  | JourneyAdditionalCriterionInvalid
  | JourneyWcagVersionNotLatest;

// ── Sub-flow activation counter (OQ-3) ────────────────────────────────────────

/**
 * Result of the sub-flow activation counter check (OQ-3).
 *
 * Tracks distinct adopter requests for journey-sub-flow activation.
 * When `distinctAdopterCount >= threshold`, `promotedToOperatorReview` is
 * set to `true` — a signal to surface the topic for follow-on RFC discussion.
 */
export interface SubFlowActivationCounterResult {
  readonly decision: 'journey-sub-flow-activation-request';
  readonly distinctAdopterCount: number;
  readonly threshold: number;
  readonly promotedToOperatorReview: boolean;
  readonly adopters: readonly string[];
  readonly recommendation: string;
}

// ── Input types ────────────────────────────────────────────────────────────────

/**
 * Minimal representation of one state declaration as loaded from a journey.
 */
export interface JourneyStateInput {
  /** State identifier (kebab-case). */
  id: string;
  /** Whether this state is a terminal state. */
  terminal?: boolean;
  /** Whether this terminal state is a success state. */
  successState?: boolean;
  [key: string]: unknown;
}

/**
 * Minimal accessibility block as loaded from a journey.
 */
export interface JourneyAccessibilityInput {
  /** WCAG level declared on this journey. */
  wcagLevel?: string;
  /** WCAG version declared on this journey. */
  wcagVersion?: string;
  /** WCAG success criteria above the declared level, by number (v0.4.1 §5.3). */
  additionalCriteria?: unknown;
  [key: string]: unknown;
}

/**
 * Minimal representation of one journey declaration as loaded from a Soul DID
 * or Variant. Mirrors the JSON Schema shape at
 * `spec/schemas/journey.v1.schema.json`.
 */
export interface JourneyDeclarationInput {
  /** Kebab-case journey id. */
  id: string;
  /** Scope — 'soul' or 'variant:<id>'. */
  scope?: string;
  /** State declarations. */
  states?: JourneyStateInput[];
  /** Accessibility block (for WCAG-level inheritance check). */
  accessibility?: JourneyAccessibilityInput;
  /**
   * Any additional fields present in the raw declaration — used to detect
   * attempts to override locked inherited fields and nested journeys.
   */
  [key: string]: unknown;
}

/**
 * Per-org journey count configuration. Loaded from
 * `.ai-sdlc/journey-config.yaml` (`journey.limits`) with the defaults below.
 */
export interface JourneyLimitsConfig {
  /** Non-blocking soft warn threshold for journey count. Default: 10. */
  softWarnAt?: number;
  /** Hard-blocking rejection limit for journey count. Default: 50. */
  hardLimit?: number;
}

/**
 * Per-org journey state count configuration. Loaded from
 * `.ai-sdlc/journey-config.yaml` (`journey.stateLimits`) with the defaults below.
 */
export interface JourneyStateLimitsConfig {
  /** Non-blocking soft warn threshold for state count per journey. Default: 12. */
  softWarnAt?: number;
  /** Hard-blocking rejection limit for state count per journey. Default: 100. */
  hardLimit?: number;
  /** Optional operator-actionable message shown with soft-warn Decision. */
  softWarnMessage?: string;
}

/**
 * Per-org sub-flow activation counter configuration.
 * Loaded from `.ai-sdlc/journey-config.yaml` (`journey.subJourneys`).
 */
export interface SubFlowActivationConfig {
  /** Auto-promote threshold. Default: 2 distinct adopter requests. */
  distinctAdopterRequestsThreshold?: number;
}

/**
 * Options for `validateJourneyDeclarations`.
 */
export interface ValidateJourneyDeclarationsOptions {
  /** Identifier of the Soul DID being validated (for event attribution). */
  soulId: string;
  /** Raw journey declarations from the Soul DID's or Variant's `spec.journeys[]`. */
  journeys: JourneyDeclarationInput[];
  /** Per-org or per-Soul limit overrides for journey count. */
  limits?: JourneyLimitsConfig;
  /** Per-org or per-Soul limit overrides for state count per journey. */
  stateLimits?: JourneyStateLimitsConfig;
  /**
   * Parent WCAG level. When set, journeys with wcagLevel BELOW this are in violation.
   * Journeys may RAISE the WCAG level above parent but NEVER LOWER it (§5.3).
   */
  parentWcagLevel?: string;
  /**
   * Parent WCAG version. When set, journeys with a wcagVersion EARLIER than this
   * are in violation. Checked separately from the level (RFC-0018 v0.4 §5.3):
   * a 2.1 AAA journey under a 2.2 AA parent violates the floor.
   */
  parentWcagVersion?: string;
  /** ISO 8601 timestamp to stamp on emitted events. Defaults to now. */
  now?: string;
}

// ── Default constants ─────────────────────────────────────────────────────────

/** OQ-1 default: soft warn at 10 journeys (Miller 7±2 + industry advisory). */
export const DEFAULT_JOURNEY_SOFT_WARN_AT = 10;
/** OQ-1 default: hard limit at 50 journeys (Salesforce-style enterprise ceiling). */
export const DEFAULT_JOURNEY_HARD_LIMIT = 50;

/** OQ-2 default: soft warn at 12 states (Miller 7±2 + XState advisory + IEEE readability). */
export const DEFAULT_STATE_SOFT_WARN_AT = 12;
/**
 * OQ-2 default: hard limit at 100 states (sanity guard, NOT architectural constraint).
 * Regulatory-submission journeys with 25-40 states are legitimate.
 */
export const DEFAULT_STATE_HARD_LIMIT = 100;

/**
 * OQ-2 default v1 workaround message: operator-actionable guidance when
 * a journey's state count reaches the soft-warn threshold.
 */
export const DEFAULT_STATE_SOFT_WARN_MESSAGE =
  'Consider splitting into multiple top-level journeys with handoff terminal states ' +
  '(v1 workaround) OR await OQ-3 sub-journey activation (v2)';

/** OQ-3 default: auto-promote sub-flow activation at 2 distinct adopter requests. */
export const DEFAULT_SUB_FLOW_ACTIVATION_THRESHOLD = 2;

// ── Validator ─────────────────────────────────────────────────────────────────

/**
 * Validate a Soul DID's (or Variant's) `journeys[]` declarations against
 * RFC-0018 §5.3 rules.
 *
 * Returns all emitted events. Callers check `event.blocking` to determine
 * whether the Soul DID should be rejected. Caller's responsibility to write
 * events to events.jsonl via the artifact layer.
 *
 * Validation rules (in order):
 *
 *   1. **Hard-limit check (OQ-1)** — if `journeys.length >= hardLimit`, emit
 *      `JourneyCountHardLimitExceeded` (blocking). Continue to check individual
 *      journeys for completeness of the error report.
 *
 *   2. **Soft-warn check (OQ-1)** — if `journeys.length >= softWarnAt` AND
 *      below hard limit, emit `JourneyCountSoftWarning` (non-blocking).
 *
 *   3. **Per-journey checks** — for each journey:
 *      a. Nested-journey rejection (OQ-3) — if journey has `journeys` key,
 *         emit `NestedJourneyRejected` (blocking).
 *      b. Inheritance violation check (§5.3) — for each locked field
 *         (`complianceRegimes`, `targetAudience`, `substrateInvariants`), if
 *         present on the journey emit `JourneyInheritanceViolation` (blocking).
 *      c. `complianceFloor` check — if scope=variant and complianceFloor is
 *         present but not 'inherit', emit `JourneyInheritanceViolation` (blocking).
 *      d. WCAG-level lowering check — if parentWcagLevel provided and journey's
 *         wcagLevel is LOWER than parent, emit `JourneyInheritanceViolation`
 *         (blocking).
 *      e. WCAG-version check — if parentWcagVersion provided and journey's
 *         wcagVersion is EARLIER than parent, emit `JourneyInheritanceViolation`
 *         (blocking).
 *      f. State count checks (OQ-2) — per-journey state count against
 *         stateLimits.hardLimit / stateLimits.softWarnAt.
 *      g. v0.3 shape (§6.3) — emit one `JourneyV03DeclarationRejected`
 *         (blocking) naming each offending field and its replacement.
 *      h. Duplicate metric ids (§5.4) — emit `DuplicateJourneyMetricId`
 *         (blocking) once per repeated id.
 *      i. `declaredAt` (v0.4.1 §5.2) — a value that is not a `YYYY-MM-DD`
 *         date, or a date after today (UTC, from `now`), emits
 *         `JourneyDeclaredAtInvalid` (blocking). A missing value is reported
 *         by rule g.
 *      j. `additionalCriteria` (v0.4.1 §5.3) — each entry not in the WCAG
 *         criteria table, not in the declared version, not above the declared
 *         level, or declared at level AAA emits
 *         `JourneyAdditionalCriterionInvalid` (blocking).
 */
export function validateJourneyDeclarations(
  options: ValidateJourneyDeclarationsOptions,
): JourneyEvent[] {
  const { soulId, journeys, limits, stateLimits, parentWcagLevel, parentWcagVersion, now } =
    options;
  const timestamp = now ?? new Date().toISOString();

  const softWarnAt = limits?.softWarnAt ?? DEFAULT_JOURNEY_SOFT_WARN_AT;
  const hardLimit = limits?.hardLimit ?? DEFAULT_JOURNEY_HARD_LIMIT;
  const stateSoftWarnAt = stateLimits?.softWarnAt ?? DEFAULT_STATE_SOFT_WARN_AT;
  const stateHardLimit = stateLimits?.hardLimit ?? DEFAULT_STATE_HARD_LIMIT;
  const stateWarnMessage = stateLimits?.softWarnMessage ?? DEFAULT_STATE_SOFT_WARN_MESSAGE;

  const events: JourneyEvent[] = [];
  const count = journeys.length;

  // Rule 1 — Journey count hard limit (OQ-1)
  if (count >= hardLimit) {
    events.push({
      kind: 'JourneyCountHardLimitExceeded',
      soulId,
      journeyCount: count,
      limit: hardLimit,
      message:
        `Soul '${soulId}' declares ${count} journey(s), reaching or exceeding the hard limit of ` +
        `${hardLimit}. Declaration rejected. Consider re-architecting as multiple top-level ` +
        `journeys with handoff terminal states or splitting across soul variants ` +
        `(RFC-0018 §5.5 boundary guidance). Decision: journey-count-hard-limit-exceeded.`,
      blocking: true,
      timestamp,
    });
  } else if (count >= softWarnAt) {
    // Rule 2 — Journey count soft warn (OQ-1, non-blocking)
    events.push({
      kind: 'JourneyCountSoftWarning',
      soulId,
      journeyCount: count,
      threshold: softWarnAt,
      message:
        `Soul '${soulId}' declares ${count} journey(s), at or above the soft-warn threshold of ` +
        `${softWarnAt}. Non-blocking review recommended. ` +
        `Decision: journey-count-soft-warning.`,
      blocking: false,
      timestamp,
    });
  }

  // Rule 3 — Per-journey checks
  for (const journey of journeys) {
    const journeyId = String(journey.id ?? '<unknown>');

    // Rule 3a — Nested journeys rejection (OQ-3)
    if (Object.prototype.hasOwnProperty.call(journey, 'journeys')) {
      events.push({
        kind: 'NestedJourneyRejected',
        soulId,
        journeyId,
        message:
          `Journey '${journeyId}' on soul '${soulId}' declares a nested 'journeys[]' field. ` +
          `RFC-0018 OQ-3 resolution mandates schema-enforced flat: journeys cannot contain ` +
          `sub-journeys in v1. Remove the nested 'journeys' field. ` +
          `v1 workaround: model sub-flows as multiple top-level journeys with handoff ` +
          `terminal states using shared userId/sessionId correlation. ` +
          `Future activation: Decision: journey-sub-flow-activation-request ` +
          `(auto-promote at >=2 distinct adopter requests).`,
        blocking: true,
        timestamp,
      });
    }

    // Rule 3b — Inheritance violation check for locked fields (§5.3)
    for (const field of JOURNEY_INHERITED_LOCKED_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(journey, field)) {
        events.push({
          kind: 'JourneyInheritanceViolation',
          soulId,
          journeyId,
          violationClass: field as JourneyViolationClass,
          message:
            `Journey '${journeyId}' on soul '${soulId}' attempts to override '${field}', ` +
            `which is inherited-and-locked from the parent Soul DID (RFC-0018 §5.3 bounded ` +
            `inheritance table). Remove '${field}' from the journey declaration.`,
          blocking: true,
          timestamp,
        });
      }
    }

    // Rule 3c — complianceFloor check (§5.3)
    // When scope=variant, complianceFloor MUST be 'inherit'.
    // Presence of complianceFloor with any value other than 'inherit' is a violation.
    const isVariantScoped =
      typeof journey.scope === 'string' && journey.scope.startsWith('variant:');
    if (isVariantScoped && Object.prototype.hasOwnProperty.call(journey, 'complianceFloor')) {
      if (journey.complianceFloor !== 'inherit') {
        events.push({
          kind: 'JourneyInheritanceViolation',
          soulId,
          journeyId,
          violationClass: 'complianceFloor',
          message:
            `Journey '${journeyId}' on soul '${soulId}' has scope '${journey.scope}' ` +
            `(variant-scoped) but declares complianceFloor='${String(journey.complianceFloor)}'. ` +
            `Variant-scoped journeys MUST set complianceFloor='inherit' (RFC-0018 §5.3 — ` +
            `journeys cannot diverge from parent compliance regime). ` +
            `Set complianceFloor: inherit.`,
          blocking: true,
          timestamp,
        });
      }
    }

    // Rule 3d — WCAG level lowering (§5.3)
    // Journeys MAY raise WCAG above parent; MUST NOT lower it.
    if (parentWcagLevel && journey.accessibility?.wcagLevel) {
      const parentOrder = WCAG_LEVEL_ORDER[parentWcagLevel] ?? 0;
      const journeyOrder = WCAG_LEVEL_ORDER[journey.accessibility.wcagLevel] ?? 0;
      if (journeyOrder > 0 && journeyOrder < parentOrder) {
        events.push({
          kind: 'JourneyInheritanceViolation',
          soulId,
          journeyId,
          violationClass: 'wcagLevel-lowered-below-parent',
          message:
            `Journey '${journeyId}' on soul '${soulId}' declares wcagLevel='${journey.accessibility.wcagLevel}', ` +
            `which is LOWER than the parent's wcagLevel='${parentWcagLevel}'. ` +
            `RFC-0018 §5.3: journeys MAY raise WCAG above the parent but MUST NOT lower it. ` +
            `Set wcagLevel to '${parentWcagLevel}' or higher (e.g. 'AAA' for regulatory journeys).`,
          blocking: true,
          timestamp,
        });
      }
    }

    // Rule 3e — WCAG version earlier than parent (v0.4 §5.3)
    // Checked separately from the level: a later level does not offset an earlier version.
    if (parentWcagVersion && journey.accessibility?.wcagVersion) {
      const parentOrder = WCAG_VERSION_ORDER[parentWcagVersion] ?? 0;
      const journeyOrder = WCAG_VERSION_ORDER[journey.accessibility.wcagVersion] ?? 0;
      if (journeyOrder > 0 && journeyOrder < parentOrder) {
        events.push({
          kind: 'JourneyInheritanceViolation',
          soulId,
          journeyId,
          violationClass: 'wcagVersion-earlier-than-parent',
          message:
            `Journey '${journeyId}' on soul '${soulId}' declares wcagVersion='${journey.accessibility.wcagVersion}', ` +
            `which is EARLIER than the parent's wcagVersion='${parentWcagVersion}'. ` +
            `RFC-0018 v0.4 §5.3: journeys MAY declare a later WCAG version than the parent but ` +
            `MUST NOT declare an earlier one; level and version are checked separately. ` +
            `Set wcagVersion to '${parentWcagVersion}' or later.`,
          blocking: true,
          timestamp,
        });
      }
    }

    // Rule 3f — State count checks (OQ-2)
    const stateCount = Array.isArray(journey.states) ? journey.states.length : 0;

    if (stateCount >= stateHardLimit) {
      events.push({
        kind: 'JourneyStateCountHardLimitExceeded',
        soulId,
        journeyId,
        stateCount,
        limit: stateHardLimit,
        message:
          `Journey '${journeyId}' on soul '${soulId}' declares ${stateCount} state(s), ` +
          `reaching or exceeding the sanity-guard hard limit of ${stateHardLimit}. ` +
          `Declaration rejected. This limit guards against typos and runaway-loop declarations ` +
          `(NOT an architectural constraint — regulatory journeys with 25-40 states are valid). ` +
          `Decision: journey-state-count-hard-limit-exceeded.`,
        blocking: true,
        timestamp,
      });
    } else if (stateCount >= stateSoftWarnAt) {
      events.push({
        kind: 'JourneyStateCountSoftWarning',
        soulId,
        journeyId,
        stateCount,
        threshold: stateSoftWarnAt,
        message:
          `Journey '${journeyId}' on soul '${soulId}' declares ${stateCount} state(s), ` +
          `at or above the soft-warn threshold of ${stateSoftWarnAt}. ` +
          `Non-blocking review recommended. ` +
          `Decision: journey-state-count-soft-warning.`,
        v1WorkaroundMessage: stateWarnMessage,
        blocking: false,
        timestamp,
      });
    }

    // Rule 3g — v0.3 declaration shape (v0.4 §6.3 migration)
    const v03Fields = findV03JourneyFields(journey);
    if (v03Fields.length > 0) {
      events.push({
        kind: 'JourneyV03DeclarationRejected',
        soulId,
        journeyId,
        fields: v03Fields,
        message:
          `Journey '${journeyId}' on soul '${soulId}' uses the RFC-0018 v0.3 declaration shape. ` +
          `Migrate each field to v0.4 (§6.3): ` +
          v03Fields.map((f) => `'${f.field}': ${f.replacement}`).join('; ') +
          '.',
        blocking: true,
        timestamp,
      });
    }

    // Rule 3h — Duplicate metric ids (v0.4 §5.4)
    const seenMetricIds = new Set<string>();
    const reportedMetricIds = new Set<string>();
    for (const metric of metricsOf(journey)) {
      const metricId = metric.id;
      if (typeof metricId !== 'string') continue;
      if (seenMetricIds.has(metricId) && !reportedMetricIds.has(metricId)) {
        reportedMetricIds.add(metricId);
        events.push({
          kind: 'DuplicateJourneyMetricId',
          soulId,
          journeyId,
          metricId,
          message:
            `Journey '${journeyId}' on soul '${soulId}' declares success metric id '${metricId}' ` +
            `more than once. RFC-0018 v0.4 §5.4: metric ids are unique within a journey. ` +
            `Rename or remove the duplicate.`,
          blocking: true,
          timestamp,
        });
      }
      seenMetricIds.add(metricId);
    }

    // Rule 3i — declaredAt is a real date, not in the future (v0.4.1 §5.2)
    if (journey.declaredAt !== undefined) {
      const declaredAt = String(journey.declaredAt);
      const today = timestamp.slice(0, 10);
      const reason = !isCalendarDate(declaredAt)
        ? 'is not a calendar date in YYYY-MM-DD form'
        : declaredAt > today
          ? `is after today (${today}); a journey cannot be declared in the future`
          : null;
      if (reason) {
        events.push({
          kind: 'JourneyDeclaredAtInvalid',
          soulId,
          journeyId,
          declaredAt,
          message:
            `Journey '${journeyId}' on soul '${soulId}' declares declaredAt='${declaredAt}', which ` +
            `${reason}. RFC-0018 v0.4.1 §5.2: declaredAt is the date the journey was first ` +
            `declared and counts as its first accessibility audit.`,
          blocking: true,
          timestamp,
        });
      }
    }

    // Rule 3j — additionalCriteria against the WCAG criteria table (v0.4.1 §5.3)
    const a = journey.accessibility;
    if (a && Array.isArray(a.additionalCriteria)) {
      const level = String(a.wcagLevel ?? '');
      const version = String(a.wcagVersion ?? '');
      for (const entry of a.additionalCriteria as unknown[]) {
        const criterion = String(entry);
        const problem = findAdditionalCriterionProblem(criterion, level, version);
        if (!problem) continue;
        events.push({
          kind: 'JourneyAdditionalCriterionInvalid',
          soulId,
          journeyId,
          criterion,
          problem,
          message:
            `Journey '${journeyId}' on soul '${soulId}' lists additionalCriteria '${criterion}', ` +
            `which ${describeCriterionProblem(problem, level, version)}. RFC-0018 v0.4.1 §5.3: ` +
            `each entry MUST exist in the declared WCAG version and be above the declared level, ` +
            `and additionalCriteria MUST be empty at wcagLevel AAA.`,
          blocking: true,
          timestamp,
        });
      }
    }
  }

  return events;
}

const WCAG_CRITERIA_BY_NUM: ReadonlyMap<string, WcagCriterion> = new Map(
  WCAG_CRITERIA.map((c) => [c.num, c]),
);

/**
 * Check one `additionalCriteria` entry against the WCAG criteria table
 * (RFC-0018 v0.4.1 §5.3). Returns the first problem found, or `null` when the
 * entry exists in `wcagVersion` and its level is above `wcagLevel`. Any entry
 * at level AAA is a problem, since no criterion is above AAA. A criterion with
 * no level in the table (4.1.1) is never above a declared level.
 */
export function findAdditionalCriterionProblem(
  criterion: string,
  wcagLevel: string,
  wcagVersion: string,
): AdditionalCriterionProblem | null {
  if (wcagLevel === 'AAA') return 'level-aaa';
  const entry = WCAG_CRITERIA_BY_NUM.get(criterion);
  if (!entry) return 'unknown-criterion';
  if (!entry.versions.includes(wcagVersion)) return 'not-in-version';
  const criterionOrder = WCAG_LEVEL_ORDER[entry.level] ?? 0;
  if (criterionOrder <= (WCAG_LEVEL_ORDER[wcagLevel] ?? 0)) return 'not-above-level';
  return null;
}

function describeCriterionProblem(
  problem: AdditionalCriterionProblem,
  level: string,
  version: string,
): string {
  switch (problem) {
    case 'level-aaa':
      return 'is declared on a wcagLevel AAA journey, where no criterion is above the level';
    case 'unknown-criterion':
      return 'is not a WCAG success criterion number';
    case 'not-in-version':
      return `does not exist in WCAG ${version}`;
    case 'not-above-level':
      return `is not above the declared level ${level}`;
  }
}

/** True when `value` is a valid `YYYY-MM-DD` calendar date. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** Options for `compareJourneyDeclarationRevisions`. */
export interface CompareJourneyDeclarationRevisionsOptions {
  /** Identifier of the Soul DID (or Variant) whose journeys are compared. */
  soulId: string;
  /** `journeys[]` on the PR base (the declaration before the change). */
  base: readonly JourneyDeclarationInput[];
  /** `journeys[]` on the PR head (the declaration after the change). */
  head: readonly JourneyDeclarationInput[];
  /** ISO 8601 timestamp to stamp on emitted events. Defaults to now. */
  now?: string;
}

/**
 * Compare the journey declarations on a PR's base and head (RFC-0018 v0.4.1
 * OQ-6 Engineering amendment item 3). Stateless: the declaration validator
 * runs it on the PR that changes the declaration.
 *
 * A journey present on both sides (matched by `id`) whose `declaredAt`
 * differs emits `JourneyDeclaredAtChanged` (blocking), unless the base had no
 * `declaredAt` (the §6.3 v0.4.1 migration adds it). A journey only on the
 * head is new and passes; one only on the base was removed, which §6.3 covers.
 *
 * The same comparison emits the `wcag-version-not-latest` advisory (OQ-7
 * Engineering amendment item 1) as a non-blocking `JourneyWcagVersionNotLatest`
 * when a journey is added at an older-than-latest `wcagVersion` or its version
 * changes to one. An unchanged journey emits nothing.
 */
export function compareJourneyDeclarationRevisions(
  options: CompareJourneyDeclarationRevisionsOptions,
): JourneyEvent[] {
  const { soulId, base, head, now } = options;
  const timestamp = now ?? clockNow().toISOString();
  const baseById = new Map<string, JourneyDeclarationInput>();
  for (const j of base) baseById.set(String(j.id), j);

  const events: JourneyEvent[] = [];
  for (const headJourney of head) {
    const journeyId = String(headJourney.id);
    const baseJourney = baseById.get(journeyId);
    const headVersion = asOptionalString(headJourney.accessibility?.wcagVersion);
    const versionChanged =
      !baseJourney || asOptionalString(baseJourney.accessibility?.wcagVersion) !== headVersion;
    const decision = versionChanged && headVersion ? evaluateWcagVersion(headVersion) : null;
    if (decision) {
      events.push({
        kind: 'JourneyWcagVersionNotLatest',
        soulId,
        journeyId,
        decision,
        message:
          `Journey '${journeyId}' on soul '${soulId}' ${baseJourney ? 'changes to' : 'is declared at'} ` +
          `WCAG ${headVersion}. ${decision.message} Decision: ${decision.kind}.`,
        blocking: false,
        timestamp,
      });
    }
    if (!baseJourney) continue;
    const baseDeclaredAt = asOptionalString(baseJourney.declaredAt);
    const headDeclaredAt = asOptionalString(headJourney.declaredAt);
    // A base without declaredAt is a pre-v0.4.1 journey; the §6.3 migration
    // PR adds the date it was first declared, which is not a change.
    if (baseDeclaredAt === undefined || baseDeclaredAt === headDeclaredAt) continue;
    events.push({
      kind: 'JourneyDeclaredAtChanged',
      soulId,
      journeyId,
      baseDeclaredAt,
      ...(headDeclaredAt !== undefined ? { headDeclaredAt } : {}),
      message:
        `Journey '${journeyId}' on soul '${soulId}' changes declaredAt from ` +
        `'${baseDeclaredAt}' to '${headDeclaredAt ?? '<absent>'}'. ` +
        `RFC-0018 v0.4.1 §5.2: declaredAt MUST NOT change once the journey exists, because ` +
        `it counts as the journey's first accessibility audit. Restore '${baseDeclaredAt}'.`,
      blocking: true,
      timestamp,
    });
  }
  return events;
}

function asOptionalString(value: unknown): string | undefined {
  return value === undefined || value === null ? undefined : String(value);
}

/** Success metrics of a raw declaration, skipping anything that is not an object. */
function metricsOf(journey: JourneyDeclarationInput): Record<string, unknown>[] {
  const metrics = journey.successMetrics;
  if (!Array.isArray(metrics)) return [];
  return metrics.filter(
    (m): m is Record<string, unknown> => typeof m === 'object' && m !== null && !Array.isArray(m),
  );
}

/**
 * List the fields of a journey declaration that still use the RFC-0018 v0.3
 * shape, each with its v0.4 replacement (§6.3 migration). Returns an empty
 * array for a v0.4 declaration.
 *
 * A missing `declaredAt` (v0.4.1) is reported here too, since §6.3 lists it
 * with the v0.4 migration steps.
 */
export function findV03JourneyFields(journey: JourneyDeclarationInput): JourneyV03Field[] {
  const fields: JourneyV03Field[] = [];
  if (journey.declaredAt === undefined) {
    fields.push({
      field: 'declaredAt',
      replacement:
        "missing; add declaredAt: 'YYYY-MM-DD', the date the journey was first declared " +
        '(RFC-0018 v0.4.1; it counts as the first accessibility audit)',
    });
  }
  const a = journey.accessibility;
  if (a && typeof a === 'object') {
    if (a.conformanceTarget !== undefined && a.conformanceTarget !== 100) {
      fields.push({
        field: 'accessibility.conformanceTarget',
        replacement:
          `${String(a.conformanceTarget)} has no v0.4 equivalent; conformance is pass/fail, so set ` +
          `conformanceTarget: 100 and declare a partial pass rate as a success metric if it is still wanted`,
      });
    }
    if (a.wcagVersion === '3.0') {
      fields.push({
        field: 'accessibility.wcagVersion',
        replacement: `'3.0' is not accepted; declare '2.2' (or '2.1' / '2.0')`,
      });
    }
    if (a.auditCadence === undefined) {
      fields.push({
        field: 'accessibility.auditCadence',
        replacement: 'missing; add auditCadence: quarterly | annually | release-gated | continuous',
      });
    }
  }
  metricsOf(journey).forEach((m, i) => {
    const at = `successMetrics[${i}]${typeof m.id === 'string' ? ` (${m.id})` : ''}`;
    if (m.targetSeconds !== undefined) {
      fields.push({
        field: `${at}.targetSeconds`,
        replacement: 'removed; use target with unit: seconds',
      });
    }
    if (m.unit === undefined) {
      fields.push({
        field: `${at}.unit`,
        replacement: 'missing; add unit: ratio | seconds | count',
      });
    }
    if (m.direction === undefined) {
      fields.push({
        field: `${at}.direction`,
        replacement: 'missing; add direction: higher-is-better | lower-is-better',
      });
    }
  });
  return fields;
}

/**
 * Convenience predicate: returns true when any event in the list is blocking.
 * Use to decide whether to reject the Soul DID declaration.
 */
export function hasBlockingJourneyViolations(events: JourneyEvent[]): boolean {
  return events.some((e) => e.blocking);
}

// ── Sub-flow activation counter (OQ-3) ────────────────────────────────────────

/**
 * Represents a single adopter request for journey sub-flow (nested journey)
 * activation. Used by `trackSubFlowActivationRequest` to accumulate distinct
 * adopter signals.
 */
export interface SubFlowActivationRequest {
  /** Adopter identifier (e.g. org slug, soul id, adopter name). Used for deduplication. */
  requestedBy: string;
  /** Journey the request pertains to (for context; not used in deduplication). */
  journeyId?: string;
  /** Soul the request pertains to (for context; not used in deduplication). */
  soulId?: string;
}

/**
 * Track a stage-A counter of distinct adopter requests for journey sub-flow
 * activation (RFC-0018 OQ-3 resolution, AISDLC-465 AC #10).
 *
 * v1 does NOT activate sub-flows — this is a pure counter. Its purpose is to
 * accumulate demand signal until `threshold` distinct adopters have requested
 * the capability, at which point `promotedToOperatorReview: true` signals that
 * a follow-on RFC discussion should be opened.
 *
 * Adopter deduplication is based on `request.requestedBy`. Multiple requests
 * from the same adopter count as one distinct request.
 *
 * All requests route through RFC-0035 G0 (non-blocking pipeline contract).
 *
 * ### Usage
 *
 * ```ts
 * const result = trackSubFlowActivationRequests([
 *   { requestedBy: 'adopter-acme', journeyId: 'onboarding', soulId: 'spry-engage' },
 *   { requestedBy: 'adopter-beta' },
 * ], { distinctAdopterRequestsThreshold: 2 });
 *
 * // result.distinctAdopterCount === 2
 * // result.promotedToOperatorReview === true  (threshold reached)
 * ```
 *
 * @param requests  Accumulated adopter activation requests (may include duplicates).
 * @param config    Per-org counter configuration (threshold defaults to 2).
 */
export function trackSubFlowActivationRequests(
  requests: SubFlowActivationRequest[],
  config: SubFlowActivationConfig = {},
): SubFlowActivationCounterResult {
  const threshold =
    config.distinctAdopterRequestsThreshold ?? DEFAULT_SUB_FLOW_ACTIVATION_THRESHOLD;

  // Deduplicate by requestedBy — one signal per distinct adopter.
  const distinctAdopters = new Set<string>();
  for (const req of requests) {
    if (req.requestedBy) {
      distinctAdopters.add(req.requestedBy);
    }
  }

  const distinctAdopterCount = distinctAdopters.size;
  const promotedToOperatorReview = distinctAdopterCount >= threshold;

  return {
    decision: 'journey-sub-flow-activation-request',
    distinctAdopterCount,
    threshold,
    promotedToOperatorReview,
    adopters: Array.from(distinctAdopters),
    recommendation: promotedToOperatorReview
      ? `${distinctAdopterCount} distinct adopter(s) have requested journey sub-flow activation ` +
        `(threshold: ${threshold}). Recommended action: file a follow-on RFC to formally ` +
        `evaluate nested journeys with CEL-based composition rules. ` +
        `v1 workaround: model sub-flows as multiple top-level journeys with handoff ` +
        `terminal states using shared userId/sessionId correlation.`
      : `${distinctAdopterCount} of ${threshold} required distinct adopter requests ` +
        `collected for journey sub-flow activation. No operator action needed yet.`,
  };
}

/**
 * Parse a `targetedJourneys` URI entry per RFC-0018 §6.1.
 *
 * Two forms:
 *   - Soul-scoped:    `<soul-id>/<journey-id>`
 *   - Variant-scoped: `<soul-id>/<variant-id>/<journey-id>`
 *
 * Returns `null` when the URI does not match either form.
 */
export interface ParsedTargetedJourneyRef {
  readonly soulId: string;
  readonly variantId?: string;
  readonly journeyId: string;
}

/**
 * Parse a `targetedJourneys` URI entry into its component parts.
 *
 * @param raw  Raw URI string from the work item's `targetedJourneys[]` field.
 * @returns    Parsed components or null if the URI is malformed.
 */
export function parseTargetedJourneyRef(raw: string): ParsedTargetedJourneyRef | null {
  if (!raw || typeof raw !== 'string') return null;

  // Validate against the JSON Schema pattern:
  // ^[a-z][a-z0-9-]*/([a-z][a-z0-9-]*/)?[a-z][a-z0-9-]*$
  const kebab = '[a-z][a-z0-9-]*';
  const pattern = new RegExp(`^(${kebab})/(?:(${kebab})/)?(${kebab})$`);
  const match = raw.match(pattern);
  if (!match) return null;

  const soulId = match[1];
  const middle = match[2]; // present only for variant-scoped form
  const last = match[3];

  if (middle) {
    // Variant-scoped: soul-id/variant-id/journey-id
    return { soulId, variantId: middle, journeyId: last };
  }
  // Soul-scoped: soul-id/journey-id
  return { soulId, journeyId: last };
}
