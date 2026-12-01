import type { JsonValue, JudgmentAnswer, JudgmentQuestion } from './types.js';

/** Data classes a judgment may send to a provider. */
export type EgressClass = 'work-item-text' | 'code-diff' | 'agent-output';

export const EGRESS_CLASSES: readonly EgressClass[] = [
  'work-item-text',
  'code-diff',
  'agent-output',
];

/** `tighten-only` may only add scrutiny; `bidirectional` may also decide permissively. */
export type JudgmentDirection = 'tighten-only' | 'bidirectional';

/** Selects the promotion bar: seam, tighten or relax. */
export type JudgmentRiskClass = 'seam' | 'tighten' | 'relax';

/** Thresholds in force for the active provider@model, e.g. `{ pass: 0.85, fail: 0.15 }`. */
export type Thresholds = Record<string, number>;

export interface ComposeContext<D = unknown> {
  /** False means never decide in the permissive direction (escalate instead). */
  permissiveAllowed: boolean;
  /** Optional comparison used by evaluation tooling. */
  agrees?: (decision: D, label: unknown) => boolean;
  /** Capability this judgment serves, when it names one. */
  capabilityId?: string;
}

export type JudgmentOutcome<D> =
  | { kind: 'act'; decision: D }
  | { kind: 'escalate'; to: 'llm' | 'operator'; reason: string; partial?: Partial<D> }
  | { kind: 'abstain'; reason: string };

export interface JudgmentDefinition<I, D> {
  /** Stable id, e.g. 'dor.stage-b'. */
  id: string;
  /** Bump on any change to questions or composition. */
  version: number;
  egressClass: EgressClass;
  direction: JudgmentDirection;
  riskClass: JudgmentRiskClass;
  /**
   * What the caller does when a seam judgment abstains or escalates: the pending
   * sentinel. Required (exactly `'pending'`) for `riskClass: 'seam'`.
   */
  fallback?: 'pending';
  /**
   * True when ANY outcome can result in less review than the deterministic path would
   * apply (fewer or cheaper reviewers, a skipped gate, an auto-approval, a lowered bar,
   * a lower tier). Requires `riskClass: 'relax'`.
   */
  reducesReview?: boolean;
  /**
   * Names of the outcomes (the strings `compose` uses in its decisions) that reduce
   * review. A non-empty list implies `reducesReview: true`. A seam definition that is
   * `bidirectional` must declare this as an empty array.
   */
  reducingOutcomes?: readonly string[];
  /** Name of the capability this judgment serves. */
  capabilityId?: string;
  /**
   * Inputs the judgment must never be asked about. Returns the reason, which the
   * runtime returns as `abstain(<reason>)` before any provider call; undefined
   * lets the evaluation proceed. Pure.
   */
  precheck?(input: I): string | undefined;
  /**
   * When true, `enforce` also needs the caller's `enforceGuard` to clear; a
   * caller that supplies none runs the judgment as `shadow` (fails closed).
   */
  requiresEnforceGuard?: boolean;
  /**
   * Promotion conditions beyond the `riskClass` corpus bar (RFC-0049 OQ-8): a
   * deviation set of at least `minN` labels scored at `minAccuracy` or better.
   */
  deviationBar?: { minN: number; minAccuracy: number };
  /** Labels younger than this many days are not scored by `cli-judgment eval` (OQ-8). */
  labelMinAgeDays?: number;
  /** True when a labelled item belongs to the deviation set; required with `deviationBar`. */
  isDeviation?(input: I, label: unknown): boolean;
  /** Pure: selects only the fields the questions need. Must not truncate. */
  buildState(input: I): JsonValue;
  questions(input: I): Record<string, JudgmentQuestion>;
  /** Pure: the same answers and thresholds always yield the same outcome. */
  compose(
    answers: Record<string, JudgmentAnswer>,
    input: I,
    thresholds: Thresholds,
    ctx: ComposeContext<D>,
  ): JudgmentOutcome<D>;
  /** Used by evaluation tooling to compare a decision with a label. */
  agrees?(decision: D, label: unknown): boolean;
}
