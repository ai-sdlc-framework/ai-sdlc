---
id: AISDLC-1692
title: "fix(orchestrator): export gauges correctly and document OpenTelemetry use"
status: In Progress
priority: medium
labels:
  - observability
dependencies: []
assumes:
  - RFC-0071
references:
  - orchestrator/src/otel-exporter.ts
  - orchestrator/src/index.ts
  - spec/metrics.md
---

## Description

The orchestrator calls the OpenTelemetry API but bundles no SDK, so nothing is exported unless the host application starts one. No page says so. `createOTelBridge` also exports gauges wrongly: it knows only counters and histograms, so a gauge such as `ai_sdlc.autonomy.level` comes out as a running total. DEC-0575 (RFC-0071 OQ-2) keeps both the span calls and the bridge as integration points; this is RFC-0071 phase 5a.

## Context

- DEC-0575 and its evidence ledger. Knowledge store: no entry for this topic (`cli-context query`, 2026-12-23).

**Five-step review (requirements first).** 1. Requirement questioned: `spec/metrics.md` says metrics SHOULD be exportable over OTLP, so the bridge has a reason to exist. 2. Delete: no SDK dependency is added. 3. Simplify: use the metric type the definition already carries, if it has one, instead of guessing from the name. 4. Accelerate: one page answers why nothing arrives. 5. Automate: a test pins the export type of each metric.

## Acceptance Criteria

- [ ] #1 The bridge exports a gauge as its last value, not a sum; a test covers `ai_sdlc.autonomy.level`.
- [ ] #2 Counters and histograms export as before.
- [ ] #3 A documentation page says first that no SDK is bundled, then shows how to start one before other modules load, how to do it for the `ai-sdlc` CLI, and that the bridge forwards only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- [ ] #4 No `@opentelemetry` package other than the API is added to any published package's dependencies.
