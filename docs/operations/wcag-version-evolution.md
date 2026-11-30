# WCAG version evolution (RFC-0018 OQ-7)

How journey `accessibility.wcagVersion` handles new WCAG versions (AISDLC-469; RFC-0018 v0.4, AISDLC-1400).

## Additive enum

`wcagVersion` is an additive enum: `2.0`, `2.1`, `2.2`. A new W3C Recommendation is appended; existing declarations stay valid and keep their declared version. New journeys may pick the latest. The enum lives in `spec/schemas/journey.v1.schema.json` and `WCAG_VERSIONS` in `orchestrator/src/journey-sa2-router.ts`; a test keeps the two in sync.

## Version floor (v0.4)

A journey's `wcagVersion` is tighten-only against its parent Soul or Variant (RFC-0018 v0.4 §5.3): it may be later than the parent's, never earlier. Level and version are checked separately, so a journey at 2.1 AAA under a parent at 2.2 AA violates the floor. `validateJourneyDeclarations` (`orchestrator/src/journey/inheritance-validator.ts`) emits a blocking `JourneyInheritanceViolation` with class `wcagVersion-earlier-than-parent` when `parentWcagVersion` is passed. Where the parent declares no floor, no check runs.

## Not-latest-version advisory

Declaring a version older than the latest in the enum (today 2.0 or 2.1) emits `Decision: wcag-version-not-latest` (RFC-0018 v0.4 OQ-7 amendment item 2). W3C states that 2.2 does not deprecate or supersede 2.0 or 2.1, so the advisory says "not latest", not "superseded". 2.2 emits nothing.

- severity `low`, advisory only;
- visible-gap signal for the operator, never a gate;
- no scoring impact: the advisory never feeds `sa2`, `ck` or `er5Elevated`.

Use `evaluateWcagVersion(version)` to obtain the Decision (or `null`). The Soul's `journey-config` toggles it under `wcag.notLatestAdvisory`.

The advisory is emitted by the declaration validator, not the scorer (RFC-0018 v0.4.1 OQ-7 Engineering amendment item 1). `compareJourneyDeclarationRevisions` (`orchestrator/src/journey/inheritance-validator.ts`) compares the PR base and head declarations and emits a non-blocking `JourneyWcagVersionNotLatest` event, carrying the Decision, when a journey is added at an older-than-latest version or its `wcagVersion` changes to one. An unchanged journey emits nothing, and `computeJourneyScopedScores` never emits it. A change that reaches `main` without a PR misses the advisory, as it misses every other declaration check.

## Eρ₅ elevation (v0.4)

`isJourneyEr5Elevated(journey, parent)` (`orchestrator/src/journey-sa2-router.ts`) returns true when the journey's accessibility exceeds the parent floor: a higher `wcagLevel`, a later `wcagVersion`, or any `additionalCriteria`. A journey at 2.2 AA under a 2.1 AA parent is elevated; 2.1 AA under 2.1 AA is not, unless it lists `additionalCriteria`.

## Additional criteria (v0.4.1)

`accessibility.additionalCriteria` lists WCAG success criteria above the declared level, by number (for example `["2.2.5", "3.3.6"]` on a 2.2 AA journey). `validateJourneyDeclarations` emits a blocking `JourneyAdditionalCriterionInvalid` for each entry that is not a success criterion (`unknown-criterion`), does not exist in the declared version (`not-in-version`, for example 4.1.1 in 2.2 or 2.4.13 in 2.1), or is not above the declared level (`not-above-level`, for example 1.4.3 on an AA journey). At `wcagLevel: AAA` the list MUST be empty, so every entry fails (`level-aaa`).

The checks read `orchestrator/src/journey/wcag-criteria-table.ts`, a table of each criterion's number, level and versions generated from W3C's `wcag.json` and committed with its source URL and fetch date (OQ-7 Engineering amendment item 2). Regenerate it with `node scripts/generate-wcag-criteria-table.mjs` (add `--input <file>` to read a local copy); a test keeps the table's versions equal to the `wcagVersion` enum, so adding a version regenerates the table in the same change.

## WCAG 3.0 forward-compatibility

WCAG 3.0 is still a W3C draft. RFC-0018 v0.4 removed `3.0` from the enum, so the schema rejects it and the validator names `accessibility.wcagVersion` with a pointer to `2.2`.

Scoring-model shift (pre-documented): WCAG 2.x conformance is binary (a criterion passes or fails). Since v0.4, `conformanceTarget` is fixed at 100: a journey conforms only when every screen in its states meets every criterion at the declared level and version. WCAG 3.0 moves to graduated scoring (outcome ratings across levels). When 3.0 becomes normative, a future RFC may need a `scoringModel` discriminant (for example `binary` vs `graduated`) on `accessibility` before `3.0` returns to the enum.

## Migrating a v0.3 declaration

RFC-0018 v0.4 §6.3 changes the journey shape. `validateJourneyDeclarations` emits one blocking `JourneyV03DeclarationRejected` event per journey that still uses the v0.3 shape, naming each offending field and what replaces it:

| v0.3 field                                  | v0.4 replacement                                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `accessibility.conformanceTarget` below 100 | `conformanceTarget: 100`; declare a partial pass rate as a success metric if it is still wanted |
| `accessibility.wcagVersion: "3.0"`          | `2.2` (or `2.1` / `2.0`)                                                                        |
| `accessibility.auditCadence` missing        | `quarterly`, `annually`, `release-gated` or `continuous`                                        |
| `successMetrics[].targetSeconds`            | `target` with `unit: seconds`                                                                   |
| `successMetrics[].unit` missing             | `ratio` (0 to 1), `seconds` (0 or more) or `count` (0 or more)                                  |
| `successMetrics[].direction` missing        | `higher-is-better` (allows `alertBelow`) or `lower-is-better` (allows `alertAbove`)             |

Metric ids must also be unique within a journey; a repeat emits a blocking `DuplicateJourneyMetricId`.

## Runtime wiring

`computeJourneyScopedScores` (`orchestrator/src/journey-sa2-router.ts`) does not raise the advisory; since RFC-0018 v0.4.1 it comes only from the PR base-and-head comparison above.
