/**
 * Admission-specific Human Curve composite (RFC-0008 §A.6, Amendment 4).
 *
 * The admission HC differs from the legacy PPA HC in two ways:
 *   1. Four terms instead of three — HC_design enters at 0.10 weight.
 *   2. Weights are (0.2, 0.45, 0.25, 0.10) rather than (0.5, 0.3, 0.2).
 *
 * HC_design flows through tanh alongside the other three components;
 * it is NOT a direct soul-alignment modifier (Amendment 5 correction
 * to the v3 draft).
 *
 * The `override` bypass on `PriorityInput` is still position-1: this
 * module never runs when an override is active — the admission
 * composite (AISDLC-48) short-circuits on override before calling
 * `computeAdmissionHumanCurve`.
 */

import type {
  AdmissionInput,
  AuthorAssociation,
  DesignAuthoritySignal,
} from './admission-score.js';
import { computeDesignAuthorityWeight } from './admission-enrichment.js';

/**
 * Fixed §A.6 weights. Exposed for validation and for downstream callers
 * that need to introspect the HC decomposition.
 */
export const HC_WEIGHTS = Object.freeze({
  explicit: 0.2,
  consensus: 0.45,
  decision: 0.25,
  design: 0.1,
});

/** Sum of HC_WEIGHTS — must equal 1.0 exactly (AC #2). */
export const HC_WEIGHT_SUM =
  HC_WEIGHTS.explicit + HC_WEIGHTS.consensus + HC_WEIGHTS.decision + HC_WEIGHTS.design;

export interface AdmissionHumanCurveResult {
  /** Signed explicit-priority signal in [-1, 1]. */
  hcExplicit: number;
  /** Signed consensus signal in [-1, 1]. */
  hcConsensus: number;
  /** Linked-decision signal: 1 when a decision record is linked, else 0 (neutral). */
  hcDecision: number;
  /**
   * Signed design-authority signal in [-1, 1].
   *
   * AISDLC-171: this channel ONLY fires when one of the issue's
   * participants (author or commenters) is a principal listed in
   * `DesignSystemBinding.spec.stewardship.designAuthority.principals`.
   * Per RFC-0008 §14.2, non-principal participants' design opinions
   * route through `hcConsensus` instead — `hcDesign` carries
   * specifically the design-authority leadership signal. To distinguish
   * "no DSB at all" from "DSB exists but no design principal
   * participated", consult `designAuthorityConfigured` on this result
   * (and on `pillarBreakdown.shared.hcComposite`).
   */
  hcDesign: number;
  /**
   * Diagnostic flag (AISDLC-171) — true when the resolved DSB declared
   * `stewardship.designAuthority.principals` entries. Always undefined
   * when no DSB was supplied (preDesignSystem). Surfaces the
   * "configured but inactive" state without altering hcDesign weight.
   */
  designAuthorityConfigured?: boolean;
  /** Weighted sum before tanh. */
  hcRaw: number;
  /** `tanh(hcRaw)` — the HC value consumed by the admission composite. */
  hcComposite: number;
}

const TRUSTED_ASSOCIATIONS = new Set<AuthorAssociation>(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * The one priority rule for both trackers (DEC-0682), keyed in lower case.
 * `p0` to `p3` also count in the `priority:pN` and `priority/pN` spellings.
 */
const PRIORITY_SCORES = new Map<string, number>([
  ...[1, 0.5, 0, -0.5].flatMap((score, n) =>
    ['', 'priority:', 'priority/'].map((prefix): [string, number] => [`${prefix}p${n}`, score]),
  ),
  ['critical', 1],
  ['high', 1],
  ['medium', 0],
  ['low', -1],
  ['backlog', -1],
]);

/**
 * Explicit-priority signal. The highest-scoring priority label wins. The
 * tracker's priority field counts only when no label states a priority, so an
 * item's default field value never overrides its labels.
 */
export function deriveHcExplicit(input: Pick<AdmissionInput, 'labels' | 'backlogContext'>): number {
  const score = (value: string) => PRIORITY_SCORES.get(value.toLowerCase());
  const fromLabels = input.labels.map(score).filter((s) => s !== undefined);
  if (fromLabels.length > 0) return Math.max(...fromLabels);
  const field = input.backlogContext?.priorityField ?? input.backlogContext?.priority;
  return (field === undefined ? undefined : score(field)) ?? 0;
}

/** True when a label or the priority field states a priority that `deriveHcExplicit` reads. */
export function hasRecognisedPriority(
  input: Pick<AdmissionInput, 'labels' | 'backlogContext'>,
): boolean {
  const field = input.backlogContext?.priorityField ?? input.backlogContext?.priority;
  return [...input.labels, field ?? ''].some((v) => PRIORITY_SCORES.has(v.toLowerCase()));
}

export function deriveHcConsensus(
  input: Pick<AdmissionInput, 'reactionCount' | 'authorAssociation'>,
): number {
  const isTrusted = TRUSTED_ASSOCIATIONS.has(input.authorAssociation ?? 'NONE');
  const reactionConsensus = Math.min(1, input.reactionCount / 5);
  // Trusted authors carry implicit team consensus — floor at 0.5 before centering.
  const base = isTrusted ? Math.max(0.5, reactionConsensus) : reactionConsensus;
  // [0, 1] → [-1, 1]
  return base * 2 - 1;
}

/** A GitHub body links a decision with a closing word; a bare mention does not. */
const DECISION_LINK = /\b(?:closes|implements|resolves)\s+ADR-\d+\b/i;

/**
 * HC_decision — 1 when the item links a recorded decision, else 0 (neutral).
 * `linkedDecision`, when set by a tracker adapter, wins over the body.
 */
export function deriveHcDecision(input: Pick<AdmissionInput, 'body' | 'linkedDecision'>): number {
  return (input.linkedDecision ?? DECISION_LINK.test(input.body ?? '')) ? 1 : 0;
}

export function deriveHcDesign(signal: DesignAuthoritySignal | undefined): number {
  const raw = computeDesignAuthorityWeight(signal);
  return clamp(raw, -1, 1);
}

/**
 * Compute the admission HC composite from an `AdmissionInput`.
 * Returns both the weighted pre-tanh sum and the tanh-compressed value
 * for auditability.
 */
export function computeAdmissionHumanCurve(input: AdmissionInput): AdmissionHumanCurveResult {
  const hcExplicit = deriveHcExplicit(input);
  const hcConsensus = deriveHcConsensus(input);
  const hcDecision = deriveHcDecision(input);
  const hcDesign = deriveHcDesign(input.designAuthoritySignal);
  // AISDLC-171: surface the diagnostic flag from the enriched signal so
  // pillarBreakdown can render the "configured but inactive" state.
  const designAuthorityConfigured = input.designAuthoritySignal?.principalsDeclared;

  const hcRaw =
    HC_WEIGHTS.explicit * hcExplicit +
    HC_WEIGHTS.consensus * hcConsensus +
    HC_WEIGHTS.decision * hcDecision +
    HC_WEIGHTS.design * hcDesign;
  const hcComposite = Math.tanh(hcRaw);

  return {
    hcExplicit,
    hcConsensus,
    hcDecision,
    hcDesign,
    hcRaw,
    hcComposite,
    ...(designAuthorityConfigured !== undefined ? { designAuthorityConfigured } : {}),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
