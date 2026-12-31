/**
 * RFC-0035 Decision resource types + event types.
 *
 * The Decision Catalog is event-sourced (OQ-1 resolution): an append-only
 * event log under `.ai-sdlc/_decisions/events/` (one file per event) is the source of truth,
 * and a `Decision` is the materialized projection over events that share
 * the same `decisionId`.
 *
 * Schema source of truth: `spec/schemas/decision.v1.schema.json`.
 *
 * @module decisions/decision-record
 */

// ── Enums ────────────────────────────────────────────────────────────────────

import type { BoardEvent } from '../kpi/late-pr-events.js';
import type { GovernanceChange } from './governance-fallback.js';
import { kpiCauseProblem } from '../kpi/causes.js';
export const DECISION_SOURCES = [
  'dor-clarification',
  'rfc-open-question',
  'emergent-finding',
  'framework-calibration',
  'subagent-escalation',
  'ad-hoc',
  // AISDLC-1491 — a decision made before the catalog existed, recorded by the `import` subcommand.
  'historical-import',
] as const;
export type DecisionSource = (typeof DECISION_SOURCES)[number];

export const DECISION_LIFECYCLES = [
  'proposed',
  'open',
  'deferred',
  'answered',
  'superseded',
  'archived',
  // AISDLC-1501 — closed as moot: the question no longer needs an answer.
  'withdrawn',
] as const;
export type DecisionLifecycle = (typeof DECISION_LIFECYCLES)[number];

/**
 * OQ-1 resolution — initial event types for the v1 catalog. Schema evolution
 * is additive only (new types appended); removing or changing semantics
 * requires a spec rev.
 */
export const DECISION_EVENT_TYPES = [
  'decision-opened',
  'recommendation-issued',
  'stage-c-completed',
  'operator-answered',
  'timebox-fired',
  'timebox-extended',
  'overridden',
  'calibration-adjusted',
  'superseded',
  'deferred',
  'archived',
  'dedup-merged',
  'routing-changed',
  // AISDLC-463 — operator-driven resolve + autonomous timebox-expiry fallback.
  'auto-expired',
  // AISDLC-1501 — a moot decision closed without an option or a superseder.
  'decision-withdrawn',
  // AISDLC-1533 — the owner of a KPI breach episode records a cause and mitigations.
  'kpi-acknowledged',
  // AISDLC-1534 — a mitigation action taken, or a request to the planner, on a KPI breach episode.
  'kpi-mitigation',
  // AISDLC-1661 — the research step's recommendation, attached after the decision opened.
  'research-recommendation',
  // AISDLC-1750 — the board events that overlap the life of a late PR, on its alarm record.
  'kpi-alarm-events',
] as const;
export type DecisionEventType = (typeof DECISION_EVENT_TYPES)[number];

/**
 * RFC-0051 escalation chain: the tiers a dispatched session's question climbs.
 * `operational` is answered by the dispatch session or the planner, `design` by
 * the planner, `operator` through the interactive path.
 */
export const ESCALATION_TIERS = ['operational', 'design', 'operator'] as const;
export type EscalationTier = (typeof ESCALATION_TIERS)[number];

/** Tiers a session can raise a decision to directly (`escalate --route`); `operator` only for a class-(c) scope. */
export const ESCALATION_ROUTES = ['operational', 'design', 'operator'] as const;
export type EscalationRoute = (typeof ESCALATION_ROUTES)[number];

/** Routing recorded on a decision raised with `cli-decisions escalate`. */
export interface DecisionEscalation {
  /** Tier the decision was first routed to. */
  route: EscalationRoute;
  taskId: string;
  /** Roster name of the raising session, when it could be resolved. */
  raisedBy?: string;
  /** True when the raiser parked the task's manifest in `blocked/` on this decision. */
  parked: boolean;
}

export const DECISION_TIERS = ['xs', 's', 'm', 'l', 'xl'] as const;
export type DecisionTier = (typeof DECISION_TIERS)[number];

/**
 * AISDLC-463 — categorical operator-authored priority for a Decision. Drives
 * the `list --ranked` ordering (priority × impact × urgency-decay). Higher
 * priority surfaces a decision sooner. Distinct from the numeric Stage-A/B
 * `status.priority` signal — this is the operator's declared intent at author
 * time, the numeric `status.priority` is the framework's computed signal.
 */
export const DECISION_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
export type DecisionPriority = (typeof DECISION_PRIORITIES)[number];

/**
 * AISDLC-463 — numeric weight per categorical priority, used by the
 * `list --ranked` ranking formula. Higher = more urgent. The gaps between
 * tiers are intentionally wide (4 / 3 / 2 / 1) so priority dominates impact
 * and urgency as the primary sort key while still letting the other factors
 * break ties within a tier.
 */
export const DECISION_PRIORITY_WEIGHTS: Record<DecisionPriority, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * AISDLC-1491 — where a historical decision was first written down, carried on a
 * `historical-import` record so the old number (an ADR number, a `D30` row) can still be found.
 */
export interface DecisionImportedFrom {
  /** Adopter-relative path of the document that held the decision. */
  file: string;
  /** The decision's old reference inside that document (ADR number, row id, `D30`). */
  ref: string;
  /** ISO-8601 UTC time the import ran (the event `ts` is the decision's original date). */
  importedAt: string;
}

// ── Decision option (the choices the operator picks from) ────────────────────

export interface DecisionOption {
  /** Slug — e.g. 'opt-a'. */
  id: string;
  description: string;
  /** Bulleted consequences if this option is chosen. */
  consequences?: string[];
  /** Downstream artifacts that depend on this option (issues, RFCs). */
  dependents?: string[];
  /** Follow-up decisions implied by choosing this option. */
  subDecisions?: string[];
}

// ── Decision (projected state) ───────────────────────────────────────────────

export interface DecisionMetadata {
  /** DEC-NNNN — globally unique within the catalog. */
  id: string;
  source: DecisionSource;
  /** Free-form scope reference: 'rfc:RFC-0035', 'issue:AISDLC-285', 'workspace', etc. */
  scope: string;
  /** ISO-8601 UTC timestamp of the `decision-opened` event. */
  created: string;
  /** ISO-8601 UTC timestamp of the most recent event. */
  updated: string;
}

export interface DecisionSpec {
  summary: string;
  body?: string;
  /** OQ-3/OQ-12 — auto-apply + override window gate. Default true. */
  reversible?: boolean;
  options: DecisionOption[];
  /** DEC-NNNN ids that gate this decision. */
  dependsOn?: string[];
  /**
   * RFC-0035 AISDLC-447 — timebox the operator authored. ISO-8601 duration
   * string (e.g. `PT4H`, `P1D`, `P7D`, `P30D`). When omitted the decision
   * has no timebox and is sorted last in `cli-decisions list`.
   *
   * Persisted alongside the computed `status.timeboxExpiresAt` so downstream
   * consumers can re-derive expiry on a different clock if needed, and so
   * the audit log records the operator's authored intent (e.g. `URGENT`
   * resolves to `PT4H` at write time).
   */
  timebox?: string;
  /**
   * AISDLC-463 — operator-authored categorical priority (critical/high/
   * medium/low). Feeds the `list --ranked` formula. Undefined when the
   * author did not declare one; ranking treats absent priority as the
   * lowest tier (`low`) so untyped decisions sort deterministically last.
   */
  priority?: DecisionPriority;
  /**
   * AISDLC-463 — operator-authored impact score in [0,100]. Higher = more
   * downstream blast-radius. Feeds the `list --ranked` formula. Undefined
   * when absent; ranking treats absent impact as a neutral default (50) so
   * it neither inflates nor suppresses the rank relative to scored peers.
   */
  impactScore?: number;
  /**
   * AISDLC-463 — option id the framework auto-selects when the timebox
   * expires unanswered (`cli-decisions auto-expire`). Must reference one of
   * `options[].id`. Undefined when the author wants the decision to stay
   * pending past expiry (operator must answer manually).
   */
  autonomousFallbackOptionId?: string;
  /**
   * AISDLC-1447 — option id the session that framed the question recommended.
   * Must reference one of `options[].id`. Absent on older records and on
   * decisions filed without `--recommended`. Feeds the RFC-0049 OQ-8 deviation
   * set (questions where the operator did not pick the recommendation).
   */
  recommendedOptionId?: string;
  /** AISDLC-1765 — why the opening recommendation was made. Absent on older records. */
  recommendationReason?: string;
  /** AISDLC-1767 — the case against the opening recommendation. */
  counterArgument?: string;
  /** AISDLC-1765 — the record has no options until research attaches them. */
  awaitingResearch?: boolean;
  /** AISDLC-703 — governance-change tag (DEC-0053); see governance-fallback.ts. */
  governanceChange?: GovernanceChange;
  /**
   * AISDLC-463 — backlink to the surfacing context (a PR url, `pr:1234`, or
   * a task id like `AISDLC-463`). Recorded for the audit trail so a resolved
   * decision points back at what raised it.
   */
  contextRef?: string;
  /** RFC-0051 — escalation-chain routing; absent on decisions not raised by `escalate`. */
  escalation?: DecisionEscalation;
  /**
   * AISDLC-873 — one-line standing rule. When set on a decision that is answered
   * and on main, `prompt-rules.js` renders it into the dispatch and executor prompts.
   */
  standingRule?: string;
  /** AISDLC-1491 — origin of a `historical-import` record. */
  importedFrom?: DecisionImportedFrom;
}

export interface DecisionRouting {
  assignedActor?: string | null;
  actorRationale?: string | null;
  llmEligible?: boolean;
  /**
   * For multi-pillar decisions: email addresses of all involved pillar owners
   * (Stage B — AC#3). Empty or absent for single-actor routing.
   */
  subActors?: string[];
}

export interface DecisionCapacity {
  tier?: DecisionTier;
}

export interface DecisionStatus {
  lifecycle: DecisionLifecycle;
  /** AISDLC-1661 — why `spec.recommendedOptionId` is recommended, when research set it. */
  recommendationReason?: string;
  /** AISDLC-1767 — the case against `spec.recommendedOptionId`, when research attached it. */
  counterArgument?: string;
  answeredOptionId?: string | null;
  answeredBy?: string | null;
  /** AISDLC-1612: who wrote the answer (the scribe) when known; `answeredBy` is the principal. */
  answeredRecordedBy?: string | null;
  answeredAt?: string | null;
  supersededBy?: string | null;
  /** AISDLC-1576: the answer a later answer replaced (a reversal), when one did. */
  replacedAnswer?: { optionId: string; by: string | null; at: string | null };
  routing?: DecisionRouting;
  /** Stage A/B/C scoring output — schema-loose at Phase 1. */
  evaluation?: Record<string, unknown>;
  priority?: number | null;
  capacity?: DecisionCapacity;
  deadline?: string | null;
  /**
   * RFC-0035 AISDLC-447 — absolute timebox expiry timestamp (ISO-8601 UTC).
   * Computed at `decision-opened` time as `created + parseTimebox(timebox)`.
   * Updated when a `timebox-extended` event lands. Null / absent for
   * decisions opened without a timebox.
   */
  timeboxExpiresAt?: string | null;
  /**
   * RFC-0051 — tier that currently owns an escalated decision. Starts at
   * `spec.escalation.route` and moves up one tier per `routing-changed` event.
   */
  escalationTier?: EscalationTier;
}

/**
 * Materialized Decision view — the schema described by
 * `spec/schemas/decision.v1.schema.json`. Produced by projecting events
 * with a matching `decisionId` from the append-only log.
 */
export interface Decision {
  apiVersion: 'ai-sdlc.io/v1alpha1';
  kind: 'Decision';
  metadata: DecisionMetadata;
  spec: DecisionSpec;
  status: DecisionStatus;
  /** Full event history (oldest → newest), included in `show` output. */
  decisionLog: DecisionEvent[];
}

// ── Decision events (the append-only log entries) ────────────────────────────

/**
 * The shared envelope every event carries. Per-type fields are added by
 * the event factories below — the union type captures only the discriminator
 * + envelope shape because Phase 1 only writes `decision-opened` events;
 * later phases extend with type-specific payloads.
 */
export interface DecisionEventEnvelope {
  /** Always 'v1' for this schema. */
  eventVersion: 'v1';
  type: DecisionEventType;
  /** ISO-8601 UTC timestamp at append time. */
  ts: string;
  /** DEC-NNNN — the decision this event applies to. */
  decisionId: string;
  /** Actor (operator email, agent role, 'framework'). */
  by?: string;
}

/**
 * The `decision-opened` event carries the full initial Decision spec —
 * subsequent events only carry deltas. This makes `decision-opened` the
 * minimal event needed to materialize a Decision (Phase 1 ships only this
 * type via `cli-decisions add`).
 */
export interface DecisionOpenedEvent extends DecisionEventEnvelope {
  type: 'decision-opened';
  source: DecisionSource;
  scope: string;
  summary: string;
  body?: string;
  reversible?: boolean;
  options: DecisionOption[];
  dependsOn?: string[];
  /** Optional initial routing assignment captured at open time. */
  routing?: DecisionRouting;
  /** Optional initial capacity tier (RFC-0016 t-shirt size). */
  capacity?: DecisionCapacity;
  /** Optional initial deadline. */
  deadline?: string | null;
  /**
   * RFC-0035 AISDLC-447 — operator-authored timebox as an ISO-8601 duration
   * (`PT4H`, `P1D`, `P7D`, `P30D`, ...). Categorical aliases (URGENT, 24H,
   * WEEK, BACKLOG) are resolved to ISO-8601 form before the event is
   * appended (see {@link parseTimebox}).
   */
  timebox?: string;
  /**
   * RFC-0035 AISDLC-447 — absolute expiry timestamp (ISO-8601 UTC) computed
   * at append time. Persisted on the event so the projection doesn't have
   * to re-derive (and so two readers on different clocks agree on when the
   * decision expires).
   */
  timeboxExpiresAt?: string;
  /** AISDLC-463 — operator-authored categorical priority (see DecisionSpec). */
  priority?: DecisionPriority;
  /** AISDLC-463 — operator-authored impact score [0,100] (see DecisionSpec). */
  impactScore?: number;
  /** AISDLC-463 — autonomous-fallback option id chosen at timebox expiry. */
  autonomousFallbackOptionId?: string;
  /** AISDLC-1447 — recommended option id (see DecisionSpec). */
  recommendedOptionId?: string;
  /** AISDLC-1765 — why the recommended option is recommended (see DecisionSpec). */
  recommendationReason?: string;
  /** AISDLC-1767 — the case against the recommended option (see DecisionSpec). */
  counterArgument?: string;
  /** AISDLC-1765 — no options until research (see DecisionSpec). */
  awaitingResearch?: boolean;
  /** AISDLC-703 — governance-change tag (DEC-0053). */
  governanceChange?: GovernanceChange;
  /** AISDLC-463 — surfacing-context backlink (PR url / `pr:N` / task id). */
  contextRef?: string;
  /** RFC-0051 — escalation-chain routing (see {@link DecisionEscalation}). */
  escalation?: DecisionEscalation;
  /**
   * AISDLC-873 — one-line standing rule. When set on a decision that is answered
   * and on main, `prompt-rules.js` renders it into the dispatch and executor prompts.
   */
  standingRule?: string;
  /** AISDLC-1491 — origin of a `historical-import` record (required for that source). */
  importedFrom?: DecisionImportedFrom;
}

/**
 * RFC-0051 — `routing-changed` event: an unanswered escalated decision moved up
 * one tier because its timebox lapsed. Silence never moves a decision down.
 */
export interface RoutingChangedEvent extends DecisionEventEnvelope {
  type: 'routing-changed';
  fromTier: EscalationTier;
  toTier: EscalationTier;
  /** Why the decision moved, e.g. `timebox of 30 minutes lapsed`. */
  reason?: string;
}

/**
 * RFC-0035 AISDLC-447 — `timebox-extended` event.
 *
 * Emitted by the operator-override path (`cli-decisions extend <id>
 * --timebox <new>`) to push the expiry timestamp out. Carries the previous
 * + new ISO durations and the new computed expiry so the audit log is
 * self-contained: a reader on a different clock can verify the math.
 */
export interface TimeboxExtendedEvent extends DecisionEventEnvelope {
  type: 'timebox-extended';
  /** The new ISO-8601 duration (categorical aliases resolved). */
  newTimebox: string;
  /** Absolute expiry timestamp after extension (ISO-8601 UTC). */
  newTimeboxExpiresAt: string;
  /** The prior expiry timestamp this extension supersedes. Null when the decision had no timebox before. */
  previousTimeboxExpiresAt: string | null;
  /** Optional operator rationale for the extension. */
  rationale?: string;
}

/**
 * RFC-0035 Phase 4 — `operator-answered` event.
 *
 * Emitted when an operator (or the framework, per Stage A/B/C auto-decision)
 * resolves a Decision by picking one of its declared options. The projection
 * folds this event into `status.lifecycle = 'answered'`.
 */
export interface OperatorAnsweredEvent extends DecisionEventEnvelope {
  type: 'operator-answered';
  /** The `id` field of the chosen `DecisionOption`. */
  chosenOptionId: string;
  /** Optional free-text rationale for the choice. */
  rationale?: string;
  /** AISDLC-1663: an option the answer adds to the decision; `chosenOptionId` names it. */
  addedOption?: DecisionOption;
  /**
   * AISDLC-463 — surfacing-context backlink captured at resolve time (the
   * `--context-ref` value: a PR url, `pr:N`, or task id). Falls back to the
   * decision's `spec.contextRef` when the resolver doesn't override it.
   */
  contextRef?: string;
  /**
   * AISDLC-463 — the agent / surface that raised the decision, where known
   * (e.g. an in-session AskUserQuestion wrapper). Recorded for audit
   * completeness; absent for operator-initiated resolves with no surfacing
   * agent.
   */
  surfacingAgent?: string;
  /**
   * AISDLC-1612 — the scribe: the verified identity of the process that wrote this answer (the
   * roster session name, or `terminal` for a caller outside the roster). `by` is the principal.
   * Absent on older records.
   */
  recordedBy?: string;
  /** AISDLC-1612 — the typed operator prompt that delegated an operator-rank answer to a session. */
  operatorPrompt?: OperatorPromptEvidence;
}

/** AISDLC-1612 — the transcript line an operator-rank answer written by a session cites. */
export interface OperatorPromptEvidence {
  uuid: string;
  sessionId: string;
  timestamp: string;
  quote: string;
  /** Set when the operator approved in chat before the decision record was opened. */
  beforeOpened?: true;
}

/**
 * AISDLC-463 — `auto-expired` event.
 *
 * Emitted by `cli-decisions auto-expire` when a pending decision's timebox
 * has lapsed AND it declared an `autonomousFallbackOptionId`. The framework
 * picks the fallback option and records the lapse. The projection folds this
 * into `lifecycle: 'answered'` (the fallback IS the answer) with
 * `answeredBy: 'auto-expired'` so the audit trail distinguishes an autonomous
 * fallback from an operator answer.
 */
export interface AutoExpiredEvent extends DecisionEventEnvelope {
  type: 'auto-expired';
  /** The fallback option id the framework selected (== spec.autonomousFallbackOptionId). */
  chosenOptionId: string;
  /** Fallback reason, e.g. `"fallback after PT4H timebox"`. Recorded as the audit rationale. */
  rationale: string;
  /** The expiry timestamp that triggered the fallback (ISO-8601 UTC). */
  expiredAt: string;
  /** AISDLC-463 — surfacing-context backlink carried over from spec.contextRef. */
  contextRef?: string;
}

/**
 * Discriminated union of every event the projection knows how to fold.
 * Phase 1 only emits `DecisionOpenedEvent`; Phase 2 adds `RecommendationIssuedEvent`;
 * Phase 4 adds `OperatorAnsweredEvent`. The projection tolerates unknown event
 * types so the reader stays forward-compatible when a later phase adds a new type.
 */
export type DecisionEvent =
  | DecisionOpenedEvent
  | RecommendationIssuedEvent
  | OperatorAnsweredEvent
  | StageCCompletedEvent
  | OverriddenEvent
  | TimeboxExtendedEvent
  | AutoExpiredEvent
  | RoutingChangedEvent
  | SupersededEvent
  | DecisionWithdrawnEvent
  | KpiAcknowledgedEvent
  | KpiMitigationEvent
  | KpiAlarmEventsEvent
  | ResearchRecommendationEvent
  | (DecisionEventEnvelope & {
      type: Exclude<
        DecisionEventType,
        | 'decision-opened'
        | 'recommendation-issued'
        | 'operator-answered'
        | 'stage-c-completed'
        | 'overridden'
        | 'timebox-extended'
        | 'auto-expired'
        | 'routing-changed'
        | 'superseded'
        | 'decision-withdrawn'
        | 'kpi-acknowledged'
        | 'kpi-mitigation'
        | 'research-recommendation'
      >;
    } & Record<string, unknown>);

// ── Stage A output types (Phase 2) ──────────────────────────────────────────

/**
 * RFC-0035 §5.1 blast-radius from RFC-0014 dep-graph traversal.
 */
export interface StageABlastRadius {
  /** Open tasks whose dep-on list includes this decision (or scope-referenced task). */
  blockedTaskCount: number;
  /** RFCs with open questions that this decision's scope references. */
  blockedRfcCount: number;
  /** Engineering / product / design pillars affected. */
  affectedPillars: string[];
}

/**
 * Duplicate-detection result (Levenshtein + normalized-summary).
 */
export interface StageADuplicateCheck {
  isDuplicate: boolean;
  /** DEC-NNNN of the candidate, or null when unique. */
  candidateId: string | null;
  /** Normalised similarity score [0,1] — 1 = identical. */
  similarity: number;
}

/**
 * Per-decision Stage A signal breakdown stored on the Decision record
 * (AC#4 — stored in `status.evaluation.stageA`).
 */
export interface StageAOutput {
  /** 1. Schema validity — JSON-schema + structural checks. */
  schemaValidity: { valid: boolean; reasons: string[] };
  /** 2. Blast-radius from RFC-0014 dep-graph (AC#2). */
  blastRadius: StageABlastRadius;
  /** 3. Reference resolution — scope + dependsOn refs resolved against graph. */
  referenceResolution: { resolved: boolean; broken: string[] };
  /** 4. Decision-tree depth — max depth of declared subDecisions[]. */
  decisionTreeDepth: number;
  /** 5. Capacity arithmetic — proposed actor vs remaining daily budget. */
  capacityCheck: { withinBudget: boolean; reason: string };
  /** 6. Reversibility — pattern-match against irreversible categories. */
  reversibility: 'reversible' | 'one-way' | 'unknown';
  /**
   * Present only when the judgment layer answered `reversible` for a decision the phrase
   * list left `unknown`. Informational: `reversibility` stays `unknown`, because only an
   * explicit field or the operator may let a decision be routed to the framework.
   */
  judgedReversibility?: 'reversible';
  /** 7. Duplicate detection — Levenshtein against open decisions. */
  duplicateDetection: StageADuplicateCheck;
  /** Composite priority signal [0,1]. Higher = more urgent. */
  prioritySignal: number;
  /**
   * AC#3 — true when all inputs are deterministic and no Stage B/C LLM call
   * is needed to determine routing and priority.
   */
  resolvedByStageA: boolean;
  /**
   * Actor determined unambiguously by Stage A alone, or null when Stage B/C
   * is needed to resolve routing.
   */
  routingActor: string | null;
}

// ── Stage B output types (Phase 3) ──────────────────────────────────────────

/**
 * RFC-0035 §5.2 — Load-bearing-ness rubric sub-scores.
 * 3/4 deterministic in Phase 3; reversibility may need LLM for novel
 * categories (Phase 5 will fill the fourth dimension via Haiku-class call).
 */
export interface StageBLoadBearingScore {
  /** Composite load-bearing-ness score [0,1]. */
  score: number;
  /** Reversibility sub-score: one-way=1.0, unknown=0.5, reversible=0.0. */
  reversibility: number;
  /** Blast-radius sub-score (log-diminishing per OQ-2). */
  blastRadius: number;
  /** Downstream-decision count sub-score (decision tree depth). */
  downstreamDecisions: number;
  /** Deadline-criticality sub-score: overdue=1.0, no deadline=0.0. */
  deadlineCriticality: number;
}

/**
 * RFC-0035 §5.2 — LLM-confidence rubric sub-scores.
 * Phase 3 implements 2/4 deterministic dimensions; novelty and
 * exemplar-similarity default to 0.5 (conservative placeholder) until
 * Phase 5 adds the Haiku-class LLM calls.
 */
export interface StageBLlmConfidenceScore {
  /** Composite LLM-confidence score [0,1]. */
  score: number;
  /** Whether the decision body references an RFC-stated position. */
  rfcStatedPositionPresence: number;
  /** Completeness of the decision's evidence (body + option consequences). */
  evidenceCompleteness: number;
  /** Novelty score — 0.5 unless the judgment layer supplied one. */
  novelty: number;
  /** Exemplar-similarity score — 0.5 unless the judgment layer supplied one. */
  exemplarSimilarity: number;
}

/**
 * RFC-0035 §5.2 — Actor-fit rubric sub-scores.
 * Fully deterministic given RFC-0029 pillar tagging.
 * Override-history and expertise-tag are 0.5 placeholders until Phase 9.
 */
export interface StageBActorFitScore {
  /** Composite actor-fit score [0,1]. */
  score: number;
  /** Single-pillar=1.0, multi-pillar=0.5, no-pillars=0.0. */
  declaredPillarMatch: number;
  /** Within budget=1.0, over budget=0.0. */
  capacityAvailability: number;
  /** Override-history fit — 0.5 until Phase 9 (no history). */
  overrideHistoryFit: number;
  /** Expertise-tag match — 0.5 until Phase 9 (no tag data). */
  expertiseTagMatch: number;
}

/**
 * RFC-0035 §5.2 — Cost-of-block rubric sub-scores.
 * Fully deterministic from dep-graph + deadline + tier.
 * Downstream-PR count is 0.0 in Phase 3 (no PR data).
 */
export interface StageBCostOfBlockScore {
  /** Composite cost-of-block score [0,1]. */
  score: number;
  /** blockedTaskCount × tier-weight, log-normalised. */
  taskBlockScore: number;
  /** Deadline distance score: overdue=1.0, no deadline=0.0. */
  deadlineScore: number;
  /** Downstream-PR count score — 0.0 until Phase 8 (no PR data). */
  downstreamPRScore: number;
}

/**
 * RFC-0035 §5.2 — Stage B rubric scores (four dimensions each [0,1]).
 */
export interface StageBRubricScores {
  loadBearing: StageBLoadBearingScore;
  llmConfidence: StageBLlmConfidenceScore;
  actorFit: StageBActorFitScore;
  costOfBlock: StageBCostOfBlockScore;
}

/**
 * RFC-0035 §6.2 — Actor routing result from Stage B.
 *
 * AC#2: single primary actor + sub-actor list.
 * AC#3: multi-pillar decisions populate `subActors` with each pillar's owner.
 * AC#4: `subActors` only contains CONFIGURED owners (never auto-fills all three).
 */
export interface StageBActorRoute {
  /**
   * Primary actor: email / 'framework' / 'operator' / 'pillar:<name>'.
   * 'framework' = auto-decide; 'operator' = escalate to cross-pillar owner.
   */
  primaryActor: string;
  /**
   * For multi-pillar decisions: email addresses of all involved pillar owners.
   * Empty when routing is single-actor. Never contains actors not in the
   * PillarOwnerConfig (AC#4 — never auto-fills missing entries).
   */
  subActors: string[];
  /**
   * Human-readable rationale for this routing decision (AC#6 — stored on
   * Decision record via projection into `status.routing.actorRationale`).
   */
  rationale: string;
  /** Whether the decision is LLM-auto-resolve eligible (Stage A+B assessment). */
  llmEligible: boolean;
}

/**
 * RFC-0035 Phase 3 — Stage B output.
 *
 * Produced by `runStageB()` in `stage-b.ts`. Stored on the Decision record
 * via a `recommendation-issued` event (AC#6 — `routing.rationale` projected
 * into `status.routing.actorRationale`).
 */
export interface StageBOutput {
  rubricScores: StageBRubricScores;
  routing: StageBActorRoute;
  /** Composite confidence score [0,1] — weighted average of the 4 rubric scores. */
  compositeScore: number;
  /**
   * Whether Stage B was able to determine routing without Stage C LLM.
   * Per §5.3: Stage C fires when compositeScore is in the mid-band [0.4, 0.7].
   * True when compositeScore >= 0.7 (high confidence) or < 0.4 (low confidence).
   */
  resolvedByStageB: boolean;
}

// ── Stage C output types (Phase 5 — RFC-0035 §5.3) ───────────────────────────

/**
 * RFC-0035 §5.3 — Stage C LLM evaluation. Phase 5 (AISDLC-289).
 *
 * Stage C composes with the RFC-0024 shared classifier substrate
 * (`pipeline-cli/src/classifier/substrate/`) via the `decision-recommendation`
 * task type. It does NOT re-implement LLM invocation; the substrate
 * handles prompt building, response validation, corpus capture, override
 * window, and silence-as-positive promotion.
 *
 * Stage C fires only when Stage B's composite score lands in the mid-band
 * `[0.4, 0.7]` per §5.3 — outside that band Stage B is already confident
 * (high) or already certain-it-needs-operator (low) and the LLM call would
 * add no signal.
 */
export interface StageCRecommendation {
  /** The option-id the LLM recommends. Always one of the decision's option ids. */
  optionId: string;
  /** Self-reported confidence in [0,1]. */
  confidence: number;
  /** One- or two-sentence rationale. */
  rationale: string;
}

/**
 * One alternative the LLM considered. The framework surfaces these alongside
 * the primary recommendation so the operator can scan the trade-offs.
 */
export interface StageCAlternative {
  optionId: string;
  pros: string[];
  cons: string[];
}

/**
 * A sub-decision the LLM identified as implied-by the chosen option. The
 * framework files these as follow-up Decisions when the operator picks
 * the corresponding option.
 */
export interface StageCSubDecisionImplied {
  /** The option that triggers this sub-decision. */
  optionId: string;
  /** One-line follow-up question. */
  followUp: string;
}

/**
 * Routing recommendation Stage C may emit when the Stage A+B routing was
 * inconclusive. Surfaces as a soft suggestion — the operator still owns
 * the routing decision.
 */
export interface StageCRoutingRecommendation {
  /** Suggested actor identifier (email / 'framework' / 'operator'). */
  actor: string;
  /** Why this actor — surfaced in the digest. */
  rationale: string;
}

/**
 * Stage C full evaluation envelope. Persisted on the Decision record via
 * the `stage-c-completed` event. Mirrors the §5.3 DecisionEvaluation
 * interface from the RFC body.
 */
export interface StageCOutput {
  /** The classifier substrate's substrate-entry id (corpus pointer for override capture). */
  corpusEntryId: string | null;
  /** The effective threshold the substrate compared `confidence` against. */
  effectiveThreshold: number;
  /** The model identifier the substrate resolved (the central Haiku id by default). */
  model: string;
  /** Whether `confidence >= effectiveThreshold` AND no invoker / parse errors. */
  metBehindThreshold: boolean;
  /** Primary recommendation. */
  recommendation: StageCRecommendation;
  /**
   * Alternatives the LLM weighed. Phase 5 may leave this empty — the
   * substrate's lean prompt only asks for the recommendation; richer
   * alternatives ship in Phase 6 (decision support surface).
   */
  alternativesConsidered: StageCAlternative[];
  /**
   * Steel-manned objections to the recommendation. Phase 5 leaves this
   * empty (Phase 6 adversarial-CA path adds them — OQ-9).
   */
  counterArguments: string[];
  /** Implied sub-decisions (Phase 5: empty; Phase 6+ enriches). */
  subDecisionsImplied: StageCSubDecisionImplied[];
  /** Optional routing recommendation. */
  routingRecommendation?: StageCRoutingRecommendation;
  /**
   * Whether the framework MAY auto-decide when `metBehindThreshold &&
   * decision.spec.reversible`. False when the LLM signalled it's not
   * confident enough OR when the decision is irreversible.
   */
  llmAnswerEligible: boolean;
  /**
   * When Stage C auto-applied (because reversible + metBehindThreshold +
   * llmAnswerEligible), the timestamp the override window opened. Null when
   * Stage C did NOT auto-apply (operator-confirm path).
   */
  autoApplyAt?: string | null;
  /**
   * Override-window length in hours at auto-apply time. Persisted on the
   * event so post-mortem analysis can reproduce what the operator was
   * timeboxed against.
   */
  overrideWindowHours?: number;
  /**
   * Captured invoker / validation error when the LLM call failed. The
   * substrate falls open to a `pending` sentinel; we surface the reason
   * so operators can see why a particular Stage C deferred.
   */
  error?: string;
}

/**
 * RFC-0035 Phase 5 — `stage-c-completed` event.
 *
 * Emitted after Stage C evaluates a decision via the shared classifier
 * substrate. Carries the full `StageCOutput`. The projection folds this
 * into `status.evaluation.stageC`. When `autoApplyAt` is set, the same
 * tick also emits an `operator-answered` event with `by: 'framework'`
 * which moves the decision to `lifecycle: 'answered'`.
 */
export interface StageCCompletedEvent extends DecisionEventEnvelope {
  type: 'stage-c-completed';
  stageC: StageCOutput;
  /**
   * Whether the framework auto-applied the recommendation (i.e. also emitted
   * an `operator-answered` event with `by: 'framework'`). When false, the
   * decision stays in `lifecycle: 'open'` awaiting explicit operator answer.
   */
  autoApplied: boolean;
}

/**
 * RFC-0035 Phase 5 — `overridden` event.
 *
 * Emitted when an operator overrides a framework auto-applied recommendation
 * within the override window. The projection folds this into
 * `status.lifecycle: 'answered'` (the override is itself the answer) AND
 * marks the prior auto-applied answer as superseded by the override.
 *
 * The substrate's `recordOperatorOverride()` is invoked in parallel to
 * flip the corpus entry's polarity to `negative` — this event is the
 * decision-log mirror of that corpus mutation.
 */
export interface OverriddenEvent extends DecisionEventEnvelope {
  type: 'overridden';
  /** The option id the operator picked instead. */
  chosenOptionId: string;
  /** The option id the framework had auto-applied. */
  supersededOptionId: string;
  /** Optional operator-supplied reason. */
  rationale?: string;
}

/**
 * AISDLC-1162 — `superseded` event. Closes a decision overruled by a later one
 * without recording any of its own options as chosen (RFC-0035 §4.2).
 */
export interface SupersededEvent extends DecisionEventEnvelope {
  type: 'superseded';
  /** The decision that overruled this one (`DEC-NNNN`). */
  supersededBy: string;
  reason: string;
}

/**
 * AISDLC-1501 — `decision-withdrawn` event. Closes a decision that no longer
 * needs answering: nothing chose an option and nothing overruled it. The actor
 * is the envelope `by` field.
 */
export interface DecisionWithdrawnEvent extends DecisionEventEnvelope {
  type: 'decision-withdrawn';
  reason: string;
  by: string;
}

/**
 * AISDLC-1533 — `kpi-acknowledged` event. The owner of a KPI breach episode (`kpi:<name>` scope)
 * records a cause from the fixed list and the mitigations taken or queued. The event time is the
 * acknowledgement time. It changes no lifecycle: the episode closes only on recovery.
 */
export interface KpiAcknowledgedEvent extends DecisionEventEnvelope {
  type: 'kpi-acknowledged';
  /** One of `KPI_CAUSES`. */
  cause: string;
  /** Free text; required for the cause `other`. */
  causeText?: string;
  mitigations: string[];
  by: string;
}

/**
 * AISDLC-1534 — `kpi-mitigation` event on a KPI breach episode. `action`: a mitigation dispatch took
 * on its own (`action` is one of the two ids in `kpi/mitigations.ts`, `prs` the PRs it touched).
 * `request`: something dispatch asks the planner to do (`split`, `reprioritise`, `pause`).
 * `delivered`: the request stamped `requestTs` reached the planner. It changes no lifecycle.
 */
export interface KpiMitigationEvent extends DecisionEventEnvelope {
  type: 'kpi-mitigation';
  kind: 'action' | 'request' | 'delivered';
  /** An action id, or a request kind. */
  action: string;
  /** `#<pr>` or, for a re-run, `#<pr>@<head sha>`. */
  prs: string[];
  text?: string;
  /** `delivered` only: the `ts` of the request it delivers. */
  requestTs?: string;
  by: string;
}

/**
 * AISDLC-1750 — `kpi-alarm-events` event on a `kpi-alarm:late-pr` record. It replaces the board
 * events listed in the record's body and changes no lifecycle.
 */
export interface KpiAlarmEventsEvent extends DecisionEventEnvelope {
  type: 'kpi-alarm-events';
  events: BoardEvent[];
  draft?: boolean;
  /** Set on the list recorded when the tick closed the record itself. */
  closing?: boolean;
  by: string;
}

// ── recommendation-issued event (Phase 2+3) ──────────────────────────────────

/**
 * Emitted when Stage A (and optionally Stage B/C) produces a recommendation.
 * Phase 2 ships the Stage A portion; Phase 3 adds the optional `stageB` field.
 * Stored on the Decision record via the projection (AC#4).
 */
export interface RecommendationIssuedEvent extends DecisionEventEnvelope {
  type: 'recommendation-issued';
  /** Stage A output — always present for Phase 2+ events. */
  stageA: StageAOutput;
  /** Stage B output — present when Phase 3 rubric scoring has run. */
  stageB?: StageBOutput;
  /** Composite priority signal carried here for quick access in the projection. */
  prioritySignal: number;
  /** Routing recommendation from Stage A or Stage B. */
  routing?: DecisionRouting;
  /** AC#3 — whether Stage A resolved routing without Stage B/C. */
  resolvedByStageA: boolean;
  /** Whether Stage B resolved routing without Stage C LLM. */
  resolvedByStageB?: boolean;
}

// ── research-recommendation event (AISDLC-1661) ──────────────────────────────

/**
 * The research step's recommendation, recorded by `cli-decisions evidence attach` together with a
 * passing ledger. It answers nothing and changes no lifecycle state.
 */
export interface ResearchRecommendationEvent extends DecisionEventEnvelope {
  type: 'research-recommendation';
  recommendedOptionId: string;
  reason: string;
  /** AISDLC-1767 — the case against this recommendation. Absent on older events. */
  counterArgument?: string;
  /** AISDLC-1765 — the researched options; they replace the options of the decision. */
  options?: DecisionOption[];
}

/** AISDLC-1765 — the two stand-in options `open-rfc-questions` used to write. */
const STAND_IN_OPTION_IDS = ['opt-answer', 'opt-defer'];

/** True when the record has no real options yet, so research must supply them. */
export function awaitsRealOptions(decision: Decision): boolean {
  if (decision.spec.awaitingResearch === true) return true;
  const ids = decision.spec.options.map((o) => o.id);
  return (
    decision.metadata.source === 'rfc-open-question' &&
    ids.length === STAND_IN_OPTION_IDS.length &&
    STAND_IN_OPTION_IDS.every((id) => ids.includes(id))
  );
}

// ── Validators ───────────────────────────────────────────────────────────────

const ID_PATTERN = /^DEC-[0-9]{4,}$/;
const OPTION_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export function isValidDecisionId(id: string): boolean {
  return typeof id === 'string' && ID_PATTERN.test(id);
}

function optionsProblem(options: unknown): string | null {
  if (!Array.isArray(options) || options.length === 0) return 'options must be a non-empty array';
  for (const opt of options as unknown[]) {
    if (!opt || typeof opt !== 'object') return 'option not an object';
    const o = opt as Record<string, unknown>;
    if (typeof o.id !== 'string' || !OPTION_ID_PATTERN.test(o.id)) {
      return `option id must match ${OPTION_ID_PATTERN}`;
    }
    if (typeof o.description !== 'string' || o.description.length === 0) {
      return 'option description is required';
    }
  }
  return null;
}

/**
 * Structural validation for a raw decision-event line read from the log.
 * Returns an error message on the first violation, or null when valid.
 * Tolerates unknown additional fields (forward-compat).
 */
export function validateDecisionEvent(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return 'not an object';
  const r = raw as Record<string, unknown>;

  if (r.eventVersion !== 'v1') return 'eventVersion: must be "v1"';
  if (typeof r.type !== 'string' || !DECISION_EVENT_TYPES.includes(r.type as DecisionEventType)) {
    return `type: must be one of ${DECISION_EVENT_TYPES.join('|')}`;
  }
  if (typeof r.ts !== 'string' || r.ts.length === 0) return 'ts: missing or empty';
  if (typeof r.decisionId !== 'string' || !ID_PATTERN.test(r.decisionId)) {
    return 'decisionId: must match DEC-NNNN';
  }

  if (r.type === 'stage-c-completed') {
    if (!r.stageC || typeof r.stageC !== 'object') {
      return 'stage-c-completed: stageC payload is required';
    }
    const sc = r.stageC as Record<string, unknown>;
    if (!sc.recommendation || typeof sc.recommendation !== 'object') {
      return 'stage-c-completed: stageC.recommendation is required';
    }
    const rec = sc.recommendation as Record<string, unknown>;
    if (typeof rec.optionId !== 'string' || rec.optionId.length === 0) {
      return 'stage-c-completed: stageC.recommendation.optionId is required';
    }
    if (typeof rec.confidence !== 'number' || !Number.isFinite(rec.confidence)) {
      return 'stage-c-completed: stageC.recommendation.confidence must be a finite number';
    }
    if (typeof r.autoApplied !== 'boolean') {
      return 'stage-c-completed: autoApplied (boolean) is required';
    }
  }

  if (r.type === 'operator-answered' && r.addedOption !== undefined) {
    const added = r.addedOption as Partial<DecisionOption> | null;
    if (
      typeof added?.id !== 'string' ||
      !OPTION_ID_PATTERN.test(added.id) ||
      typeof added.description !== 'string' ||
      added.description.trim() === '' ||
      added.id !== r.chosenOptionId
    ) {
      return 'operator-answered: addedOption must have the chosen option id and a description';
    }
  }

  if (r.type === 'superseded') {
    if (typeof r.supersededBy !== 'string' || !/^DEC-\d{4,}$/.test(r.supersededBy)) {
      return 'superseded: supersededBy must match DEC-NNNN';
    }
    if (typeof r.reason !== 'string' || r.reason.trim().length === 0) {
      return 'superseded: reason is required';
    }
  }

  if (r.type === 'kpi-acknowledged') {
    const problem = kpiCauseProblem(r.cause, r.causeText);
    if (problem) return `kpi-acknowledged: ${problem}`;
    if (!Array.isArray(r.mitigations) || r.mitigations.some((m) => typeof m !== 'string')) {
      return 'kpi-acknowledged: mitigations must be a list of strings';
    }
    if (typeof r.by !== 'string' || r.by.trim().length === 0) {
      return 'kpi-acknowledged: by is required';
    }
  }

  if (r.type === 'kpi-alarm-events') {
    const events = r.events as Partial<BoardEvent>[] | undefined;
    if (
      !Array.isArray(events) ||
      events.some((e) => typeof e?.kind !== 'string' || typeof e.from !== 'string')
    ) {
      return 'kpi-alarm-events: events must be a list with a kind and a from time';
    }
    if (typeof r.by !== 'string' || r.by.trim().length === 0) {
      return 'kpi-alarm-events: by is required';
    }
  }

  if (r.type === 'research-recommendation') {
    if (
      typeof r.recommendedOptionId !== 'string' ||
      !OPTION_ID_PATTERN.test(r.recommendedOptionId)
    ) {
      return `research-recommendation: recommendedOptionId must match ${OPTION_ID_PATTERN}`;
    }
    if (typeof r.reason !== 'string' || r.reason.trim().length === 0) {
      return 'research-recommendation: reason is required';
    }
    if (r.counterArgument !== undefined && typeof r.counterArgument !== 'string') {
      return 'research-recommendation: counterArgument must be a string';
    }
    if (r.options !== undefined) {
      const problem = optionsProblem(r.options);
      if (problem) return `research-recommendation: ${problem}`;
      if (!(r.options as DecisionOption[]).some((o) => o.id === r.recommendedOptionId)) {
        return 'research-recommendation: recommendedOptionId must be one of the options';
      }
    }
  }

  if (r.type === 'kpi-mitigation') {
    if (r.kind !== 'action' && r.kind !== 'request' && r.kind !== 'delivered') {
      return 'kpi-mitigation: kind must be action, request or delivered';
    }
    if (typeof r.action !== 'string' || r.action.trim().length === 0) {
      return 'kpi-mitigation: action is required';
    }
    if (!Array.isArray(r.prs) || r.prs.some((p) => typeof p !== 'string')) {
      return 'kpi-mitigation: prs must be a list of strings';
    }
    if (typeof r.by !== 'string' || r.by.trim().length === 0) {
      return 'kpi-mitigation: by is required';
    }
  }

  if (r.type === 'decision-withdrawn') {
    if (typeof r.reason !== 'string' || r.reason.trim().length === 0) {
      return 'decision-withdrawn: reason is required';
    }
    if (typeof r.by !== 'string' || r.by.trim().length === 0) {
      return 'decision-withdrawn: by is required';
    }
  }

  if (r.type === 'overridden') {
    if (typeof r.chosenOptionId !== 'string' || r.chosenOptionId.length === 0) {
      return 'overridden: chosenOptionId is required';
    }
    if (typeof r.supersededOptionId !== 'string' || r.supersededOptionId.length === 0) {
      return 'overridden: supersededOptionId is required';
    }
  }

  if (r.type === 'timebox-extended') {
    if (typeof r.newTimebox !== 'string' || r.newTimebox.length === 0) {
      return 'timebox-extended: newTimebox is required';
    }
    if (typeof r.newTimeboxExpiresAt !== 'string' || r.newTimeboxExpiresAt.length === 0) {
      return 'timebox-extended: newTimeboxExpiresAt is required';
    }
    // previousTimeboxExpiresAt is required-by-key but may be null when the
    // decision had no timebox prior to the extension.
    if (
      r.previousTimeboxExpiresAt !== null &&
      (typeof r.previousTimeboxExpiresAt !== 'string' || r.previousTimeboxExpiresAt.length === 0)
    ) {
      return 'timebox-extended: previousTimeboxExpiresAt must be string or null';
    }
  }

  if (r.type === 'auto-expired') {
    if (typeof r.chosenOptionId !== 'string' || r.chosenOptionId.length === 0) {
      return 'auto-expired: chosenOptionId is required';
    }
    if (typeof r.rationale !== 'string' || r.rationale.length === 0) {
      return 'auto-expired: rationale is required';
    }
    if (typeof r.expiredAt !== 'string' || r.expiredAt.length === 0) {
      return 'auto-expired: expiredAt is required';
    }
  }

  if (r.type === 'routing-changed') {
    if (!ESCALATION_TIERS.includes(r.fromTier as EscalationTier)) {
      return `routing-changed: fromTier must be one of ${ESCALATION_TIERS.join('|')}`;
    }
    if (!ESCALATION_TIERS.includes(r.toTier as EscalationTier)) {
      return `routing-changed: toTier must be one of ${ESCALATION_TIERS.join('|')}`;
    }
  }

  if (r.type === 'decision-opened') {
    if (typeof r.summary !== 'string' || r.summary.length === 0) {
      return 'decision-opened: summary is required';
    }
    if (r.escalation !== undefined) {
      const e = r.escalation as Record<string, unknown> | null;
      if (
        !e ||
        typeof e !== 'object' ||
        !ESCALATION_ROUTES.includes(e.route as EscalationRoute) ||
        typeof e.taskId !== 'string' ||
        e.taskId.length === 0 ||
        typeof e.parked !== 'boolean' ||
        (e.raisedBy !== undefined && typeof e.raisedBy !== 'string')
      ) {
        return 'decision-opened: escalation must be {route: operational|design|operator, taskId, parked, raisedBy?}';
      }
    }
    // AISDLC-463 — validate the new optional author fields when present.
    if (r.priority !== undefined && !DECISION_PRIORITIES.includes(r.priority as DecisionPriority)) {
      return `decision-opened: priority must be one of ${DECISION_PRIORITIES.join('|')}`;
    }
    if (
      r.impactScore !== undefined &&
      (typeof r.impactScore !== 'number' ||
        !Number.isFinite(r.impactScore) ||
        r.impactScore < 0 ||
        r.impactScore > 100)
    ) {
      return 'decision-opened: impactScore must be a number in [0,100]';
    }
    if (
      r.autonomousFallbackOptionId !== undefined &&
      (typeof r.autonomousFallbackOptionId !== 'string' ||
        !OPTION_ID_PATTERN.test(r.autonomousFallbackOptionId))
    ) {
      return `decision-opened: autonomousFallbackOptionId must match ${OPTION_ID_PATTERN}`;
    }
    if (typeof r.source !== 'string' || !DECISION_SOURCES.includes(r.source as DecisionSource)) {
      return `decision-opened: source must be one of ${DECISION_SOURCES.join('|')}`;
    }
    if (typeof r.scope !== 'string' || r.scope.length === 0) {
      return 'decision-opened: scope is required';
    }
    if (r.source === 'historical-import' || r.importedFrom !== undefined) {
      const f = r.importedFrom as Record<string, unknown> | null | undefined;
      if (
        !f ||
        typeof f !== 'object' ||
        typeof f.file !== 'string' ||
        f.file.length === 0 ||
        typeof f.ref !== 'string' ||
        f.ref.length === 0 ||
        typeof f.importedAt !== 'string' ||
        f.importedAt.length === 0
      ) {
        return 'decision-opened: importedFrom must be {file, ref, importedAt} on a historical-import record';
      }
    }
    const awaiting = r.awaitingResearch === true && r.source === 'rfc-open-question';
    if (!(awaiting && Array.isArray(r.options) && r.options.length === 0)) {
      const problem = optionsProblem(r.options);
      if (problem) return `decision-opened: ${problem}`;
    }
  }

  return null;
}

// ── ID generation ────────────────────────────────────────────────────────────

/**
 * Format a numeric counter as a DEC-NNNN id with 4-digit zero padding (the
 * suffix grows beyond 4 digits naturally for catalogs > 9999 decisions).
 */
export function formatDecisionId(counter: number): string {
  if (!Number.isInteger(counter) || counter < 1) {
    throw new Error(`[decisions] invalid id counter: ${counter}`);
  }
  return `DEC-${counter.toString().padStart(4, '0')}`;
}

/** AISDLC-1767 — the counter-argument of the recommendation the decision shows, if recorded. */
export function recordedCounterArgument(decision: Decision): string | undefined {
  return decision.status.counterArgument || decision.spec.counterArgument || undefined;
}
