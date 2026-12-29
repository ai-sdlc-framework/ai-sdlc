---
id: RFC-0033
title: Governance Reporting Layer (Periodic Synthesis of the Admission Chain)
status: Approved
lifecycle: Signed Off
author: Alexander Kline
created: 2026-05-04
updated: 2026-12-28
targetSpecVersion: v1alpha1
requires:
  - RFC-0005
  - RFC-0008
  - RFC-0011
  - RFC-0014
  - RFC-0015
  - RFC-0022
  - RFC-0029
  - RFC-0030
requiresDocs: []
---

# RFC-0033: Governance Reporting Layer

**Document type:** Normative (draft)
**Status:** Signed Off, Engineering + Operator, v2. All five Open Questions answered 2026-12-24 (DEC-0610 to DEC-0614), provisional until Product confirms (§9). Defines a `GovernanceReport` resource that aggregates telemetry from across the admission chain into periodic auditable summaries.
**Lifecycle:** Signed Off
**Authors:** Alexander Kline (Head of Product Strategy / Product Authority; PPA v1.0/v1.1 author)
**Requires:** RFC-0005 (PPA), RFC-0008 (PPA Triad Integration), RFC-0011 (DoR Gate), RFC-0014 (Dependency Graph Composition), RFC-0015 (Autonomous Pipeline Orchestrator), RFC-0022 (Compliance Posture + Audit Surface), RFC-0029 (Product Pillar Architectural Vision — Principle 5 governance by composition), RFC-0030 (Signal Ingestion Pipeline)

> The bold-style status block above is preserved for human readability. The YAML frontmatter at the top of the file is the source of truth for tooling.

---

## Sign-Off

| Person | Role | Status | Date |
|--------|------|--------|------|
| Alexander Kline | Head of Product Strategy / Product Authority | ✍️ Authored v1 | 2026-05-04 |
| Dominique Legault | CTO / Engineering Authority | ✅ Signed (on the operator's instruction of 2026-12-28; answers marked provisional stay provisional) | 2026-12-28 |
| Morgan Hirtle | Chief of Design / Design Authority | ⏸ Pending | — |

## Revision History

| Version | Date | Author | Notes |
|---------|------|--------|-------|
| v1 | 2026-05-04 | Alexander | Initial draft. Defines `GovernanceReport` resource with five sections (scoring / cost / quality / calibration / R&D synthesis). Read-only — never influences scoring decisions; reads governance chain output after the fact. Composes with RFC-0022 audit evidence packs via shared evidence format. R&D section synthesizes existing telemetry into narratives suitable for tax-credit / R&D documentation without a dedicated agent. |
| v2 | 2026-12-24 | Planner session (DEC-0468) | Five Open Questions answered: 9.1 DEC-0610, 9.2 DEC-0611, 9.3 DEC-0612, 9.4 DEC-0613, 9.5 DEC-0614. Manifest gains `project`, `formatVersion` and `status.sources`; §5.2, §6.5 and §8 aligned. The R&D section lists dated decision records and no longer writes a narrative. |

---

## 1. Summary

The admission chain (signal ingestion → DoR → PPA admission → execution → review → merge → calibration → DID revision proposals) emits structured telemetry at every stage. Today, this telemetry is consumed ad-hoc: operators query `events.jsonl` for orchestrator state, `_dor/calibration.jsonl` for DoR metrics, the PPA composite log for scoring decisions, and so on. Cross-stage synthesis (e.g., "what happened in the pipeline this week, and how did it score?") requires hand-assembly.

This RFC defines a **`GovernanceReport` resource type** that aggregates telemetry into periodic summaries (weekly, sprint, quarterly). The report is **read-only** — it never influences scoring decisions; it reads the governance chain's output after the fact.

The report has five sections: scoring (admission rates, drift events), cost (subscription utilization, burst requests), quality (DoR pass rate, review override rate, post-ship defects), calibration (flywheel signals, DID revision proposals, estimate variance), and R&D (a synthesis of uncertainties addressed + advances achieved + experiments conducted, suitable for R&D-tax-credit documentation).

## 2. Motivation

### 2.1 Cross-stage synthesis requires hand-assembly today

Every individual stage produces structured telemetry. Composing across stages requires the operator to:

- Pull events from `events.jsonl` for the period
- Filter to relevant types
- Cross-reference with `_dor/calibration.jsonl`, PPA composite log, dependency snapshots
- Compute aggregate metrics manually
- Assemble into a readable narrative

This is repetitive, error-prone, and discourages the very governance practice the framework is supposed to enable. Per RFC-0029 Principle 5 (governance by composition), the framework should produce auditable cross-stage output as a standard function, not as an afterthought.

### 2.2 Audit prep is recurring work

Most regulated adopters require periodic governance summaries: SOC2 audits cover quarterly periods; SR&ED tax-credit filings cover annual periods; ISO27001 audits cover continuous evidence. Each requires synthesis of the same underlying telemetry into a different format.

A standard `GovernanceReport` that auditors and accountants can consume directly (or via lightweight format-conversion) saves hand-assembly per audit cycle. Where adoptable, the report's evidence format aligns with RFC-0022's audit evidence packs (shared schema where overlapping).

### 2.3 R&D-credit documentation has a specific shape

R&D tax credits (SR&ED in Canada, equivalents elsewhere) require evidence of:

- **Scientific or technological uncertainty addressed** — what did we not know that we needed to figure out?
- **Advances achieved** — what new capability emerged?
- **Experiments conducted** — what hypotheses did we test?
- **Hypotheses tested with outcomes** — what did we learn?

The framework's existing telemetry contains exactly this signal — demand-cluster SA-resonance gaps surface uncertainties; calibration deltas surface advances; explorations (per RFC-0026, retired by DEC-0642) surface hypotheses tested. RFC-0026 was never built, so the dated decision records are the source instead (§9.1, DEC-0610). A standard R&D section supplies the dated evidence; a person writes the claim.

This is **not** a dedicated R&D agent. It is a standard report section that happens to produce R&D-compatible output.

### 2.4 Read-only is structurally important

The report MUST NOT influence scoring decisions. The temptation to "let the governance report's findings adjust priorities" is the same temptation the framework's deterministic-first principle (RFC-0029 Principle 2) exists to resist. Reports synthesize what happened; they do not change what happens next.

## 3. Goals

1. **First-class `GovernanceReport` resource type** — declarative manifest with period + sections + format
2. **Read-only generator** — agent or library that reads `$ARTIFACTS_DIR/` telemetry, never mutates state
3. **Five canonical sections** — scoring / cost / quality / calibration / R&D synthesis
4. **Period flexibility** — weekly, sprint, quarterly, annual via ISO-8601 period spec
5. **Format alignment with RFC-0022** — overlapping evidence shares schema with compliance audit packs
6. **R&D synthesis without dedicated agent** — synthesize existing telemetry, do not introduce a new evidence-generation path
7. **Deterministic generation** — same inputs → same output (cache-friendly, audit-deterministic)

## 4. Non-Goals

1. **Not a dashboard** — RFC-0023 (Operator TUI) is the live observability surface; this RFC is periodic synthesis
2. **Not a real-time alert system** — alerts on threshold breaches live elsewhere (e.g., RFC-0025 framework-quality monitoring)
3. **Not a proprietary report format** — standard JSON + markdown rendering; adopters can transform to vendor-specific formats
4. **Not a writeback target** — reports are output-only; nothing in the report flows back into scoring
5. **Not a compliance-only tool** — R&D synthesis serves operators without external audit requirements
6. **Not multi-tenant** — single project per report; cross-project rollups are operator-side work

## 5. The GovernanceReport Resource

### 5.1 Manifest schema

```yaml
apiVersion: ai-sdlc.io/v1alpha1
kind: GovernanceReport
metadata:
  name: weekly-governance-2026-W18
spec:
  project: my-project                  # one project per report (§9.2, DEC-0611)
  formatVersion: v1                    # lets reports be combined later (§9.2)
  period: P1W                          # ISO-8601 duration
  startedAt: 2026-05-01T00:00:00Z
  endedAt: 2026-05-08T00:00:00Z
  format: structured-json+markdown     # default; alternatives possible
  sections:
    - scoring
    - cost
    - quality
    - calibration
    - rd
  shardScope: all-shards               # or specific shardIds[]
status:
  generatedAt: 2026-05-08T01:00:00Z
  contentHash: sha256:abc123...        # deterministic over inputs; on every report (§9.5, DEC-0614)
  sources:                             # one row per source (§9.3, DEC-0612)
    - name: dor-calibration
      newestRecordAt: 2026-05-07T22:10:00Z
      recordCount: 412
      state: present                   # present | empty | missing; a section with a missing source says "no data", never 0
  outputPath: $ARTIFACTS_DIR/_governance/weekly-2026-W18.json
```

### 5.2 Generation

A read-only library function `generateGovernanceReport(spec)` reads from:

- `events.jsonl` (RFC-0015 pipeline events)
- `_dor/calibration.jsonl` (RFC-0011 DoR verdicts)
- `_deps/snapshot.<iso>.jsonl` (RFC-0014 dependency snapshots)
- PPA composite log (per shard)
- Burst-spend request log (RFC-0032)
- Signal ingestion logs (RFC-0030)
- Post-ship defect log (where available)
- Decision catalog event log (dated decision records, for the R&D section)

No LLM calls in the read path; the synthesis is structural aggregation, plus quoted decision records in the R&D section (§9.1).

## 6. Section Schemas

### 6.1 Scoring section

```yaml
scoring:
  issuesScored: integer                # admitted to PPA in period
  admissionRate: float                 # passed both DoR + PPA / submitted
  meanComposite: float                 # mean P_adjusted of admitted issues
  topClusters:                         # signal-pipeline derived
    - clusterId: string
      saResonance: float
      signalCount: integer
      didScore: float                  # cluster-level D1 contribution
  driftEvents:
    - type: SoulDriftDetected | DIDRevisionProposal | ProposalExpired
      classification: healthy | unhealthy | ambiguous
      shardId: string
      field: string
      resolved: boolean
```

### 6.2 Cost section

```yaml
cost:
  subscriptionUtilization: float       # 0-1; mean over period
  spilloverSpend: float                # tokens beyond projected window
  burstRequests:
    - requestId: string
      workItemId: string
      compositeScore: float
      cost: float
      status: approved | denied | expired | escalated
  meanERCostEffortAtAdmission: float   # how much cost-pressure was active
  tierRecommendation: string           # operator hint: upgrade / current / downgrade
```

### 6.3 Quality section

```yaml
quality:
  dorPassRate: float                   # first-attempt
  dorRoundsToReady: distribution
  dorCommonFailures:
    - gate: integer (1-7)
      count: integer
      pattern: string
  reviewerOverrideRate: float          # operator overruled review verdict
  postShipDefectsAttributed: integer   # defects attributable to in-period issues
```

### 6.4 Calibration section

```yaml
calibration:
  flywheelSignals:
    accept: integer
    dismiss: integer
    escalate: integer
    override: integer
  didRevisionProposals:
    - proposalId: string
      field: string
      classification: healthy | unhealthy | ambiguous
      status: pending | approved | denied | expired
      confidence: high | medium | low
  estimateVariance:
    - stage: plan | implement | review
      meanBucketMiss: float            # signed; positive = overestimate
      n: integer
```

### 6.5 R&D synthesis section

```yaml
rd:
  decisionRecords:                     # dated records of research-type decisions, quoted
    - id: string                       # e.g. DEC-0123
      openedAt: string
      answeredAt: string
      quote: string                    # verbatim from the record
  signalClusters:                      # counts and ids only (§9.4, DEC-0613)
    - clusterId: string
      signalCount: integer
```

No model and no template writes this section. It lists and quotes dated decision records with their ids, and a person writes any claim from them (§9.1, DEC-0610). Filing a tax claim is the operator's act. Customer signals appear only through a fixed list of allowed fields, with no override.

## 7. Composition with RFC-0022 Audit Evidence Packs

Where this RFC's evidence overlaps with RFC-0022's audit evidence packs, both consume a shared schema. Specifically:

- `cost` section overlaps with RFC-0022 cost-control evidence
- `quality.dorCommonFailures` overlaps with RFC-0022 change-management evidence
- `calibration.didRevisionProposals` overlaps with RFC-0022 governance-decision evidence

Operators running both reports do not maintain two parallel evidence formats; the underlying schema is the same, the rendering differs.

## 8. Cadence and Triggering

Reports generate on a schedule (cron-like) or on-demand. Default cadences:

- **Weekly** — operator-throughput / drift / burst-request signals
- **Sprint** (P2W default) — calibration / quality / DoR pattern signals
- **Quarterly** (P3M) — R&D synthesis, audit-prep snapshot; also committed through a pull request (§9.5)
- **Annual** (P1Y) — full-year R&D evidence list; also committed through a pull request (§9.5)

Reports are deterministic over their inputs; same period + same data → same content hash. Operators can re-generate without re-running expensive synthesis.

## 9. Open Questions

### 9.1 LLM-augmented narrative generation

Should the R&D synthesis include LLM-generated narratives (with operator-edit) for non-quantitative description? **Position**: NO for v1; templates only. LLM-augmented narratives can land in v2 if the v1 templates prove too rigid. Deterministic-first per RFC-0029 Principle 2.

**Resolution (2026-12-24, full rubric): no model writes the research section. The report lists and quotes dated decision records with their ids, and a person writes the claim.** (DEC-0610)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0610.json`.
Requirement: a tax or audit reader needs dated evidence of what was uncertain. RFC-0026, the planned source of experiments, was retired by DEC-0642.
**Counter-argument:** quoted records read badly, and a cited model draft would save hours. The evidence is the dated record; anyone can draft from the list later.
**Depends on:** the decision event log (exists, `.ai-sdlc/_decisions/events/`); the report generator and a filter for research-type decisions (undefined).
**Check:** decision records capture real technical uncertainty. Falsified if a tax adviser finds few usable entries in one quarter.
**Provisional:** until Alexander Kline (Product Authority) confirms.

### 9.2 Cross-project rollups

Operators running multiple projects may want consolidated reports. **Position**: defer to v2; v1 is single-project. Cross-project rollup is a downstream consumer of single-project reports.

**Resolution (2026-12-24, full rubric): one project per report, stamped with its project name and a format version.** (DEC-0611)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0611.json`.
Requirement: single-project scope is already Non-Goal 6; the stamp keeps later combination possible.
**Counter-argument:** the project list exists, so looping over it is cheap. An average across projects hides the bad one.
**Depends on:** the usage ledger and project registry (exist); the report, `project` and `formatVersion` (undefined, §5.1).
**Check:** operators rarely need one combined document. Falsified when an operator or auditor asks for one.
**Provisional:** until Alexander Kline (Product Authority) confirms.

### 9.3 Evidence freshness

How fresh does telemetry need to be for a report? **Position**: report MUST declare its `dataFreshness` (oldest reading included); operators decide if it's fresh enough. No automatic re-fetch; reports are snapshots.

**Resolution (2026-12-24, full rubric): one row per source with its newest record, record count, and present, empty or missing. The report is still produced, and a missing source reads "no data", never zero.** (DEC-0612)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0612.json`.
Requirement: a single oldest-reading date, the position above, does not show which source stopped.
**Counter-argument:** a warning nobody reads is no protection, so refusing the report is safer. Refusal would also hide the healthy sections, and any age limit today is a guess.
**Depends on:** the DoR calibration log and the usage ledger (exist); the generator and `status.sources` (undefined, §5.1).
**Check:** a zero or missing row makes a reader act. Falsified if a report with a missing source is accepted without comment.
**Provisional:** until Alexander Kline (Product Authority) confirms.

### 9.4 PII / sensitive content in narratives

R&D synthesis may surface customer signals (from RFC-0030 clusters). **Position**: by default, signals are anonymized in the report (cluster summary only, no individual customer attribution). RFC-0022 compliance posture may override (regulated industries with auditor data access requirements).

**Resolution (2026-12-24, full rubric): counts and cluster ids only, from a fixed list of allowed fields, with no override and a test that fails on any other field.** (DEC-0613)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0613.json`.
Requirement: a report travels to outside parties. The override in the position above is dropped; an auditor who needs originals gets them from the source system under its own access rules.
**Counter-argument:** the section loses most of its meaning. A leaked report cannot be recalled, and a person can add a theme by hand.
**Depends on:** cluster ids and counts (exist, `clustering.ts`); the allowed-field list and its test (undefined). Allowing customer-level data later is a class (c) question for the operator.
**Check:** counts and ids identify nobody. Falsified by a cluster so small that a reader can tell who it is.
**Provisional:** until Alexander Kline (Product Authority) confirms.

### 9.5 Tamper-evidence

Should reports be content-addressed and integrity-attested (e.g., DSSE-signed)? **Position**: yes for `quarterly` and `annual` cadences; optional for shorter periods. Mirrors RFC-0022 audit evidence pack integrity requirements.

**Resolution (2026-12-24, full rubric): every report carries a fingerprint, and quarterly and annual reports are also committed through a pull request. No signing key is used.** (DEC-0614)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0614.json`.
Requirement: a reader must be able to tell that a report was not edited. Local-key signing, the position above, is not adopted.
**Counter-argument:** whoever edits a file can recompute a fingerprint inside it. The copy on the protected `main` branch is the reference.
**Depends on:** hashing code (exists, `compliance-audit.ts`); the generator, a committed folder and a compare command (undefined).
**Check:** auditors accept git history. If one rejects it, use the GitHub Actions identity, which needs the operator.
**Provisional:** until Alexander Kline (Product Authority) confirms.

## 10. Non-goals (re-stated)

- Not a dashboard. Not real-time. Not proprietary format. Not a writeback target. Not compliance-only. Not multi-tenant.

## 11. References

- **RFC-0005**: PPA framework spec
- **RFC-0008**: PPA Triad Integration (composite log inputs)
- **RFC-0011**: Definition-of-Ready Gate (calibration log inputs)
- **RFC-0014**: Dependency Graph Composition (snapshot inputs)
- **RFC-0015**: Autonomous Pipeline Orchestrator (events.jsonl input)
- **RFC-0022**: Compliance Posture + Audit Surface (shared evidence schema)
- **RFC-0024**: Emergent Issue Capture + Triage (capture log inputs)
- **RFC-0026**: Exploration Workstream Pattern (R&D experiment inputs; retired by DEC-0642, so this input needs a new source)
- **RFC-0029**: Product Pillar Architectural Vision (Principle 5 governance by composition)
- **RFC-0030**: Signal Ingestion Pipeline (cluster log inputs)
- **RFC-0031**: Calibration-Driven DID Revision Proposal (proposal log inputs)
- **RFC-0032**: Cost-Governance Seam (burst-request log inputs)

---

**End of RFC-0033.**
