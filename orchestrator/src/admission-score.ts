/**
 * Issue admission scoring — maps GitHub issue fields to PPA dimensions
 * and determines whether an issue should enter the pipeline.
 *
 * Extracted from dogfood/scripts/ppa-score.ts for reuse across CLI
 * scripts and workflows.
 */

import type { PriorityInput, PriorityScore, PriorityConfig } from './priority.js';
import { computeAdmissionComposite } from './admission-composite.js';
import { computePillarBreakdown, type PillarBreakdown } from './pillar-breakdown.js';

// ── Types ────────────────────────────────────────────────────────────

/**
 * GitHub author_association values indicating trust level.
 * OWNER/MEMBER/COLLABORATOR = trusted (project team)
 * CONTRIBUTOR = semi-trusted (has had PRs merged)
 * NONE = untrusted (external)
 */
export type AuthorAssociation =
  | 'OWNER'
  | 'MEMBER'
  | 'COLLABORATOR'
  | 'CONTRIBUTOR'
  | 'FIRST_TIMER'
  | 'FIRST_TIME_CONTRIBUTOR'
  | 'NONE';

export interface AdmissionInput {
  issueNumber: number;
  title: string;
  body: string;
  labels: string[];
  /** Total thumbsUp + heart reactions. */
  reactionCount: number;
  /** Number of human comments. */
  commentCount: number;
  /** ISO timestamp of issue creation. */
  createdAt: string;
  /**
   * Canonical work item ID for dep-graph lookups (RFC-0014 / RFC-0009 Phase 2.1).
   *
   * When present, used instead of `#${issueNumber}` to match the work item
   * against dep-graph snapshot entries (which use backlog task IDs like
   * `AISDLC-313`). Backlog adapters set this from the task's frontmatter `id`.
   *
   * Absent for GitHub-issue based inputs — the admission composite falls back
   * to `#${issueNumber}` which is consistent with `mapIssueToPriorityInput`'s
   * `itemId` field.
   */
  workItemId?: string;
  /** GitHub author_association — determines trust-based signal boosting. */
  authorAssociation?: AuthorAssociation;
  /**
   * Whether the item carries out a recorded decision. The Backlog adapter sets
   * it from the task references; when absent, the body is read instead.
   */
  linkedDecision?: boolean;
  /** GitHub login of the issue author (used by C5 principal match). */
  authorLogin?: string;
  /** GitHub logins of anyone who commented on the issue (C5 principal match). */
  commenterLogins?: string[];
  // ── RFC-0008 PPA Triad enrichment (all optional, backward compatible) ──
  /** C2 Eρ₄ inputs — populated by enrichAdmissionInput() (AISDLC-43). */
  designSystemContext?: DesignSystemContext;
  /** C4 inputs — current earned autonomy vs. required level (AISDLC-45). */
  autonomyContext?: AutonomyContext;
  /** C3 inputs — defect/churn/rejection signals per code area (AISDLC-44). */
  codeAreaQuality?: CodeAreaQuality;
  /** C5 inputs — HC_design signal from design-authority principals (AISDLC-46). */
  designAuthoritySignal?: DesignAuthoritySignal;
  /**
   * Backlog-task signals (RFC-0010 dual-workflow). Populated when the issue comes
   * from a Backlog.md task instead of GitHub. Used to discriminate between tasks
   * that share identical GitHub-style signals (no reactions / no comments / OWNER
   * author) — typical for the internal backlog workflow.
   */
  backlogContext?: BacklogContext;
}

export interface BacklogContext {
  /** Frontmatter `priority` field — operator's stated importance. */
  priority?: 'critical' | 'high' | 'medium' | 'low';
  /**
   * The priority field as written. `priority` above keeps only the four words,
   * while the HC priority rule also reads `p0` to `p3` spellings.
   */
  priorityField?: string;
  /** Number of tasks this one is blocked by (frontmatter `dependencies`). */
  dependencyCount?: number;
  /** Number of file/RFC/URL references in the task body. */
  referenceCount?: number;
  /** Number of acceptance criteria — proxy for scope. */
  acceptanceCriteriaCount?: number;
  /** Frontmatter `status` value (e.g. "To Do", "Draft", "In Progress", "Done"). */
  status?: string;
}

export interface DesignSystemContext {
  /** Catalog coverage percent (0–100) from DSB.status.catalogHealth. */
  catalogCoverage?: number;
  /** Token compliance percent (0–100) from DSB.status.tokenCompliance. */
  tokenCompliance?: number;
  /** True when DSB is young or catalog coverage is below the bootstrap floor. */
  inBootstrapPhase?: boolean;
  /** Baseline coverage from visual_regression_results before DSB adoption. */
  baselineCoverage?: number;
  /** Component/token gaps preventing the issue from being built catalog-first. */
  catalogGaps?: string[];
}

export interface AutonomyContext {
  /** The AutonomyPolicy-issued earned level for the current agent (0–3). */
  currentEarnedLevel: number;
  /** Level required by the issue's complexity band (≤3→1, ≤6→2, else→3). */
  requiredLevel: number;
}

export interface DesignQualityMetrics {
  /** Fraction of design CI checks passing in the window (0–1). */
  designCIPassRate?: number;
  /** Fraction of PRs in the area rejected on design grounds (0–1). */
  designReviewRejectionRate?: number;
  /** Fraction of usability-sim tasks completed successfully (0–1). */
  usabilitySimPassRate?: number;
}

export interface CodeAreaQuality {
  defectDensity?: number;
  churnRate?: number;
  prRejectionRate?: number;
  /** True when the code area produces frontend artifacts gated by the DSB. */
  hasFrontendComponents: boolean;
  /** Present only when `hasFrontendComponents === true`. */
  designQuality?: DesignQualityMetrics;
}

export type DesignAuthoritySignalType =
  | 'advances-design-coherence'
  | 'fills-catalog-gap'
  | 'fragments-component-catalog'
  | 'misaligned-with-brand'
  | 'unspecified';

export interface DesignAuthoritySignal {
  /** True when the issue author/commenter is a DSB designAuthority principal. */
  isDesignAuthority: boolean;
  /** The signal type parsed from labels or structured comments. */
  signalType?: DesignAuthoritySignalType;
  /** The issue's code area compliance score in [0, 1] (used to modulate weight). */
  areaComplianceScore?: number;
  /**
   * Diagnostic flag (AISDLC-171) — true when the resolved DSB declared
   * one or more `stewardship.designAuthority.principals` entries,
   * regardless of whether any of them participated in this issue.
   *
   * This is intentionally NOT consumed by `computeDesignAuthorityWeight`
   * — RFC-0008 §14.2 requires principal participation for HC_design to
   * fire at any weight. The flag exists so `pillarBreakdown.shared.
   * hcComposite.designAuthorityConfigured` can surface "design authority
   * is configured but absent from this issue" — distinct from "no
   * design authority structure exists at all" — without violating the
   * RFC's §14.2 weighting constraint.
   */
  principalsDeclared?: boolean;
  /**
   * RFC-0008 §C5 Source 3 — automated compliance-assessment signal in [-1, 1].
   *
   * Populated by `buildDesignAuthoritySignal` when the resolved DSB carries
   * `status.tokenCompliance.currentCoverage`:
   *   >= 0.8 (80 %) → small positive signal (+0.3): design system is healthy here
   *   < 0.4  (40 %) → small negative signal (-0.2): design system is fragile here
   *   otherwise     → 0 (neutral)
   *
   * This signal fires from the DSB health data alone — no principal participation
   * required. It is additive to the principal-participation weight in
   * `computeDesignAuthorityWeight`, so a fully-loaded DSB with high compliance
   * produces `hcDesign > 0` even when no design-authority principal commented.
   *
   * Absent (undefined) when no DSB is resolved or the DSB lacks token-compliance
   * status — callers treat absence the same as 0.
   */
  complianceSignal?: number;
}

export interface AdmissionThresholds {
  minimumScore: number;
  minimumConfidence: number;
}

export interface IssueAdmissionResult {
  admitted: boolean;
  score: PriorityScore;
  reason: string;
  suggestions?: string[];
  /**
   * RFC-0008 §A.6 — pillar attribution + tension flags. Required on
   * every admission result so reviewers can act on pillar mismatches.
   */
  pillarBreakdown: PillarBreakdown;
}

// ── Mapping ──────────────────────────────────────────────────────────

/**
 * Map GitHub issue fields to PPA PriorityInput dimensions.
 *
 * Heuristics (ported from dogfood/scripts/ppa-score.ts):
 * - Labels → bug severity, soul alignment hints, builder conviction
 * - Reactions → team consensus, customer request count
 * - Comments → demand signal
 * - Body complexity section → complexity score
 * - Issue age → competitive drift
 */
export function mapIssueToPriorityInput(input: AdmissionInput): PriorityInput {
  const labels = input.labels;
  const assoc = input.authorAssociation ?? 'NONE';
  const backlog = input.backlogContext;

  // ── Backlog status veto ─────────────────────────────────────
  // Drafts aren't ready to admit; orchestrator should ignore them.
  // RFC-0011 Phase 4 (AISDLC-115.5): the same veto applies to
  // `Needs Clarification` — running PPA on an unready issue burns
  // scoring effort that gets invalidated on clarification (RFC §2.3 +
  // §7.2). The PPA admission step short-circuits with soulAlignment=0
  // so the composite scorer treats the issue as not-admissible without
  // calling out to the design / autonomy / trust enrichment layers.
  if (backlog?.status === 'Draft' || backlog?.status === 'Needs Clarification') {
    return {
      itemId: `#${input.issueNumber}`,
      title: input.title,
      description: input.body ?? '',
      labels,
      soulAlignment: 0,
    };
  }

  // ── Trust-based signal boosting ────────────────────────────────
  // Trusted sources (project team) get baseline conviction and demand.
  // Untrusted sources need external validation (reactions, comments).
  const isTrusted = assoc === 'OWNER' || assoc === 'MEMBER' || assoc === 'COLLABORATOR';
  const isContributor = assoc === 'CONTRIBUTOR';

  // ── Complexity from issue body, AC count, or backlog context ─
  // Horizontal-whitespace classes ([ \t]) around \n+ so the sub-patterns can't
  // overlap (\s includes \n) — avoids polynomial backtracking on attacker-
  // controlled issue bodies (CodeQL js/polynomial-redos).
  const complexityMatch = input.body?.match(/###?[ \t]*Complexity[ \t]*\n+[ \t]*(\d+)/i);
  let complexity = complexityMatch ? Number(complexityMatch[1]) : undefined;
  // Backlog tasks rarely include a `### Complexity` header — fall back to AC count
  // (each AC is roughly one logical unit; clamp at 10).
  if (complexity === undefined && backlog?.acceptanceCriteriaCount !== undefined) {
    complexity = Math.min(10, Math.max(1, Math.ceil(backlog.acceptanceCriteriaCount * 1.2)));
  }

  // ── Bug severity from labels ─────────────────────────────────
  let bugSeverity: number | undefined;
  if (labels.includes('critical') || labels.includes('P0')) bugSeverity = 5;
  else if (labels.includes('bug')) bugSeverity = 3;

  // ── Soul alignment heuristic from labels ─────────────────────
  let soulAlignment = 0.5;
  if (labels.includes('security') || labels.includes('security-triage')) soulAlignment = 0.7;
  if (labels.includes('enhancement')) soulAlignment = 0.6;
  if (labels.includes('governance') || labels.includes('compliance')) soulAlignment = 0.85;
  if (labels.includes('spec') || labels.includes('rfc')) soulAlignment = 0.9;
  // Backlog-specific labels — RFC process work directly serves project mission;
  // tech-debt is operationally important but not mission-defining.
  if (labels.includes('rfc-process') || labels.includes('architecture')) soulAlignment = 0.85;
  if (labels.includes('tech-debt') && soulAlignment < 0.55) soulAlignment = 0.55;
  // Trusted authors get a soul alignment floor — they know the project mission
  if (isTrusted && soulAlignment < 0.6) soulAlignment = 0.6;

  // ── Reactions → demand / consensus ───────────────────────────
  const reactionConsensus = Math.min(1, input.reactionCount / 5);
  // Trusted sources carry implicit team consensus
  const teamConsensus = isTrusted ? Math.max(0.5, reactionConsensus) : reactionConsensus;

  // ── Comment count → demand signal ────────────────────────────
  const commentDemand = Math.min(1, input.commentCount / 5);
  // Trusted sources filing an issue IS demand — they wouldn't file it otherwise
  const demandSignal = isTrusted
    ? Math.max(0.4, commentDemand)
    : isContributor
      ? Math.max(0.2, commentDemand)
      : commentDemand;

  // ── Builder conviction ─────────────────────────────────────────
  // Trusted: high conviction (they're the builders)
  // Contributor: moderate (proven track record)
  // Default: low (needs validation)
  let builderConviction = isTrusted ? 0.8 : isContributor ? 0.6 : 0.4;
  // Backlog tasks blocked by other work get a conviction penalty — the team
  // can't confidently dispatch them until upstream lands.
  if (backlog?.dependencyCount && backlog.dependencyCount > 0) {
    builderConviction = Math.max(0.2, builderConviction - 0.3);
  }

  // ── Age → competitive drift ──────────────────────────────────
  const ageMs = Date.now() - new Date(input.createdAt).getTime();
  const ageDays = ageMs / (1000 * 60 * 60 * 24);
  const competitiveDrift = Math.min(1, Math.max(0, (ageDays - 30) / 180));

  // ── Security-rejected veto ───────────────────────────────────
  if (labels.includes('security-rejected')) {
    return {
      itemId: `#${input.issueNumber}`,
      title: input.title,
      description: input.body ?? '',
      labels,
      soulAlignment: 0, // veto
    };
  }

  // ── Explicit priority — labels first, then backlog frontmatter ──
  let explicitPriority: number | undefined;
  if (labels.includes('high')) explicitPriority = 0.8;
  else if (labels.includes('low')) explicitPriority = 0.2;
  else if (backlog?.priority) {
    explicitPriority = mapBacklogPriorityToScalar(backlog.priority);
  }

  return {
    itemId: `#${input.issueNumber}`,
    title: input.title,
    description: input.body ?? '',
    labels,
    soulAlignment,
    bugSeverity,
    customerRequestCount: input.reactionCount,
    demandSignal,
    builderConviction,
    complexity,
    competitiveDrift,
    teamConsensus,
    explicitPriority,
  };
}

/** Map backlog frontmatter priority string to a scalar in [0,1]. */
function mapBacklogPriorityToScalar(p: BacklogContext['priority']): number {
  switch (p) {
    case 'critical':
      return 1.0;
    case 'high':
      return 0.8;
    case 'medium':
      return 0.5;
    case 'low':
      return 0.2;
    default:
      return 0.5;
  }
}

// ── Suggestions ──────────────────────────────────────────────────────

function generateSuggestions(input: AdmissionInput, score: PriorityScore): string[] {
  const suggestions: string[] = [];
  const d = score.dimensions;

  if (score.confidence < 0.2) {
    suggestions.push(
      'Add more detail to improve scoring confidence (complexity, acceptance criteria, labels)',
    );
  }

  if (!input.body?.match(/###?\s*Complexity\s*\n/i)) {
    suggestions.push('Add a `### Complexity` section with a score from 1-10');
  }

  if (!input.body?.match(/###?\s*Acceptance Criteria/i)) {
    suggestions.push('Add an `### Acceptance Criteria` section with testable criteria');
  }

  if (input.body.length < 50) {
    suggestions.push('Provide a more detailed description of the problem or feature');
  }

  const assoc = input.authorAssociation ?? 'NONE';
  const isTrusted = assoc === 'OWNER' || assoc === 'MEMBER' || assoc === 'COLLABORATOR';
  if (d.demandPressure < 0.3 && !isTrusted) {
    suggestions.push('Low demand signal — add reactions or comments to show interest');
  }

  if (d.soulAlignment < 0.5) {
    suggestions.push(
      'Add labels that indicate alignment with the project mission (e.g., governance, spec, security)',
    );
  }

  return suggestions;
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Score a GitHub issue for pipeline admission using the RFC-0008 §A.6
 * admission-subset composite.
 *
 *   P_admission = SA × D-pi_adjusted × ER × (1 + HC)
 *
 * M-phi, E-tau, C-kappa are deferred to runtime scoring — they apply
 * when an admitted issue is picked up for execution, not at the gate.
 *
 * Returns whether the issue is admitted (score and confidence above
 * thresholds) along with the full score and, if rejected, suggestions
 * for improvement.
 */
export function scoreIssueForAdmission(
  input: AdmissionInput,
  thresholds: AdmissionThresholds,
  priorityConfig?: PriorityConfig,
  options?: import('./admission-composite.js').AdmissionCompositeOptions,
): IssueAdmissionResult {
  const composite = computeAdmissionComposite(input, priorityConfig, options);
  const { score } = composite;
  const pillarBreakdown = computePillarBreakdown(composite);

  const scorePasses = score.composite >= thresholds.minimumScore;
  const confidencePasses = score.confidence >= thresholds.minimumConfidence;
  const admitted = scorePasses && confidencePasses;

  if (admitted) {
    return {
      admitted: true,
      score,
      reason: `Score ${score.composite.toFixed(4)} meets threshold ${thresholds.minimumScore} with ${(score.confidence * 100).toFixed(0)}% confidence`,
      pillarBreakdown,
    };
  }

  const reasons: string[] = [];
  if (!scorePasses) {
    reasons.push(`score ${score.composite.toFixed(4)} below minimum ${thresholds.minimumScore}`);
  }
  if (!confidencePasses) {
    reasons.push(
      `confidence ${(score.confidence * 100).toFixed(0)}% below minimum ${(thresholds.minimumConfidence * 100).toFixed(0)}%`,
    );
  }

  return {
    admitted: false,
    score,
    reason: `Not admitted: ${reasons.join('; ')}`,
    suggestions: generateSuggestions(input, score),
    pillarBreakdown,
  };
}

/** Map backlog frontmatter priority string to the typed BacklogContext shape. */
export function normalizeBacklogPriority(p: string | null | undefined): BacklogContext['priority'] {
  if (!p) return undefined;
  const lower = p.toLowerCase().trim();
  if (lower === 'critical' || lower === 'high' || lower === 'medium' || lower === 'low') {
    return lower;
  }
  return undefined;
}
