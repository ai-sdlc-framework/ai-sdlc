# WCAG version evolution (RFC-0018 OQ-7)

How journey `accessibility.wcagVersion` handles new WCAG versions (AISDLC-469; RFC-0018 v0.4, AISDLC-1400).

## Additive enum

`wcagVersion` is an additive enum: `2.0`, `2.1`, `2.2`. A new W3C Recommendation is appended; existing declarations stay valid and keep their declared version. New journeys may pick the latest. The enum lives in `spec/schemas/journey.v1.schema.json` and `WCAG_VERSIONS` in `orchestrator/src/journey-sa2-router.ts`; a test keeps the two in sync.

## Version floor (v0.4)

A journey's `wcagVersion` is tighten-only against its parent Soul or Variant (RFC-0018 v0.4 §5.3): it may be later than the parent's, never earlier. Level and version are checked separately, so a journey at 2.1 AAA under a parent at 2.2 AA violates the floor. `validateJourneyDeclarations` (`orchestrator/src/journey/inheritance-validator.ts`) emits a blocking `JourneyInheritanceViolation` with class `wcagVersion-earlier-than-parent` when `parentWcagVersion` is passed. Where the parent declares no floor, no check runs.

## Superseded-version advisory

Declaring WCAG 2.0 (superseded by 2.1/2.2 as a W3C Recommendation) emits `Decision: wcag-version-superseded`:

- severity `low`, advisory only;
- visible-gap signal for the operator, never a gate;
- no Eρ₅ scoring impact: `wcagLevel` alone drives Eρ₅ elevation, so scores are identical for every `wcagVersion`.

Use `evaluateWcagVersion(version)` to obtain the Decision (or `null`).

## WCAG 3.0 forward-compatibility

WCAG 3.0 is still a W3C draft. RFC-0018 v0.4 removed `3.0` from the enum, so the schema rejects it and the validator names `accessibility.wcagVersion` with a pointer to `2.2`.

Scoring-model shift (pre-documented): WCAG 2.x conformance is binary (a criterion passes or fails). Since v0.4, `conformanceTarget` is fixed at 100: a journey conforms only when every screen in its states meets every criterion at the declared level and version. WCAG 3.0 moves to graduated scoring (outcome ratings across levels). When 3.0 becomes normative, a future RFC may need a `scoringModel` discriminant (for example `binary` vs `graduated`) on `accessibility` before `3.0` returns to the enum.

## Migrating a v0.3 declaration

RFC-0018 v0.4 §6.3 changes the journey shape. `validateJourneyDeclarations` emits one blocking `JourneyV03DeclarationRejected` event per journey that still uses the v0.3 shape, naming each offending field and what replaces it:

| v0.3 field | v0.4 replacement |
|---|---|
| `accessibility.conformanceTarget` below 100 | `conformanceTarget: 100`; declare a partial pass rate as a success metric if it is still wanted |
| `accessibility.wcagVersion: "3.0"` | `2.2` (or `2.1` / `2.0`) |
| `accessibility.auditCadence` missing | `quarterly`, `annually`, `release-gated` or `continuous` |
| `successMetrics[].targetSeconds` | `target` with `unit: seconds` |
| `successMetrics[].unit` missing | `ratio` (0 to 1), `seconds` (0 or more) or `count` (0 or more) |
| `successMetrics[].direction` missing | `higher-is-better` (allows `alertBelow`) or `lower-is-better` (allows `alertAbove`) |

Metric ids must also be unique within a journey; a repeat emits a blocking `DuplicateJourneyMetricId`.

## Runtime wiring

`computeJourneyScopedScores` (`orchestrator/src/journey-sa2-router.ts`) calls `evaluateWcagVersion` for every targeted journey and returns the results in `JourneyScopedResult.advisories`. Callers surface these as `wcag-version-superseded` Decisions; the field never feeds `sa2`, `ck` or `er5Elevated`.
