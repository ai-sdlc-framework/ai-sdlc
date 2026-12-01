/**
 * Definition-of-Ready (DoR) Stage A types.
 *
 * RFC-0011 Phase 2a — deterministic Stage A only. Stage B (LLM) lands
 * in Phase 2b (AISDLC-115.3); for now an issue that passes Stage A is
 * admitted as `ready` (RFC §12 Phase 2a acceptance: "ships standalone").
 *
 * The shapes here mirror the published `refinement-verdict.v1.schema.json`
 * (RFC §9.2) — additive fields only, so the same verdict object can be
 * round-tripped through the schema validator without modification once
 * Stage B starts contributing per-gate verdicts too.
 */

export type GateId = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type GateVerdict = 'pass' | 'fail' | 'skip';

export type GateConfidence = 'high' | 'medium' | 'low';

export type GateSeverity = 'block' | 'warn';

export type GateStage = 'A' | 'B';

export type OverallVerdict = 'admit' | 'needs-clarification';

/**
 * Input to `evaluateIssue()`. Mirrors RFC §5.1 — the rubric is
 * harness-agnostic; callers normalise from their source format
 * (GitHub issue, backlog task, Forge ticket, Slack thread, ...) into
 * this shared shape before invoking the evaluator.
 */
/** Provenance of a task file; see {@link IssueInput.taskOrigin}. */
export type TaskOrigin = 'base-ref' | 'pr-tree' | 'import';

export interface IssueInput {
  /** Source of the issue (used by ingress shims for fan-out, NOT a rubric input). */
  source: 'github' | 'backlog' | 'forge' | 'slack';
  /** Stable issue identifier (e.g. 'AISDLC-92', 'gh#42', 'forge-1234'). */
  id: string;
  /** Issue title. */
  title: string;
  /** Issue body (markdown). */
  body: string;
  /** Author identity — metric attribution only, NOT a rubric input. */
  authorIdentity?: string;
  /**
   * Optional explicit list of references the caller wants resolved on top
   * of any references the rubric extracts from the body. Useful when the
   * caller has source-specific link metadata (e.g. GitHub `closes #N`
   * cross-link relations) that aren't in the markdown body.
   */
  references?: string[];
  /**
   * Tracked-work ids (AISDLC-N, RFC-NNNN, #N, org/repo#N, or repo-relative
   * paths) declared in the task's `dependencies:` and `references:`
   * frontmatter lists (AISDLC-563). Consumed EXCLUSIVELY by Gate 7's
   * invisible-dependency check — deliberately kept separate from
   * `references` above, which Gate 3 treats as file-existence resolution
   * targets. Populating this field can never perturb Gate 3's resolution
   * of `references`.
   */
  declaredDependencyRefs?: string[];
  /**
   * Paths the task will create (frontmatter `creates:`, AISDLC-1148). Gate 3
   * does not require these to exist.
   */
  creates?: string[];
  /**
   * Where the task file came from (AISDLC-636.1). Only `'base-ref'` (present, byte-identical,
   * on the trusted base ref) lets a permissive `dor.stage-b-pass` outcome act. `'pr-tree'` and
   * `'import'` never do. Absent means a trusted in-repo fixture (corpus runners, unit tests).
   */
  taskOrigin?: TaskOrigin;
  /** Backlog frontmatter labels. */
  labels?: string[];
  /** Frontmatter `blocked.reason` override. */
  blockedReason?: string;
  /** Defaults to the current rubric version ('v1'). */
  rubricVersion?: string;
  /**
   * Project root. Used by file-existence resolver to validate
   * `RFC-NNNN` / `AISDLC-NN` style references against the on-disk repo.
   * Defaults to `process.cwd()`.
   */
  workDir?: string;
  /**
   * Optional project-scoped shard manifest (RFC-0011 Phase 7 / Alex's
   * Addition 2 — AISDLC-115.8). When the project's Design Intent Document
   * ("DID", per RFC-0008 §4.2) describes a *tessellated* platform —
   * multiple independently-deliverable shards under one product umbrella
   * (e.g. customer-app | admin-app | public-api) — Gate 5 ALSO requires
   * the issue to name which shard it targets. Single-shard or absent
   * manifests behave exactly as before (no additional check).
   *
   * Plumbed through {@link IssueInput} as the per-evaluation carrier so
   * tests + ingress shims can pass it explicitly without depending on a
   * full DID loader (which doesn't exist in-tree yet — see RFC-0008
   * Addendum B for the upstream DID shape this scaffold anticipates).
   */
  shardManifest?: ProjectShardManifest;
}

/**
 * Minimal project-shard descriptor (RFC-0011 Phase 7 scaffold for Alex's
 * Addition 2). Names the shards of a tessellated platform so Gate 5 can
 * ask "which shard?" when the issue fails to identify one.
 *
 * **Scope intentionally narrow.** The upstream Design Intent Document
 * (RFC-0008 §4.2 + Addendum B) is a richer object — `soulPurpose`,
 * `experientialTargets`, `brandIdentity`, etc. — but Gate 5 only needs
 * the shard list. Keeping the interface tiny lets a future DID loader
 * project into this shape without a breaking API change. When the DID
 * abstraction lands (tracked separately), `shardManifest` becomes a
 * derived view of `did.platform.shards[]` and this interface stays the
 * same.
 */
export interface ProjectShardManifest {
  /**
   * Ordered list of shard identifiers (lowercase, kebab-case
   * recommended). Examples: `['customer-app', 'admin-app', 'public-api']`.
   * A list of length 0 or 1 makes the manifest a no-op for Gate 5 — the
   * "tessellated" check is gated on `shards.length > 1`.
   */
  shards: string[];
  /**
   * Optional reference to where the manifest was loaded from (a DID file
   * path, a `dor-config.yaml` slice, etc.). Surfaced in clarification
   * findings so operators can audit how Gate 5 reached its conclusion.
   */
  manifestRef?: string;
}

/**
 * Result of evaluating a single gate. The Stage A check returns a
 * partial verdict that the orchestrator combines with Stage B (when
 * Phase 2b lands) to produce the final `RefinementVerdict.gates[]`
 * element.
 */
export interface GateEvaluation {
  gateId: GateId;
  /**
   * Per-gate outcome. 'skip' is currently only used by Stage A for
   * fully-semantic gates (4, 6) where Stage A has nothing to assert
   * — the orchestrator records the skip so Stage B knows it owns the
   * verdict.
   */
  verdict: GateVerdict;
  confidence: GateConfidence;
  severity: GateSeverity;
  /** Which evaluation stage produced this verdict. Always 'A' for Stage A. */
  stage: GateStage;
  /** Human-readable description of why the gate failed. */
  finding?: string;
  /** Single clarifying question for the comment-loop ingress. */
  clarificationQuestion?: string;
  /**
   * AISDLC-879: references that did not resolve on disk but exist in another
   * open filing PR (or on main since the run started). The gate passes; the
   * PR comment names each one so the dependency is visible.
   */
  pending?: Array<{ ref: string; where: string }>;
  /**
   * AISDLC-1390: URL references the checker could not verify because the
   * host refused a non-browser client (401, 403, 429). The gate passes and
   * reports each one with its status.
   */
  unverified?: Array<{ ref: string; status: string }>;
}

/**
 * Composite Stage A verdict. Maps onto the
 * `refinement-verdict.v1.schema.json` shape so it can be persisted
 * to the calibration log without further transformation.
 */
export interface StageAVerdict {
  issueId: string;
  rubricVersion: string;
  overallVerdict: OverallVerdict;
  gates: GateEvaluation[];
  signedAt: string;
  evaluatorVersion: string;
  /** Optional aggregate summary line. */
  summary?: string;
  /** Aggregated clarifying questions (deduped, ordered). */
  questions?: string[];
  /** Aggregate confidence. */
  overallConfidence?: GateConfidence;
  /**
   * Wall-clock evaluation latency in ms. Stage A perf budget is <100ms
   * per RFC §12 Phase 2a.
   */
  durationMs: number;
}

/**
 * End-to-end (Stage A + Stage B) refinement verdict. Maps 1:1 onto
 * `spec/schemas/refinement-verdict.v1.schema.json` — every field listed
 * here is in the schema, and `additionalProperties: false` in the schema
 * means we strip any internal fields (notably the Stage A `durationMs`)
 * before persisting or transmitting.
 *
 * Phase 2b composite shape (RFC §5, §9.2). The orchestrator builds this
 * by running Stage A, asking Stage B for verdicts on the gates Stage A
 * couldn't decide (gates 4 + 6 always; any pass-with-low/medium-confidence
 * optionally), and merging per-gate verdicts.
 */
export interface RefinementVerdict {
  issueId: string;
  rubricVersion: 'v1';
  overallVerdict: OverallVerdict;
  gates: GateEvaluation[];
  signedAt: string;
  evaluatorVersion: string;
  /** Optional aggregate summary line. */
  summary?: string;
  /** Aggregated clarifying questions (deduped, ordered). */
  questions?: string[];
  /** Aggregate confidence — floor across contributing gates per RFC §5.5 / Q4. */
  overallConfidence?: GateConfidence;
}

/**
 * Resolver registry — RFC §13 Q2 resolution.
 *
 * Each resolver knows ONE reference shape (GitHub issue link, repo file,
 * arbitrary URL) and returns whether the reference resolves to something
 * real. Adding a new ingress (Linear, Forge, ...) is one new resolver —
 * the rubric stays untouched.
 */
export interface Reference {
  /**
   * Raw reference text (e.g. '#42', 'RFC-0011', 'https://example.com',
   * 'orchestrator/src/admission.ts'). Resolvers receive the matched
   * substring; how it was extracted is not their concern.
   */
  raw: string;
  /** Tag indicating which resolver should handle this reference. */
  kind: 'github-issue' | 'file-existence' | 'url' | 'unknown';
}

export interface ResolveResult {
  ref: Reference;
  resolved: boolean;
  /** Optional reason on failure (e.g. 'HTTP 404', 'file not found'). */
  reason?: string;
  /**
   * AISDLC-1390: the target exists but refused to let the checker confirm it
   * (HTTP 401, 403 or 429, typically bot protection). Set alongside
   * `resolved: true` so the reference does not fail the gate; `reason` names
   * the status so the verdict can report it as unverified.
   */
  unverified?: boolean;
}

export interface Resolver {
  /** Stable name used in registry lookups + log lines. */
  name: 'github-issue' | 'file-existence' | 'url';
  /** Returns true when this resolver handles the reference shape. */
  supports(ref: Reference, opts?: Pick<ResolverOpts, 'workDir'>): boolean;
  resolve(ref: Reference, opts: ResolverOpts): Promise<ResolveResult>;
}

export interface ResolverOpts {
  /** Project root — file-existence resolver root. */
  workDir: string;
  /**
   * Optional shell runner override — same shape as the pipeline's main
   * `Runner`. Tests inject a fake; production resolvers default to the
   * shared `defaultRunner`.
   */
  runner?: import('../runtime/exec.js').Runner;
  /**
   * Optional fetch override for the URL HEAD resolver. Tests inject a
   * fake; production defaults to the global `fetch`.
   */
  fetchImpl?: typeof fetch;
  /**
   * Per-resolve timeout in ms. Defaults to 5 seconds — the rubric needs
   * to stay under the Stage A 100ms-per-issue budget when local, but
   * remote calls (gh issue view, URL HEAD) get more headroom.
   */
  timeoutMs?: number;
}
