---
id: RFC-0045
title: Adopter Health Reporting — Upstream Feedback Loop for Config-Audit Findings
status: Approved
lifecycle: Signed Off
author: Dominique Legault
created: 2026-09-05
updated: 2026-12-28
specVersion: v1alpha1
# Design-contract dependencies (assumes: reads as contract, does NOT code-import):
#   RFC-0025 — establishes the anonymized, opt-in, operator-submitted pre-filled
#              GitHub issue pattern this RFC extends for a new payload kind.
#   RFC-0022 — compliance-evidence anonymization + export conventions to mirror.
assumes: [RFC-0025, RFC-0022]
requiresDocs: []
---

# RFC-0045: Adopter Health Reporting — Upstream Feedback Loop for Config-Audit Findings

**Status:** Signed Off, Engineering + Operator — problem framing + design sketch + Open Questions for operator walkthrough. **OQ-3 (transport) + OQ-4 (anti-DoS/dedup) resolved 2026-09-05 via full decision-rubric** (dedup'd, label-quarantined, opt-in issue-per-repo, tokenless-URL default; endpoint deferred behind a ≥N-adopter escalation trigger). **OQ-2, OQ-5 and OQ-6 answered 2026-12-24** (DEC-0620 to DEC-0622, provisional). **OQ-1 (consent) answered 2026-12-24 by the operator** (DEC-0619, provisional): the adopter approves every report. This RFC defines the OPTIONAL upstream-reporting layer on top of the local `ai-sdlc doctor` command (AISDLC-578). Per the 2026-09-05 operator decision, the doctor command ships FIRST as a purely local audit; this RFC governs the separate, consent-gated channel that carries doctor findings back to the ai-sdlc project so maintainers gain visibility into how the framework is configured and used across adopters. Nothing here authorizes automatic phone-home — the shipped baseline (RFC-0025) is manual, anonymized, and opt-in, and this RFC's default MUST NOT be more aggressive than that without an explicit resolved Open Question.

## Summary

`ai-sdlc doctor` (AISDLC-578) audits an installed adopter project's `.ai-sdlc/` config, runtime/plugin versions, and workflow wiring, and reports misconfigurations locally. This RFC adds an OPTIONAL, consent-gated path for those findings (and anonymized usage signal) to flow **upstream** to the ai-sdlc project, so maintainers can answer the question we currently cannot: *of the people running ai-sdlc daily, how many are misconfigured, and which misconfigurations are most common?* Today there is **zero** downstream→upstream channel — GitHub stars/forks/watchers are the only signal, and they measure nothing about install health. The design extends RFC-0025's already-shipped, deliberately-manual "anonymized pre-filled GitHub issue" pattern rather than introducing a telemetry beacon.

## Motivation

- **Silent misconfiguration is the dominant adopter failure mode.** In a single 2026-09-05 session the framework itself hit three config-drift classes (runtime-dependency pins, plugin-version lag, release-pin `^0.x` caret drift). For an adopter these fail *silently* — a false-rejected attestation, a frozen runtime — with no signal to the user or to us.
- **We have no visibility.** 103 stars / 28 forks / 7 watchers tell us nothing about install count, version distribution, or config health. We cannot prioritize adopter-facing fixes because we cannot see which misconfigurations are actually biting real users.
- **The project has a principled anti-telemetry stance we must honor.** RFC-0025 (Implemented) explicitly *rejected* a telemetry pipeline in favor of an operator-initiated, path/token/email-anonymized, pre-filled GitHub issue the human reviews and submits (`cli-quality report-upstream`, `repoUrl` empty by default). Any upstream reporting for doctor findings MUST be at least as conservative.
- **The feedback loop is the point.** Correct, timely feedback from downstream users on how the system performs for them is what lets the framework improve for adopters — the strategic priority (project positioning shift toward adoption).

## Goals

1. Give maintainers aggregate visibility into adopter config-health and common misconfigurations, sourced from `ai-sdlc doctor` findings.
2. Make reporting **opt-in and consent-gated** at every send, with the user able to see exactly what would be transmitted before it leaves their machine.
3. **Anonymize by construction** — no repo paths, home paths, tokens, emails, branch names, or proprietary content ever leave the machine.
4. Reuse RFC-0025's shipped anonymize→render→operator-submits flow rather than building a new transport.
5. Prevent tracker self-DoS — N adopters must not each auto-file the same finding.
6. Let an adopter who runs `doctor` learn that a report can be sent: one hint line, no reminder and no schedule (narrowed by OQ-2, DEC-0620).

## Non-Goals

- **No automatic/background phone-home.** This RFC does not authorize any unattended network send. (An OQ may propose a stricter-reviewed aggregated-endpoint option, but the default stays manual.)
- **No collection of code, diffs, PR content, or identifying metadata.** Only anonymized config-shape + finding identifiers.
- **Not a replacement for `ai-sdlc doctor`.** Doctor is local and ships independently (AISDLC-578). This RFC is purely the optional reporting layer on top.
- **No new required config.** Reporting stays off until an adopter explicitly enables it.

## Proposal

Extend the `ai-sdlc doctor` typed result set with a reporting layer that reuses RFC-0025's pipeline:

1. **`ai-sdlc doctor --report-upstream`** — takes the local finding set, builds the payload from the fixed field list (OQ-5, DEC-0621), renders a **pre-filled GitHub issue** (finding ids + severities + framework version + anonymized config shape; NO paths/tokens/emails/branch names), shows the operator the exact body, and opens the browser to `<repoUrl>/issues/new?...`. The human submits. `repoUrl` is blank by default, and the message for a blank setting shows the exact line to add for the ai-sdlc project (OQ-6, DEC-0622); reporting is OFF unless the operator runs the flag or opts in.
2. **Anonymized finding schema** — a stable `{ checkId, severity, frameworkVersion, pluginVersion, configShape }` record where `configShape` is a booleans/enums-only fingerprint (e.g. `attestationEnabled: true`, `dorMode: enforce`) with zero free-text.
3. **Dedup / anti-DoS** — a per-finding fingerprint + local "already reported this fingerprint at this version" ledger so re-runs don't re-file; and (design decision, see OQ) a strategy that prevents N adopters filing N identical issues (e.g. search-existing-and-comment, or aggregate).
4. **Hint line** — `doctor` ends with one line saying a report can be sent, only when reporting is set up and there are findings (OQ-2, DEC-0620). There is no session-start reminder and no schedule.

## Design Details

### Schema Changes

- New anonymized `HealthReport` payload kind (booleans/enums + finding ids only), defined alongside the doctor typed result set (AISDLC-578) and validated so no free-text field can carry identifying data.
- Optional `.ai-sdlc/` config block (extends the RFC-0025 `quality-monitoring.yaml` precedent or a sibling): `reporting.enabled` (default false), `reporting.repoUrl` (default blank).

### Behavioral Changes

- `ai-sdlc doctor` gains `--report-upstream` and the hint line (OQ-2). No behavior change when reporting is disabled (the default).

### Migration Path

- Purely additive and opt-in. Existing adopters see no change until they enable reporting. No migration required.

## Backward Compatibility

Fully backward compatible — the reporting layer is off by default and additive to AISDLC-578's local doctor. Projects that never enable it behave exactly as before.

## Alternatives Considered

### Alternative 1: Automatic telemetry beacon
An unattended background send of anonymized health pings to an ai-sdlc-owned endpoint. Rejected as the DEFAULT: contradicts RFC-0025's shipped, deliberate anti-telemetry decision and the project's adopter-trust posture. May be revisited only as an explicitly-resolved, separately-consented Open Question (OQ-1/OQ-3), never as the baseline.

### Alternative 2: Do nothing (status quo)
Rely on adopters manually opening issues when something breaks. Rejected: this is exactly today's state — it gives no proactive visibility and biases the signal toward loud failures, missing silent misconfiguration entirely.

## Implementation Plan

Gated on AISDLC-578 (local doctor) landing first, and on operator resolution of the Open Questions below (consent/cadence/transport/dedup). Phases to be generated as backlog tasks after the OQ walkthrough per project convention.

1. Anonymized `HealthReport` schema + anonymizer reuse from RFC-0025.
2. `--report-upstream` render+submit flow (pre-filled issue).
3. Dedup ledger + anti-DoS strategy (per resolved OQ).
4. The `doctor` hint line (OQ-2).
5. Docs: adopter runbook + explicit privacy statement of exactly what is/ isn't sent, and that no reports does not mean no problems.

## Open Questions

> These are the genuinely-forked, regret-prone decisions. They MUST be resolved by
> the operator via the decision-rubric walkthrough before implementation tasks are
> generated (per AISDLC-298 — no inline OQ resolution by developers).

- **OQ-1 — Consent model.** Per-send confirmation every time (strongest, RFC-0025 baseline) vs a one-time "enable reporting" opt-in that then reports without re-confirming each run (lower friction, higher trust cost)? Default MUST NOT exceed RFC-0025's manual baseline absent a resolution here.

  **Resolution (2026-12-24, operator): the adopter approves every report: sees it, then submits it personally. There is no one-time approval (option a).** (DEC-0619)
  Evidence: `.ai-sdlc/decisions/evidence/DEC-0619.json`. The record holds the operator's choice and no rationale; the requirement, counter-argument and check below come from the evidence ledger.
  Requirement: reports help maintainers see common misconfigurations, and the default must not exceed RFC-0025's manual baseline; Product signed on the basis that the adopter reads the exact payload and submits it personally.
  **Counter-argument:** too few reports would defeat the goal of seeing patterns across adopters. One-time approval would publish under the adopter's own GitHub account without the adopter looking, and would need a token with write access.
  **Depends on:** the link builder and browser opener in `pipeline-cli/src/quality/upstream-reporter.ts` (exist, RFC-0025); `doctor --report-upstream`, its preview of the exact body and a test that the preview matches what is sent (undefined, implementation plan 2). The record does not address the token-based update path of OQ-3; this answer means that path may not send a report the adopter has not seen and approved.
  **Check:** adopters submit enough reports by hand to be useful. Falsified if few or none arrive in the first 90 days.
  **Provisional:** until Alexander Kline (Product Authority) confirms.
- **OQ-2 — Cadence / trigger.** Manual-only (`--report-upstream` when the operator chooses) vs a SessionStart *nudge* when the last audit is stale vs a CI cadence. Nudge-not-send is the presumptive answer; confirm.

  **Resolution (2026-12-24, full rubric): the report is started by hand; `doctor` prints one hint line when reporting is set up and there are findings.** (DEC-0620)
  Evidence: `.ai-sdlc/decisions/evidence/DEC-0620.json`.
  Requirement: nothing may be sent without the adopter, and a reminder would reach only adopters who had already opted in.
  **Counter-argument:** the hint reaches only people who already ran `doctor`, so silent misconfiguration stays silent. A reminder would add a stored date and another start-up message for the same audience; it can follow if reports prove useful. Goal 6 is narrowed to match.
  **Depends on:** `doctor` and its report printer (exist); `--report-upstream`, the reporting setting and the hint line (undefined, implementation plan 2 and 4).
  **Check:** people run `doctor` often enough on their own. Falsified if adopters say they ran it only at setup.
  **Provisional:** until Alexander Kline (Product Authority) confirms.
- **OQ-3 — Transport.** Pre-filled GitHub issue the human submits (RFC-0025 pattern, zero infra) vs an aggregated ping to an ai-sdlc-owned endpoint (better analytics, but reintroduces the telemetry surface RFC-0025 rejected) vs a single dedup'd issue-per-repo. Recommend the pre-filled-issue pattern for v1.

  **Resolution (2026-09-05, full rubric — OQ-4 folded in): a single dedup'd, label-quarantined, opt-in, anonymized GitHub issue PER ADOPTER REPO, updated in place rather than re-filed.** Default submission is a **tokenless pre-filled URL** the operator clicks (reusing RFC-0025's shipped anonymizer + consent preview); it upgrades to a `search-existing-and-update` GitHub-API path ONLY when the adopter explicitly grants an `issues:write` token, and degrades gracefully to "here is the existing issue link" otherwise. Industry research: no mainstream CLI auto-files issues from user machines (universally treated as spam); the two real patterns are opt-out analytics endpoints (Next.js/Gatsby/VS Code/Homebrew — recurring trust backlash) and manual pre-filled-issue-URL feedback (GitHub-native). **Counter-argument:** "for an analytics question a proper endpoint (Option B) is the honest tool; issue-as-database is an anti-pattern, and the update path needs a token to a repo the adopter doesn't own." Rebuttal: the tokenless-URL default sidesteps the token ask, and B's hosting + privacy/GDPR liability + reversal of RFC-0025's deliberate no-endpoint stance costs more than ≤1 labeled issue per adopter repo at current scale (28 forks); B is deferred behind a future OQ that auto-triggers on ≥N adopter requests (mirrors RFC-0043's escalation pattern). **Selected over Option B** (endpoint) to preserve the no-endpoint principle + zero infra/liability while still yielding aggregate signal via label search; **selected over Option A** (manual per-run issue) and **Option D** (Discussions) because those give the maintainer essentially no *aggregate* visibility — the actual goal — and A carries unbounded tracker-spam risk. This structurally resolves OQ-4: one issue per repo, updated in place, is the anti-DoS mechanism.

- **OQ-4 — Anti-DoS / dedup.** How to stop N adopters filing N identical issues: search-existing-issue-and-+1 vs aggregate-then-summarize vs a maintainer-side intake bot that dedups by fingerprint. This is the load-bearing operational decision — an un-deduped design DDoSes the project's own tracker.

  **Resolution (2026-09-05): folded into OQ-3.** The chosen transport — one dedup'd issue PER ADOPTER REPO, updated in place — IS the dedup strategy (bounded at one open issue per repo, never re-filed). Implementation detail for the tasks: dedup is keyed by the findingSet hash alone, looked up in the adopter's local ledger, so a re-run with the same findings updates the existing issue and a changed finding-set opens/updates exactly one. **Amended 2026-12-24 (OQ-5, DEC-0621):** the key held an anonymized repository identifier; no repository identifier leaves the machine, so it is removed. Two adopters with the same findings share a hash, so the hash is never used to search the public tracker; the implementation task specifies how the local ledger records the issue to update. The maintainer-side intake-bot / aggregate-then-summarize variants remain available as a later enhancement if label-search aggregation proves insufficient (the same ≥N-adopter escalation trigger as OQ-3's Option B).
- **OQ-5 — Payload scope.** Exactly which fields leave the machine, and how the anonymizer is proven correct (a hermetic test asserting no path/token/email/branch can appear). Enumerate the whitelist; default-deny everything else.

  **Resolution (2026-12-24, full rubric): only a fixed list may leave the machine: check id, severity, framework and plugin version, and named yes/no or fixed-choice settings. Everything else is dropped.** (DEC-0621)
  Evidence: `.ai-sdlc/decisions/evidence/DEC-0621.json`.
  Requirement: Product's condition 1 and the no-identifying-data non-goal. The shipped text cleaner is not enough: on samples it left a path, a branch name and two token formats unchanged.
  **Counter-argument:** sending no settings is safer and simpler. The settings are what link a failure to a setup.
  **Depends on:** check results (exist); the strict `HealthReport` schema with no free-text field, its builder, which drops the suffix after `:` in check ids, and a test that plants paths, tokens, emails and branch names in every check result (undefined, implementation plan 1). No repository identifier is sent, so the OQ-4 key is amended above. Adding any identifying field is class (c).
  **Check:** the listed settings cannot identify an adopter in combination. Falsified if a sample report reveals something its author did not expect.
  **Provisional:** until Alexander Kline (Product Authority) and a security reviewer confirm. This does not settle OQ-1.
- **OQ-6 — Default repoUrl.** Ship pointing at the ai-sdlc project (with visible opt-out) vs empty-by-default (RFC-0025's choice, requires explicit opt-in). The empty default is more conservative; the project-default gathers more signal. Trade adoption-signal against consent-purity.

  **Resolution (2026-12-24, full rubric): blank. The message for a blank setting shows the exact line to add for our project.** (DEC-0622)
  Evidence: `.ai-sdlc/decisions/evidence/DEC-0622.json`.
  Requirement: it is the shipped RFC-0025 default and Product's push-back.
  **Counter-argument:** if every report needs a click, a preset address does no harm and saves a step. Product asked for blank, and the shown line makes the step a copy and paste.
  **Depends on:** the setting, its blank default and the refusal (exist, RFC-0025); the refusal text with our address (undefined). A preset address would be class (c).
  **Check:** one extra step does not reduce reports to nothing. Falsified if adopters say they stopped at the setting.
  **Provisional:** until Alexander Kline (Product Authority) confirms.

## References

- RFC-0025 — Framework Quality Monitoring (the shipped anonymized, opt-in, operator-submitted pre-filled-issue pattern this RFC extends).
- RFC-0022 — Compliance Posture + Audit Surface (anonymization + export conventions).
- AISDLC-578 — `ai-sdlc doctor` local config-health audit (the data source; ships first, independently).
- 2026-09-05 session — three config-drift classes (runtime pins, plugin-version lag, release-pin caret drift) motivating proactive adopter-health visibility.

## Sign-Off

Sign-off is per-pillar and operator-driven; do not pre-fill. Owners sign after the OQ walkthrough.

| Pillar | Owner | Status |
| --- | --- | --- |
| Engineering | Dominique Legault | ✅ Signed (on the operator's instruction of 2026-12-28; answers marked provisional stay provisional), 2026-12-28 |
| Product | Alexander Kline | ✅ Signed 2026-11-24 (approved in direction, one push-back, three conditions) |
| Operator | Dominique Legault | ✅ Signed (on the operator's instruction of 2026-12-28; answers marked provisional stay provisional), 2026-12-28 |

### Product review (2026-11-24)

**From:** Alexander Kline, Head of Product Strategy. **Disposition:** Approved in direction with one push-back and three conditions.

Product endorses the shape of this RFC. Reporting stays off until an adopter turns it on, so adopters who never opt in see no change. The adopter reads the exact payload before anything leaves the machine and submits it personally. The OQ-3 resolution is the chapel: one issue per adopter repo, updated in place, with the endpoint deferred behind a measurable trigger. The payload is booleans and enums only, so the IP firewall holds by construction: no adopter material travels, only framework configuration shape.

**Push-back (OQ-6).** Resolve the default `repoUrl` to empty. Goal 2 and the RFC-0025 baseline already require explicit opt-in. A project-pointing default makes the first run an act the adopter did not choose, and the signal it gathers is worth less than the trust it spends.

**Conditions.**

1. The OQ-5 whitelist and its hermetic test (no path, token, email or branch can appear in any payload) land in the same release as `--report-upstream`, never after.
2. The preview shows the exact bytes that will be submitted. `configShape` carries no repository identifier; if one is ever added it is a keyed hash, because a plain hash of a public repository name can be reversed by lookup. The adopter docs state that the issue is published under the adopter's own GitHub account.
3. The "≥N adopter requests" endpoint trigger names a number and a 90-day review date before implementation tasks are generated. Without them the deferral has no actor and no effect.
