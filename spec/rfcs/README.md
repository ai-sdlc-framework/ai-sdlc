# AI-SDLC RFC Process

This document describes the RFC (Request for Comments) process for proposing changes to the AI-SDLC Framework specification. The process is modeled on Kubernetes KEPs (Kubernetes Enhancement Proposals) and OpenTelemetry OTEPs.

## What Requires an RFC

An RFC is required for:

- Adding, removing, or modifying a core resource type
- Adding or removing required fields from any resource schema
- Changing the semantics of existing normative requirements
- Adding a new interface contract to the adapter layer
- Adding or modifying enforcement levels
- Changing the autonomy level framework
- Adding a new conformance level
- Any change that could break backward compatibility

An RFC is **not** required for:

- Editorial fixes (typos, formatting, clarifications that do not change meaning)
- Adding optional fields to existing resource schemas
- Adding new enum values to existing fields
- Adding informative content to non-normative documents
- Updating examples or glossary entries

## Addendums — DEPRECATED (create a new RFC instead)

**Do not add new Addendums (Addendum A, Addendum B, etc.) to existing RFCs.** Create a new RFC.

### Why

Historically, several RFCs (RFC-0006, RFC-0007, RFC-0008, RFC-0009) used an "Addendum A / Addendum B / ..." pattern to extend a signed-off RFC with significant additional content. Operator review of this pattern (2026-05-04) found:

- **Review structure suffers** — an Addendum re-opens a signed-off RFC for review of just the new section, but the diff/PR surface conflates "the new content" with "minor edits to the original." Reviewers can't easily separate "I'm endorsing the addition" from "I'm re-endorsing the whole thing."
- **Sign-off semantics get muddy** — does signing the Addendum re-sign the whole RFC? Different RFCs answered this differently; there's no consistent contract.
- **Cross-references break** — `RFC-0008 §A.5` is harder to cite + maintain than `RFC-0029` (a hypothetical separate RFC). Internal links in tooling have to handle both `#section-id` and `#addendum-a-section-id` patterns.
- **RFCs become unbounded** — an Addendum-bearing RFC has no natural "this is done" point; it accretes addendums indefinitely. Separate RFCs are bounded artifacts that can ship + sign-off independently.
- **Lifecycle drift** — the parent RFC's `lifecycle: Signed Off` is technically correct for the original content but misleading for the Addendum (which may still be Draft). Separate RFCs maintain accurate lifecycle per artifact.

### What to do instead

When you'd be tempted to add an Addendum:

1. **Reserve a new RFC number** in the [Registry](#registry) with `Status: Reserved` + a one-line description of what the new content covers
2. **Draft the new RFC** with `requires: [<parent-rfc-id>]` (runtime-code dep — the new RFC's implementation imports from the parent) OR `assumes: [<parent-rfc-id>]` (design-contract dep — the new RFC reads the parent's design surface but does not code-import). See the [requires vs assumes section](#requires-vs-assumes--dependency-kind-semantics-aisdlc-311) below.
3. **Reference the parent** in §1 Summary: "This RFC extends RFC-NNNN with..."
4. **Open a separate PR** for the new RFC — independent review, independent sign-off, independent lifecycle
5. **The parent stays signed-off** — no re-opening required

### Historical Addendums (preserved as-is)

The Addendums in RFC-0006 (Addendum A + B), RFC-0007 (cross-references RFC-0006 Addendum A), RFC-0008 (Addendum A + B), and RFC-0009 (RFC-0008 Addendum A reference) are **kept** — they are signed-off normative content. The deprecation applies to NEW addendum creation only.

If a historical Addendum needs revision, prefer to carve it out to its own RFC at that revision pass (operator decision; not required).

## RFC Lifecycle (AISDLC-118)

The `lifecycle` frontmatter field captures the per-owner sign-off + implementation arc:

```
Draft → Ready for Review → Signed Off → Implemented
                                              │
                                              └─→ Superseded (terminal)
```

| Lifecycle | Meaning | Sign-off state |
|---|---|---|
| **Draft** | Initial brainstorm; structure may shift | Sign-off boxes empty |
| **Ready for Review** | Structure stable; ready for owner sign-off | At least one owner signed; awaiting others |
| **Signed Off** | All owners signed; design locked | All owner boxes checked |
| **Implemented** | Corresponding milestone reached Done | n/a (post-sign-off state) |
| **Superseded** | Replaced by newer RFC, or retired without one | Header notes the successor, or the decision that retired it |

**Drafts MUST land on main early.** As soon as the author considers the RFC shareable (typically after the first internal pass), it should be merged to main with `lifecycle: Draft`. Stakeholders can then reference it at its canonical `spec/rfcs/RFC-NNNN-*.md` URL while iteration continues through normal PR review. **Sign-off no longer gates visibility** — these are orthogonal questions. Hiding drafts until sign-off destroys the feedback loop the RFC process is supposed to create.

The exception is an RFC whose copy on main declares [`reviewAuthorities`](#reviewauthorities--changes-held-for-an-outside-authority): a change to it is never auto-merged and waits for the operator's hand merge after the declared authorities reply.

**Promotion to `Implemented` requires runtime evidence.** The `Signed Off → Implemented` transition is refused by the lifecycle gate (`scripts/check-rfc-lifecycle-transitions.mjs`) unless the RFC's frontmatter carries `runtimeEvidence` and every entry is `live` or `not-applicable`. An RFC that specifies no optional capability declares an empty list (`runtimeEvidence: []`). A missing field, a malformed entry, or any `degraded` or `shadow` entry fails the gate. The audited operator override (the approval marker in both the PR body and the RFC body, by an operator listed in `.ai-sdlc/lifecycle-approvers.yaml`) applies to this rule exactly as it does to ladder skips, and writes the same audit entry. Transitions other than `Signed Off → Implemented` are unaffected.

The `lifecycle` field is separate from the per-owner sign-off checklist that lives in the RFC body (`## Sign-Off`). The checklist is the source of truth for which individual owners have signed; `lifecycle` is the aggregate state used by the index table and tooling.

### Legacy `status` field

The original `status` enum (Draft / Under Review / Approved / Implemented / Final / Rejected / Withdrawn) is retained for back-compat with `scripts/check-rfc-docs.mjs`, which uses it to decide when to enforce the `requiresDocs` gate. New RFCs SHOULD set both fields. Mapping guide:

| `lifecycle` | Recommended `status` |
|---|---|
| `Draft` | `Draft` |
| `Ready for Review` | `Draft` (use legacy `Under Review` only if you want the WG-review semantics) |
| `Signed Off` | `Approved` (or `Final` for sign-off-gated RFCs whose reference impl is still in flight) |
| `Implemented` | `Implemented` (or `Final` retained from the pre-AISDLC-118 convention) |
| `Superseded` | `Withdrawn` (and link the successor in the body, or the decision that retired it when there is none) |

## Legacy RFC Lifecycle (pre-AISDLC-118)

The flow below describes the original Kubernetes-KEP-style process. AISDLC-118 reframes the visibility question (drafts on main early) but the per-stage activity descriptions still apply.

```
Draft → Discussion → WG Review → PoC → Approval → Spec Update
```

### 1. Draft

The author creates a new RFC by copying `RFC-0001-template.md` to `RFC-NNNN-title.md` (where NNNN is the next available number) and fills in all sections. The author submits the RFC as a pull request.

**Status:** `Draft`

### 2. Discussion

Community members review and discuss the RFC via PR comments. The author addresses feedback and updates the RFC. Discussion should run for at least 7 days.

**Status:** `Under Review`

### 3. Working Group Review

The relevant SIG (Special Interest Group) reviews the RFC for design soundness:

- **sig-spec** — Changes to core resource types, resource model, or reconciliation semantics
- **sig-adapters** — Changes to adapter interfaces, registration, or discovery
- **sig-security** — Changes to autonomy levels, policy enforcement, or security model

The SIG provides a recommendation (approve, request changes, or reject).

**Status:** `Under Review`

### 4. Proof of Concept

For substantive changes, the author demonstrates feasibility with a proof-of-concept implementation. The PoC may be a PR to the reference implementation repository showing the proposed change works as described.

**Status:** `Under Review`

### 5. Approval

The RFC requires:

- Two maintainer approvals
- A 7-day final comment period after the last substantive change
- SIG recommendation of approval

**Status:** `Approved`

### 6. Spec Update

After approval, the spec is updated to incorporate the RFC. The RFC status is updated to reflect the outcome.

**Status:** `Implemented`

## RFC Status Values

| Status         | Description                                                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Draft`        | RFC is being written by the author                                                                                                                                            |
| `Under Review` | RFC is open for community discussion and SIG review                                                                                                                           |
| `Approved`     | RFC has been approved; spec update pending                                                                                                                                    |
| `Implemented`  | RFC has been merged into the specification                                                                                                                                    |
| `Final`        | Terminal pre-implementation status for sign-off-gated RFCs (RFC-0006, RFC-0008): the spec is locked but reference implementation work continues. Promotes to `Implemented` when the normative spec documents land. |
| `Rejected`     | RFC was reviewed and rejected                                                                                                                                                 |
| `Withdrawn`    | RFC was withdrawn by the author                                                                                                                                               |

## YAML Frontmatter Convention

Every RFC under `spec/rfcs/` MUST begin with a YAML frontmatter block (delimited by `---` on its own line, like Jekyll/Hugo posts). The frontmatter is the source of truth for tooling — CI workflows, dashboards, and the index table below all read it. The visible bold-status block in the RFC body (`**Status:** Draft`, etc.) is preserved for human readability but is informational only.

The schema lives at [`spec/schemas/rfc.schema.json`](../schemas/rfc.schema.json) and is the authoritative definition of allowed field names and values.

### Required fields

| Field          | Type            | Notes                                                                                                                                          |
| -------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | string          | Canonical identifier matching the filename prefix (`RFC-NNNN`).                                                                                |
| `title`        | string          | Human-readable title (no `RFC-NNNN:` prefix — that's encoded in `id`).                                                                          |
| `status`       | enum            | One of the RFC Status Values above.                                                                                                            |
| `author`       | string          | Primary author name(s). Comma-separated for multi-author RFCs.                                                                                  |
| `created`      | ISO 8601 date   | When the RFC was first authored.                                                                                                                |
| `updated`      | ISO 8601 date   | Most recent substantive update.                                                                                                                 |
| `requiresDocs` | array of enum   | Closed enum declaring which user-facing doc surfaces must reference this RFC. See "requiresDocs values" below. `[]` is valid for purely strategic RFCs. |

### Optional fields

| Field                  | Type           | Notes                                                                                                                                                  |
| ---------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `targetSpecVersion`    | string         | Spec API version targeted (e.g. `v1alpha1`). Recommended.                                                                                              |
| `requires`             | array of RFC ID | **Runtime-code dependency** (AISDLC-311). This RFC's implementation IMPORTS code from the listed RFCs. They MUST ship (lifecycle `Implemented`) before this RFC's implementation can ship. |
| `assumes`              | array of RFC ID | **Design-contract dependency** (AISDLC-311). This RFC reads the listed RFCs as a design contract (type shape, schema, semantics) but does NOT code-import. They only need to EXIST at `Ready for Review` or higher. |
| `implementedBy`        | array of paths | Source-tree paths that implement this RFC. When declared, the docs-drift linter cross-checks `requires:` entries against actual imports; missing imports surface a deprecation warning suggesting `assumes:`. |
| `amends`               | array of RFC ID | RFCs this RFC amends (e.g. RFC-0010 amends RFC-0002).                                                                                                  |
| `deferredDocs`         | boolean        | Escape hatch — see below.                                                                                                                              |
| `deferredDocsDeadline` | ISO 8601 date   | Required when `deferredDocs: true`.                                                                                                                    |
| `runtimeEvidence`      | array of objects | One entry per optional (usually model-backed) capability the RFC specifies — see [`runtimeEvidence`](#runtimeevidence--capability-liveness-evidence). Required (possibly empty) to promote `Signed Off → Implemented`. |
| `reviewAuthorities`    | array of objects | Outside authorities that must review any change before it merges — see [`reviewAuthorities`](#reviewauthorities--changes-held-for-an-outside-authority). |

### `reviewAuthorities` — changes held for an outside authority

An RFC whose area is owned by an authority outside Engineering (Design, Product) declares it, so no later change merges before that authority has seen it (AISDLC-1449, DEC-0440 option b):

```yaml
reviewAuthorities:
  - role: design        # required: the role that owns the area
    login: mohirt       # optional: the GitHub login of the person holding it
  - role: product
    login: akillies
```

- **Hold:** the merge gate refuses, for every source kind, any PR that changes, renames or deletes an RFC whose copy **on main** declares a non-empty list. The copy is read from main, so a PR cannot remove the declaration and merge itself. A base copy that cannot be read or parsed is refused too. A newly added RFC file is not held, and an RFC with no declaration (or `[]`) is unaffected.
- **Release:** the operator merges the PR by hand once the authorities have replied; there is no automated reply detection. The reconciler routes the held PR to the planner once, and the lander does not retry it.
- **Linter:** `pnpm rfc:check` fails an entry that is not a mapping, has no `role`, or has a `login` that is not a GitHub login, and a value that is not a list.

### `runtimeEvidence` — capability liveness evidence

A capability is an optional, usually model-backed, function of the framework that has a defined fallback. An RFC that specifies one records what has actually been observed at runtime, so a fallback path is never counted as done:

```yaml
runtimeEvidence:
  - capability: dor.stage-b        # id from the capability registry (reference/src/capabilities/)
    status: degraded               # live | shadow | degraded | not-applicable
    evidence: artifacts/_dor/calibration.jsonl (158 evaluations, all stage A)
    date: '2026-09-30'
    owner: AISDLC-636              # optional: the tracked-work id that will make it live
```

| Status | Meaning |
|---|---|
| `live` | The capability produced its real result and the caller used it. |
| `shadow` | It produced its real result and the caller did not use it. |
| `degraded` | It took its fallback path. |
| `not-applicable` | The RFC names the capability but this deployment does not need it. |

- **Promotion rule:** see [RFC Lifecycle](#rfc-lifecycle-aisdlc-118). `Signed Off → Implemented` needs the field present with every entry `live` or `not-applicable`; an empty list means the RFC specifies no optional capability.
- **Linter:** `pnpm rfc:check` prints one warning per `degraded` or `shadow` entry on an `Implemented` RFC, naming the RFC, the capability and the owner. Warnings do not fail the check. An entry whose `capability` is not a registered capability id fails it.
- **Already-`Implemented` RFCs** keep their lifecycle; their degraded capabilities are annotated rather than rolled back, and corrected to `live` as each capability is proven.

### `requires:` vs `assumes:` — dependency-kind semantics (AISDLC-311)

The original `requires:` field conflated two distinct kinds of inter-RFC dependency. AISDLC-311 splits them into explicit fields:

| Kind | Field | Meaning | Ship-order gate | Example |
| ---- | ----- | ------- | --------------- | ------- |
| Runtime-code | `requires:` | RFC A's implementation **imports** code from RFC B's implementation. | A cannot ship until B ships (lifecycle `Implemented`). | RFC-0035 Phase 5 imports the shared classifier substrate from RFC-0024 Refit Phase 2. |
| Design-contract | `assumes:` | RFC A reads RFC B as a design surface (type shape, schema, semantics) but does NOT code-import. | A can ship without B's implementation, as long as A's code doesn't import B's. | RFC-0031 assumes the DID schema from RFC-0009 but only takes abstract `IdentityClass + fieldPath` parameters; callers will provide the RFC-0009-resolved values once RFC-0009 ships. |

**Test of the day** — if removing the dependency would cause a TypeScript / Node `import` error, it's `requires:`. If removing it would only leave a comment or design rationale stale, it's `assumes:`.

**Gate composition:**

- **DoR upstream-OQ gate** (`pipeline-cli/src/dor/upstream-oq-gate.ts`) — tasks that declare a dependency via `requires:` are BLOCKED when the target RFC has open OQs or is pre-`Signed Off`. Tasks that declare via `assumes:` are documentation-only — the lifecycle / OQ status of the target does NOT block. Tasks that mention an RFC only via `references:` or bare body text retain the legacy conservative behavior (treated as `requires:`).
- **Lifecycle promotion gate** (`scripts/check-rfc-lifecycle-transitions.mjs`) — when an RFC is promoted to `lifecycle: Implemented`, its `requires:` entries SHOULD also be at `Implemented`. Violations surface as warnings during the AISDLC-311 soak window; a future task may promote them to hard failures.
- **Docs-drift linter** (`scripts/check-rfc-docs.mjs`) — `requires:` and `assumes:` entries must reference valid RFC IDs that exist on disk. An RFC ID in BOTH `requires:` and `assumes:` is a hard failure (semantic conflict). When the RFC declares `implementedBy:` and the target also declares `implementedBy:`, the linter scans for actual imports; if none are found, a deprecation warning suggests moving the entry to `assumes:`.

**Backwards-compat:** the legacy single-field `requires:` is still accepted. RFCs that have not yet been audited (AC #2) continue to work; the linter emits the deprecation warning as the forcing function.

### `requiresDocs` values

The closed enum is captured in the JSON schema. Each value maps to a `docs/` subdirectory:

| Value              | Maps to              | Use when…                                                                                                |
| ------------------ | -------------------- | -------------------------------------------------------------------------------------------------------- |
| `tutorial`         | `docs/tutorials/`    | A walkthrough is needed to teach the new capability.                                                     |
| `operator-runbook` | `docs/operations/`   | Operators (anyone running the orchestrator in production) need a how-to-operate guide.                  |
| `api-reference`    | `docs/api-reference/` | The RFC introduces or changes a programmatic surface (TypeScript types, schemas, runtime APIs).         |
| `getting-started`  | `docs/getting-started/` | The RFC affects the first-run path / onboarding.                                                      |
| `example`          | `docs/examples/`     | A worked example file (config, code, transcript) is needed to show real usage.                          |
| `concept`          | `docs/concepts/`     | The RFC needs an explanatory page on the published site (how it works and why).                         |

For each value listed in an RFC's `requiresDocs`, **at least one file** in the corresponding subdirectory MUST reference the RFC by its `id` (literal text, e.g. `RFC-0006`). The CI script in AISDLC-69.3 enforces this; AISDLC-69.2 (this PR) defines the convention.

### Published-page rule and baseline (AISDLC-1316)

The website publishes `docs/tutorials/`, `docs/api-reference/`, `docs/getting-started/` and `docs/concepts/`. It does not publish `docs/operations/` or `docs/examples/`. An RFC with `lifecycle: Implemented` MUST list at least one published surface (`tutorial`, `api-reference`, `getting-started`, `concept`) in `requiresDocs`; `[]`, `operator-runbook` only, or `deferredDocs: true` alone does not satisfy the rule. `node scripts/check-rfc-docs.mjs` fails naming the RFC otherwise.

`scripts/rfc-published-docs-baseline.json` records the RFCs that predate the rule:

- `gaps` lists ids of Implemented RFCs without a published surface. It is a ratchet: the gate fails on an entry that no longer needs to be there (remove it) and on an entry absent from the baseline on the base ref (no new gaps).
- `exempt` lists `{ "id": "RFC-NNNN", "reason": "..." }` entries; an entry with an empty `reason` fails.

### `docsCoverage` — from citation check to coverage check (AISDLC-550)

`requiresDocs` asks only *"does some doc in the right subdirectory mention this
RFC id?"*. That is a **citation** check, and it is satisfied permanently the day
the first doc is written. An RFC that later grows — a new addendum, a new
subsystem — can therefore ship hundreds of normative lines and shipped code with
no documentation while the gate stays green.

That is exactly what happened to RFC-0006: Addendum A (the four-layer design
review architecture) added ~800 spec lines and five implemented modules after
the RFC's three doc surfaces had already been authored, and nothing ever asked
for prose about it.

To pin coverage of specific concepts, declare `docsCoverage`:

```yaml
requiresDocs:
  - api-reference
docsCoverage:
  - 'Design CI'
  - 'exemplar bank'
  - 'UsabilitySimulationRunner'
```

Each term MUST appear (case-insensitively) in at least one `.md` under `docs/`
**that also cites the RFC id** — coverage is credited only to documentation
that is actually about this RFC. Missing terms fail `pnpm rfc:check` with a
per-term message.

Conventions:

- Add a term when an RFC introduces a concept an adopter must be able to look
  up — a layer, a resource, an exported API, a named metric.
- Prefer stable nouns over sentence fragments; the check is a substring match.
- When a spec section is withdrawn, drop its term in the same PR.
- The field is optional and backward-compatible: RFCs without it behave exactly
  as before. **Amending an RFC after its docs exist is the moment to add it.**

Interaction with the other frontmatter fields:

- `docsCoverage` is evaluated **independently of `requiresDocs`** — an RFC with
  `requiresDocs: []` still has its declared terms enforced, so a coverage
  promise cannot be voided by emptying the surface list.
- `deferredDocs: true` **also defers coverage** — the terms are not enforced
  while the deferral is live, and the linter's warning says so explicitly. Add
  the terms when you declare the deferral anyway; they start enforcing the
  moment the deferral is lifted.

### Deferred docs escape hatch

Some RFCs are sign-off-finalised before the matching docs can reasonably be authored — for example, when the spec is locked but the reference implementation is still in flight. For those:

```yaml
requiresDocs:
  - tutorial
  - operator-runbook
deferredDocs: true
deferredDocsDeadline: 2026-06-30
```

CI passes but logs a warning that grows louder as the deadline approaches. Hard enforcement of the deadline is intentionally deferred to a future task — for now this is a forcing function, not a gate.

### Operator process — when authoring an RFC

1. Copy `RFC-0001-template.md` and fill in the YAML frontmatter at the top.
2. Pick the `status` value that matches your phase (`Draft` for new work) AND set the `lifecycle` field (also `Draft` for new work — see the [RFC Lifecycle (AISDLC-118)](#rfc-lifecycle-aisdlc-118) section above).
3. Decide which doc surfaces the RFC needs by walking through the `requiresDocs` enum. Pick the smallest set that covers the user-visible impact — empty (`[]`) is acceptable and correct for purely strategic / conceptual RFCs (e.g. RFC-0013 product strategy).
4. **Land the draft on main early.** As soon as the structure is shareable (typically after the first internal pass), open a PR that merges the RFC to main with `lifecycle: Draft`. Stakeholders can then reference it at the canonical `spec/rfcs/RFC-NNNN-*.md` URL while you iterate. Sign-off no longer gates visibility.
5. As the design matures, flip `lifecycle` through the states (Draft → Ready for Review → Signed Off → Implemented) via subsequent PRs that update the frontmatter alongside the per-owner sign-off checklist in the body.
6. **Before requesting `Approved` status**, ensure each surface in `requiresDocs` has at least one doc file referencing the RFC by its `id`. If the docs aren't ready, set `deferredDocs: true` with a deadline AND file a backlog task for the gap (so the orchestrator can eventually pick it up).
7. When the spec lands and the docs exist, flip `status` to `Implemented` (or `Final` for sign-off-gated RFCs), set `lifecycle: Implemented`, and remove `deferredDocs` if it was set.

## File Naming

RFC files follow the pattern:

```
RFC-NNNN-short-title.md
```

- `NNNN` is a zero-padded sequential number
- `short-title` is a lowercase, hyphenated summary (e.g., `custom-resource-types`)

## Claiming an RFC number (AISDLC-165)

Numbers are allocated **sequentially**. The single source of truth is the [Registry](#registry) table below — if your number isn't in the registry, you do not own it. To claim a number, you must EITHER:

1. **Open a PR** that adds your RFC file at `spec/rfcs/RFC-NNNN-<slug>.md` AND adds the registry row pointing to your filename, OR
2. **Reserve** by opening a PR that just adds a registry row marked `Status: Reserved` / `Lifecycle: Placeholder` with a one-line description in the Notes column of what you intend to write. Reserved entries hold the number while the design matures; promote to a real entry by amending the row when the file lands.

To pick the next available number: scan the registry, take the highest number, add 1. If two PRs claim the same number simultaneously, the one that lands first wins; the loser must rename. Reserved numbers may be released back to the pool by removing the row (or marking `Status: Released` and garbage-collecting later).

The registry covers four states:

- **Active** — the RFC file exists and is in some lifecycle phase (Draft / Ready for Review / Signed Off / Implemented).
- **Reserved** — number is held; no file yet. Notes column explains the intended scope.
- **Withdrawn** — number was claimed but the work was folded into another RFC or abandoned. The number is NOT recycled (slot collisions are confusing — see RFC-0003 / RFC-0013 history).
- **Template** — RFC-0001 only.

## Registry

The `OQs` column reports **unresolved open questions** per RFC. Source-of-truth is the RFC body's Open Questions section (typically §13 / §14 / §15). `0` means all OQs are resolved; `—` means the RFC has no OQ section (template, reserved-without-file, or non-normative strategic RFC). For the per-RFC OQ breakdown see [Open Questions Inventory](#open-questions-inventory); for the dependency graph rooted at RFC-0035 see [Critical Path to RFC-0035](#critical-path-to-rfc-0035-decision-catalog).

| #    | Title                                                                                                | Status      | Lifecycle    | OQs | Author                                                       | File                                                                              | Notes                                                                                                       |
| ---- | ---------------------------------------------------------------------------------------------------- | ----------- | ------------ | --- | ------------------------------------------------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 0001 | Template                                                                                             | n/a         | Template     | —   | —                                                            | [RFC-0001-template.md](RFC-0001-template.md)                                      | Skeleton for new RFCs; not normative.                                                                       |
| 0002 | Pipeline Orchestration Policy                                                                        | Implemented | Implemented  | 1   | AI-SDLC Contributors                                         | [RFC-0002-pipeline-orchestration.md](RFC-0002-pipeline-orchestration.md)          | requiresDocs: tutorial, api-reference, example. Retrofit 2026-05-13 — design locked; OQ-3 `onTimeout: escalate` runtime not wired (RFC-0015 PR-labeling is the de-facto path). |
| 0003 | Infrastructure Provider Adapters                                                                     | Implemented | Implemented  | 0   | AI-SDLC Contributors                                         | [RFC-0003-infrastructure-adapters.md](RFC-0003-infrastructure-adapters.md)        | Slot collision resolved in AISDLC-109 (product-strategy renumbered to RFC-0013). Retrofit 2026-05-13 — all 3 OQs resolved (no transactions, no ack, no versioning); RFC-0010 §13 `HarnessAdapter` is orthogonal, not superseding. |
| 0004 | Cost Governance and Attribution                                                                      | Implemented | Implemented  | 3   | AI-SDLC Contributors                                         | [RFC-0004-cost-governance-and-attribution.md](RFC-0004-cost-governance-and-attribution.md) | requiresDocs: tutorial, api-reference, operator-runbook. Retrofit 2026-05-13 — CostPolicy / CostReconciler / CostTracker shipped end-to-end; 3 OQs deferred (humanReviewCost compute, cross-provider normalization, infra cost allocation). RFC-0032 extends, does not supersede. |
| 0005 | Product Priority Algorithm (PPA)                                                                     | Approved    | Signed Off   | 2   | Alexander Kline (Arcana Concept Studio), AI-SDLC Contributors | [RFC-0005-product-priority-algorithm.md](RFC-0005-product-priority-algorithm.md)  | requiresDocs: api-reference, operator-runbook. Retrofit 2026-05-13 — design locked; admission subset wired (`orchestrator/src/admission-composite.ts`, `sa-scoring/`); full runtime composite deferred to PPA v1.1 per RFC-0008 §17. 2 OQs deferred (lifecycle weights for non-Eρ₄ dimensions, calibration retention). |
| 0006 | Design System Governance Pipeline                                                                    | Final       | Implemented  | 0   | Dominique Legault, Morgan Hirtle, Alexander Kline             | [RFC-0006-design-system-governance-v5-final.md](RFC-0006-design-system-governance-v5-final.md) | requiresDocs: tutorial, operator-runbook, api-reference. Design locked. **All OQs resolved 2026-08-13 (operator walkthrough, full rigor rubric)** — §18 now 0 open. OQ-7 (autonomy threshold calibration) resolved as **tooling, not spec**: §13.2's unbound `SHOULD` is now bound normatively to the framework's corpus-aggregator + promotion-runbook pattern (the eleven existing `docs/operations/*-promotion.md` paths), with the design-specific calibrator scheduled behind the §A.10 design-metrics wiring and manual selection within each `calibrationRange` remaining conformant until then. OQ-8 (soul purpose document) **closed by escalation** — RFC-0008 §4 defines the Design Intent Document as the shared artifact (Final) and RFC-0009 extends it to multi-Soul platforms (Implemented, code path wired via `sa-scoring/did-compiler`). The walkthrough surfaced that this RFC contained **zero** references to that artifact, so a light see-also pointer was added under §1; no reciprocal `assumes:` was added because RFC-0008 already declares `requires: RFC-0006` (cycle). Addendum A's four-layer design review architecture is documented at `docs/concepts/design-review-architecture.md`. |
| 0007 | Figma Make Pipeline Integration                                                                      | Final       | Signed Off   | 5   | Dominique Legault, Morgan Hirtle, Alexander Kline             | [RFC-0007-figma-make-pipeline-integration-v1-final.md](RFC-0007-figma-make-pipeline-integration-v1-final.md) | requires RFC-0002, RFC-0004, RFC-0006. Design locked; 5 OQs framed as implementation-refinement items.        |
| 0008 | PPA Triad Integration                                                                                | Final       | Implemented  | 0   | Dominique Legault, Morgan Hirtle, Alexander Kline             | [RFC-0008-ppa-triad-integration-final-combined.md](RFC-0008-ppa-triad-integration-final-combined.md) | requiresDocs: api-reference, operator-runbook                                                               |
| 0009 | Tessellated Design Intent Documents                                                                  | Implemented       | Implemented | 0 | Alexander Kline                                              | [RFC-0009-tessellated-design-intent-documents.md](RFC-0009-tessellated-design-intent-documents.md) | v3.4 (2026-05-04) resolves all 13 OQs; OQ-3 + OQ-7 carve out follow-on patterns reserved as RFC-0017, RFC-0018, RFC-0020, RFC-0021. Engineering ✅ + Design ✅ signed v3.4; lifecycle is `Implemented`. |
| 0010 | Parallel Execution and Worktree Pooling                                                              | Implemented       | Implemented  | 0   | Dominique Legault                                            | [RFC-0010-parallel-execution-worktree-pooling.md](RFC-0010-parallel-execution-worktree-pooling.md) | AISDLC-70.1–70.9 all Done. amends RFC-0002 + RFC-0004.                     |
| 0011 | Definition-of-Ready Gate for Pipeline Admission                                                      | Implemented | Implemented  | 0   | Dominique Legault                                  | [RFC-0011-definition-of-ready-gate.md](RFC-0011-definition-of-ready-gate.md)      | requiresDocs: [] (phased rollout — docs land per phase). Lifecycle audit 2026-05-13 promoted Signed Off → Implemented: AISDLC-115 umbrella + all 9 phases 115.1–115.9 shipped; `evaluationMode: enforce` live in dogfood since 2026-05-03. Q10 resolved 2026-12-28 (DEC-0718); the Sonnet cost estimate stays unmeasured. |
| 0012 | Two-Tier Pipeline Architecture with Shared Core Library                                              | Implemented | Implemented  | 4   | Dominique Legault                                  | [RFC-0012-two-tier-pipeline-architecture.md](RFC-0012-two-tier-pipeline-architecture.md) | Internal architecture; no user-facing docs required. Lifecycle audit 2026-05-13 promoted Signed Off → Implemented per operator confirmation: pipeline-cli is the production runtime substrate; phase tasks AISDLC-100.{1,2,3,5,6,7,8} + Codex adaptation 202.{1-4} shipped; umbrella close-out lost in re-org but contract runs every `/ai-sdlc execute` today. Q5–Q8 remain as implementation-tier residuals. |
| 0013 | AI-SDLC Orchestrator — Product Strategy                                                              | Implemented | Implemented  | 0   | AI-SDLC Contributors                                         | [RFC-0013-product-first-implementation-strategy.md](RFC-0013-product-first-implementation-strategy.md) | Strategic / conceptual. Renumbered from former RFC-0003 collision (AISDLC-109). Retrofit 2026-05-13 — `@ai-sdlc/orchestrator` v0.10.0 ships the strategy; all 3 OQs resolved (Apache-2.0 confirmed, CostTracker + cost_ledger shipped, AAIF moot — project targets CNCF Sandbox per CHARTER.md). |
| 0014 | Dependency Graph Composition for Pipeline Decisions                                                  | Implemented | Implemented  | 0   | Dominique Legault                                  | [RFC-0014-dependency-graph-composition.md](RFC-0014-dependency-graph-composition.md) | All 6 OQs resolved inline 2026-05-01. Lifecycle audit 2026-05-13 promoted Draft → Implemented: AISDLC-167 umbrella + all 5 phases 167.1–167.5 shipped; `AI_SDLC_DEPS_COMPOSITION` flag stays opt-in per operator decision 2026-05-10 (not an incomplete impl). |
| 0015 | Autonomous Pipeline Orchestrator                                                                     | Withdrawn   | Superseded   | 0   | Dominique Legault                                  | [RFC-0015-autonomous-pipeline-orchestrator.md](RFC-0015-autonomous-pipeline-orchestrator.md) | Superseded by RFC-0051 (AISDLC-1322). requires RFC-0010, RFC-0011, RFC-0012, RFC-0014. All 12 OQs resolved 2026-05-01. Lifecycle audit 2026-05-13 promoted Ready for Review → Signed Off: AISDLC-169 umbrella + all 5 phases 169.1–169.5 shipped. Flag default-on promotion gated on AISDLC-253 fixture-leak fix + fresh corpus, not on implementation gap. |
| 0016 | Estimation Calibration with T-Shirt Sizes                                                            | Implemented       | Implemented | 0 | Dominique Legault                              | [RFC-0016-estimation-calibration-tshirt-sizes.md](RFC-0016-estimation-calibration-tshirt-sizes.md) | requires RFC-0011, RFC-0015. All 8 OQs resolved via operator walkthrough 2026-05-03 (documented in §15 Resolutions). |
| 0017 | In-Soul Variant Pattern                                                                              | Implemented | Implemented | 8   | Morgan Hirtle                                                | [RFC-0017-in-soul-variant-pattern.md](RFC-0017-in-soul-variant-pattern.md)        | Carved out of RFC-0009 per OQ-3. Variant = a soul-scoped sub-theme with distinct visual identity and audience specialization. Practitioner validation via InternalAdopter product suite (ProductA / ProductB / ProductC / ProductD as four souls on shared substrate). requires RFC-0009. |
| 0018 | In-Soul Journey Pattern                                                                              | Draft       | Ready for Review | 0 | Morgan Hirtle                                                | [RFC-0018-in-soul-journey-pattern.md](RFC-0018-in-soul-journey-pattern.md)        | Carved out of RFC-0009 per OQ-3. Journey = a temporally-ordered user flow within a soul that carries distinct design intent and completion criteria. Practitioner validation via InternalAdopter accessibility audit pipeline. **OQ walkthrough complete 2026-05-28 with full rigor rubric** — all 10 §10 OQs resolved (per-org journey count limits 10/50; per-org state cardinality 12/100 + concrete v1 workaround message; schema-enforced flat / no sub-journeys / Decision auto-promote on ≥2 requests; closed completion-criteria enum + future CEL pre-recommendation; operator-supplied MetricSnapshot + stale-metric Decision + v2 MetricsAdapter trajectory; graduated Eρ₅ degradation + threshold Decisions + per-Soul auditOverdueGracePolicy; additive WCAG enum + WCAG 3.0 scoring-model preview + superseded advisory; AST scan from v1 reusing RFC-0009 §13 Rule #1 infrastructure; cross-soul journeys documented limitation + concrete per-soul-with-handoff workaround; 4th rule in same §13 engine + Tessellation§13RuleRegistry registration mechanism). §10.1 codifies `.ai-sdlc/journey-config.yaml` per-org schema. Implementation broken into 6 phase tasks AISDLC-465..470. Engineering + Operator sign-off (Dominique) added. requires RFC-0009, RFC-0017, RFC-0035. |
| 0019 | Embedding Provider Adapter Framework                                                                 | Implemented       | Implemented | 0 | Dominique Legault                                  | [RFC-0019-embedding-provider-adapter.md](RFC-0019-embedding-provider-adapter.md)  | Adapter framework for text→vector embedding providers; OpenAI text-embedding-3-small ships as default; adopters can plug custom adapters per the harness-adapter pattern (RFC-0010 §13). **OQ re-walkthrough 2026-05-21 with full rigor rubric** (problem statement → industry research → 3-4 options with tradeoffs → recommendation + counter-argument per OQ) — replaces 2026-05-16 first-pass resolutions flagged as too shallow. Refinements: (OQ-1) scale-escalation heuristic (>100K entries OR p95 read >250ms → swap JSONL→sqlite); (OQ-2) per-consumer `staleVectorPolicy` API parameter added — RFC-0009 Eτ drift pins fail-loud at API site; (OQ-3) **split** strict no-op cross-PROVIDER + cross-VERSION delegates to OQ-2 (resolves logical conflict in v0.2); (OQ-4) three-layer precedence (framework → adapter-declared → per-org) + catalog dedup at 1/7/30/60/89-day milestones; (OQ-5) explicit `spec/schemas/` placement for both schemas; (OQ-6) per-consumer `consumerLabel` cost-tracker dimension; (OQ-7) per-adapter `billingModel` + `unified-cost-report` view. §15.1 schema updated. Phase tasks AISDLC-337..340 amended; AISDLC-341 unchanged. **Unblocks RFC-0009 Phase 4.2 Eτ rule #2** (embedding-distance drift detection). |
| 0020 | Session-bug + Severity Scoring Rule                                                                  | Draft       | Draft        | —   | —                                                            | (none yet — reservation only; draft ships in follow-on PR)                        | Carved out of RFC-0009 §13.5 per OQ-7 reversal of Position-stated; Dπ₃ refinement with practitioner validation. |
| 0021 | Incident Monitoring + Root-Cause Analysis                                                            | Reserved    | Placeholder  | —   | —                                                            | (none yet)                                                                        | Carved out of RFC-0009 §13.6 per OQ-7 reversal of Position-stated; pending adopter incident data before normative spec. |
| 0022 | Compliance Posture + Audit Surface                                                                   | Implemented       | Implemented | 0 | Dominique Legault                                  | [RFC-0022-compliance-posture-audit-surface.md](RFC-0022-compliance-posture-audit-surface.md) | Adopter declares regulatory posture (HIPAA/SOC2/PCI-DSS/GDPR/etc.); framework derives gate defaults (DB pool isolation, secret-scan strictness, attestation requirement, retention) and exports audit evidence packs. RFC-0020 and RFC-0021 carved out of RFC-0009 (OQ-7); RFC-0009 OQ-11 trigger checklist references RFC-0022 as the canonical regime-declaration surface. **OQ walkthrough complete 2026-05-16** — all 7 OQs resolved (in-tree YAML + adopter override in v1, forced attestedNotes with auto-fill, hand-curated control-feature-map + per-RFC reviewer check, single .tar.gz audit export, on-demand export only for v1, single posture for v1 with loader API designed for v2 multi-posture additive composition, PR template + reviewer-subagent check). §13.1 codifies per-org `.ai-sdlc/compliance.yaml` config schema. Implementation broken into 4 phase tasks AISDLC-322..325. |
| 0023 | Operator TUI — Pipeline Monitoring + Steering Surface                                                | Approved    | Implemented | 0   | Dominique Legault                                  | [RFC-0023-operator-tui-pipeline-monitoring.md](RFC-0023-operator-tui-pipeline-monitoring.md) | requires RFC-0014, RFC-0015. Operator-facing terminal interface to monitor + unblock the autonomous pipeline. All 10 OQs resolved via operator walkthrough 2026-05-03. Lifecycle audit 2026-05-13 promoted Ready for Review → Signed Off: AISDLC-178 umbrella + all 7 phases 178.1–178.7 + extension 178.4.1 shipped. Flag default-on follows the same opt-in pattern as RFC-0014 / RFC-0015. |
| 0024 | Emergent Issue Capture + Triage Pattern                                                              | Implemented       | Implemented | 0 | Dominique Legault                                  | [RFC-0024-emergent-issue-capture-and-triage.md](RFC-0024-emergent-issue-capture-and-triage.md) | requires RFC-0011, RFC-0015. Sidecar mechanism for capturing findings mid-work + triage rubric + decision-deferred handoff. Addresses VISION.md §5 emergent-work gap. **Partial implementation 2026-05-13** — AISDLC-269 / PR #483 shipped `cli-capture` (§5.1-§5.4), `spec/schemas/capture-record.v1.schema.json`, `captures-pending.ts` filter against the 2026-05-13 first-pass OQ resolutions. **2026-05-15 walkthrough revised OQ-1/2/3/5/7/9/11 + added §15.1 Capture Lifecycle Defaults** — lifecycle was rolled back to `Ready for Review`. Gap closed by **RFC-0024 Refit (AISDLC-320 / 321 + 275-278)**; Refit Phase 6 (AISDLC-278) shipped and the lifecycle is `Implemented` again. |
| 0025 | Framework Quality Monitoring (Non-Decision Failure Modes)                                            | Implemented | Implemented | 0 | Dominique Legault                                  | [RFC-0025-framework-quality-monitoring.md](RFC-0025-framework-quality-monitoring.md) | requires RFC-0015, RFC-0024. Distinguishes "operator under-decided" failures (fix the issue) from "framework misbehaved" failures (fix the framework); auto-routes the latter into bugfix backlog with severity scoring; closes the AISDLC-176-style "valid commit stranded" loop. Operationalizes VISION.md §4 honest failure modes. **OQ walkthrough complete 2026-05-15** — all 10 OQs resolved in §13 (confidence-bucketed classifier, multi-window recurrence, per-org-configurable suggest-only attribution, operator-initiated pre-filled GitHub issue for upstream reporting, capture-record-based coverage-gap response, composite blast-radius determinism sampling, first-capture MTTR, instrumented operator-time-cost, strict vendor-namespace enforcement). §13.1 codifies the per-org config schema. **Partial impl 2026-05-13** — `tui/analytics/quality-reader.ts` + 9 playbook handlers ship. AISDLC-270 / PR #481 was a pre-walkthrough implementation candidate; the lifecycle is `Implemented`. |
| 0026 | Exploration Workstream Pattern                                                                       | Withdrawn   | Superseded   | 0   | Dominique Legault                                  | [RFC-0026-exploration-workstream-pattern.md](RFC-0026-exploration-workstream-pattern.md) | Retired by DEC-0642, no successor; nothing was built and research runs as ordinary tasks. requires RFC-0011, RFC-0015, RFC-0024. First-class "spike/research" workstream type that bypasses DoR's decision-frontloading gate (since the goal IS to discover the unknowns); explicit time-box + handoff back to standard execution flow when knowns crystallize. Addresses VISION.md §5 exploration-mode gap. |
| 0027 | Design Coherence Drift Detection                                                                     | Approved | Signed Off | 0   | Morgan Hirtle                                                | [RFC-0027-design-coherence-drift-detection.md](RFC-0027-design-coherence-drift-detection.md) | requires RFC-0006, RFC-0008, RFC-0009, RFC-0018. Responds to Design Authority sign-off condition C3 on RFC-0009. Part A: five optional structured design vertex fields (`accessibilityFloor`, `componentPolicy`, `authoredAgainst`, `voiceRef`, `principles`). Part B: `DesignCoherenceDriftRule` in the tessellation drift registry; one blocking case (new accessibility floor regressions), all other findings route as G0 non-blocking Decisions. Part A can be signed off ahead of Part B. All ten OQs answered 2026-12-24 by the planner (DEC-0595 to DEC-0604), provisional until the domain owners confirm. |
| 0028 | Engineering-Axis Substrate Enforcement for Multi-Soul Platforms                                      | Approved | Signed Off | 0 | Alexander Kline                                              | [RFC-0028-engineering-axis-substrate-enforcement.md](RFC-0028-engineering-axis-substrate-enforcement.md) | requires RFC-0008, RFC-0009, RFC-0035. Substrate Contract pattern: which fields are `core` (locked, identity-class) vs `evolving` (override-permitted) at substrate level for multi-soul platforms. **OQ walkthrough complete 2026-05-27 with full rigor rubric** — all 4 §7 OQs resolved. Resolutions: (OQ-7.1) field-level `identityClass` with canonical taxonomy (compliance locks / regime / director / `complianceFloor: inherit` = `core`; operational cadence / scoring weights / similarity thresholds / quotas = `evolving`; default `core` for novel fields) — harmonizes with shipped discriminant in `orchestrator/src/sa-scoring/layer1-deterministic.ts`; (OQ-7.2) canonical pairing of structural (CI BLOCKS PR) + statistical (G0 SURFACES) drift detection with cold-start calibration window; (OQ-7.3) normative preservation of centroid slot via §3.2 named-consumer rule; (OQ-7.4) light cross-refs added in RFC-0009 §5.2 AND §7.2 pointing at RFC-0028. Implementation broken into 5 phase tasks AISDLC-452..451. |
| 0029 | Product Pillar — Architectural Vision (Design Principles, Framework Positions, Strategic Direction)  | Approved | Signed Off | —   | Alexander Kline                                              | [RFC-0029-product-pillar-architectural-vision.md](RFC-0029-product-pillar-architectural-vision.md) | requires RFC-0005, RFC-0008, RFC-0009. Strategic / vision RFC: Product pillar's positions on active RFCs (0014/0015/0016/0017/0018/0019/0022/0023/0024) + six design principles. No OQ section by design (vision doc; positions stated).             |
| 0030 | Signal Ingestion Pipeline (Demand Sources → D1)                                                      | Approved | Signed Off | 0 | Alexander Kline                                              | [RFC-0030-signal-ingestion-pipeline.md](RFC-0030-signal-ingestion-pipeline.md)    | requires RFC-0005, RFC-0008, RFC-0011, RFC-0019, RFC-0022, RFC-0024, RFC-0025, RFC-0029, RFC-0035. Adapter framework for ingesting demand signals (interviews, tickets, telemetry, ICP cohort data) into PPA's D1 channel. **OQ re-walkthrough 2026-05-26 with full rigor rubric** — replaces 2026-05-16 first-pass resolutions. Refinements on every OQ: (OQ-13.1) env-var-only v1 adapter scope + dual Decision routing (`adapter-credential-not-configured` vs `adapter-credential-rejected`); (OQ-13.2) per-org `acceptedLanguages` config + explicit `franc` language detection + documented BM25 multi-language quality degradation; (OQ-13.3) **per-stage residency enforcement points** (fetchSignals, clustering, storage, unified-report) + multi-posture UNION composition; (OQ-13.4) per-operator rate limit (default 10/day) + optional `evidenceUrl` field + manual-share quality metric (`Decision: manual-signal-share-elevated` at >30%); (OQ-13.5) z-score flooding detection on 7d baseline + quarantine + operator one-click unquarantine + reputation-weighting deferred to v2. §11 config schema expanded. Original phase tasks AISDLC-343..348 shipped; refinements land via follow-up tasks AISDLC-430..434. |
| 0031 | Calibration-Driven DID Revision Proposal Mechanism                                                   | Implemented | Implemented  | 0   | Alexander Kline                                              | [RFC-0031-calibration-driven-did-revision-proposal.md](RFC-0031-calibration-driven-did-revision-proposal.md) | requires RFC-0005, RFC-0008, RFC-0009, RFC-0029, RFC-0030. Closes calibration loop: framework auto-proposes DID revisions for operator review when calibration data shows consistent drift. Fully implemented in AISDLC-271 — `DIDRevisionProposal` event, healthy/unhealthy/ambiguous classification, approval routing, 14-day expiry, `lockNoProposal` opt-out, rejection learnings in `sa-scoring/revision-proposal.ts`. All 5 OQs resolved. |
| 0032 | Cost-Governance Seam (Continuous ER Cost Pressure + Burst Spend Mechanism)                           | Approved | Signed Off | 0   | Alexander Kline                                              | [RFC-0032-cost-governance-seam.md](RFC-0032-cost-governance-seam.md) | requires RFC-0004, RFC-0005, RFC-0008, RFC-0009, RFC-0010, RFC-0029. Adds continuous Eρ_cost pressure to PPA scoring + explicit burst-spend mechanism for high-priority work bypassing steady-state ceilings. |
| 0033 | Governance Reporting Layer (Periodic Synthesis of the Admission Chain)                               | Approved | Signed Off | 0   | Alexander Kline                                              | [RFC-0033-governance-reporting-layer.md](RFC-0033-governance-reporting-layer.md) | requires RFC-0005, RFC-0008, RFC-0011, RFC-0014, RFC-0015, RFC-0022, RFC-0029, RFC-0030. GovernanceReport resource: read-only periodic synthesis (scoring + cost + quality + calibration + R&D evidence sections). Composes with RFC-0022 audit packs. All five OQs answered 2026-12-24 by the planner (DEC-0610 to DEC-0614), provisional until Product confirms: no model-written narrative, one project per report, one row per source, counts and cluster ids only, committed quarterly and annual copies. |
| 0034 | PR Merge Critical-Path Ordering                                                                      | Reserved    | Placeholder  | —   | Dominique Legault                                  | (none yet — reservation only; AISDLC-178.4.1 ships the minimum derivation in RFC-0023 §7.2) | Longer-term home for auto-rebase trigger semantics, `depends-on` label conventions (canonical syntax + body-marker spec), and multi-repo PR ordering. AISDLC-178.4.1 reserved this number per its AC #8 (originally numbered RFC-0028 in the task spec; that slot was already taken by Engineering-Axis Substrate Enforcement, so this is the actual reservation). requires RFC-0014, RFC-0023. |
| 0035 | Decision Catalog and Operator Decision Routing                                                       | Implemented       | Implemented | 0 | Dominique Legault                              | [RFC-0035-decision-catalog-operator-routing.md](RFC-0035-decision-catalog-operator-routing.md) | requires RFC-0011, RFC-0023, RFC-0024, RFC-0029. Operationalizes VISION.md §3 (operator-as-decision-steward): event-sourced `Decision` resource + deterministic-first ladder + auto-apply-with-override-window + RFC-0014/0016 composition. **OQ walkthrough complete 2026-05-15** — all 14 OQs resolved per §15 Resolution markers; §15.1 codifies the 8 design patterns. Lifecycle is `Implemented`. |
| 0036 | Spec-Kit Bridge and Adopter Spec-Authoring Surface                                                   | Implemented | Implemented | 0 | Dominique Legault                                  | [RFC-0036-spec-kit-bridge-adopter-authoring.md](RFC-0036-spec-kit-bridge-adopter-authoring.md) | requires RFC-0010, RFC-0011, RFC-0024, RFC-0025, RFC-0035. Bridges [GitHub Spec Kit](https://github.com/github/spec-kit) (front-of-funnel artifact authoring) with ai-sdlc (back-of-funnel execution + governance). Defines the three-tier adopter authoring model (RFC → Spec → Task), the spec-kit import path (`ai-sdlc import-spec`), an optional adopter RFC scaffold (`ai-sdlc rfc init`), and the positioning updates that operationalize the AISDLC-248 repositioning. **OQ walkthrough complete 2026-05-16** — all 12 OQs resolved with cross-cutting **catalog-routing framing** (RFC-0035 G0 non-blocking contract): tasks.md only no fallback (OQ-1), drift via Decision auto-classify + 24h window (OQ-2), strict DoR at import (OQ-3), per-org config (OQ-4), one template (OQ-5), single BYO translator pattern (OQ-6), full DoR + analyze-metadata auto-resolve (OQ-7), constitution drift via catalog (OQ-8), Decision Engine primary positioning (OQ-9), refuse-and-emit-clarification on DoR fail (OQ-10), auto-detect-schema-refuse-unknown (OQ-11), dual CLI+slash surface (OQ-12). §14.1 codifies per-org `.ai-sdlc/adopter-authoring.yaml` schema. Implementation broken into 11 phase tasks AISDLC-326..336. |
| 0037 | Adopter Project Context Inheritance | Approved | Signed Off | — | Alexander Kline | [RFC-0037-adopter-project-context-inheritance.md](RFC-0037-adopter-project-context-inheritance.md) | Row backfilled by scripts/check-rfc-registry.mjs. |
| 0038 | Adopter-Defined Reviewer Extension Point | Approved | Signed Off | — | Alexander Kline | [RFC-0038-adopter-defined-reviewer-extension-point.md](RFC-0038-adopter-defined-reviewer-extension-point.md) | Row backfilled by scripts/check-rfc-registry.mjs. |
| 0039 | Adopter-Defined Pipeline Gate Extension | Approved | Signed Off | — | Alexander Kline | [RFC-0039-adopter-defined-pipeline-gate-extension.md](RFC-0039-adopter-defined-pipeline-gate-extension.md) | Row backfilled by scripts/check-rfc-registry.mjs. |
| 0040 | PPA Triage Diagnostic + Human Curve Signal Sources for Adopter Bootstrap | Approved | Signed Off | — | Alexander Kline | [RFC-0040-ppa-triage-diagnostic-and-human-curve-signal-sources.md](RFC-0040-ppa-triage-diagnostic-and-human-curve-signal-sources.md) | Row backfilled by scripts/check-rfc-registry.mjs. |
| 0041 | Conductor / Worker Process Architecture for Autonomous Dispatch                                      | Implemented | Implemented | 0   | Dominique Legault                                  | [RFC-0041-conductor-worker-process-architecture.md](RFC-0041-conductor-worker-process-architecture.md) | requires RFC-0010, RFC-0012, RFC-0015. Names the Conductor (interactive Claude Code session) + Worker (separate `claude -p` subprocess) split that RFC-0015 implied. Closes the 2026-05-20 "in-CC dispatch" gap where Anthropic's 600s background-agent watchdog killed 6 of 7 dev subagents. Defines the filesystem-backed Dispatch Board protocol (queue/inflight/done/failed manifests) + a 150-LOC supervisor daemon. Backward-compatible: `/ai-sdlc execute` + shell-driven `cli-orchestrator tick` unchanged. |
| 0042 | Proof-of-Execution Attestation via In-Repo Merkle Transcripts                                        | Superseded | Superseded | 2/2 | Dominique Legault                                  | [RFC-0042-proof-of-execution-attestation.md](RFC-0042-proof-of-execution-attestation.md)               | requires RFC-0011. Replaces the operator-key DSSE chain (AISDLC-380 + sub-attestation gate) with proof-of-execution: reviewer subagents capture full transcripts locally, leaves hash into an append-only Merkle index, operator signs root periodically, CI verifies inclusion proofs + spot-checks. Eliminates 13 attestation-pipeline gates (chore-commit cycle, v3/v4/v5 rebase fragility, per-machine signing keys, fork-PR brokenness). Operator's framing 2026-05-20: "It's the LLM work that's the expensive part to do on CI not the attestation." Cuts PR push cycles 3-4 → 1-2. No external service dependency (Rekor / OpenTimestamps deferred to future opt-in). **Original OQ walkthrough complete 2026-05-20** — all 7 §Open Questions resolved per Resolution markers. **Retrospective OQ walkthrough complete 2026-05-28** — five additional OQs (OQ-8 through OQ-12) documented post-hoc capturing design decisions that emerged during implementation: AISDLC-421 per-patch-id leaf storage with `merge=binary` driver; AISDLC-419 attestation-only descendant relaxation; AISDLC-448 tree-equivalent modulo attestation relaxation; AISDLC-422 signer/verifier exclusion-list symmetry invariant; AISDLC-445 CI per-patch-id directory staging under fork-PR security. Implementation tracked under AISDLC-383 umbrella + 7 phase sub-tasks + post-walkthrough refinements in `implementedBy:` frontmatter. |
| 0043 | Untrusted-Contributor PR Verification — Zero-Trust Gate with OpenShell Sandbox Isolation             | Approved    | Signed Off | 0 | Dominique Legault                                  | [RFC-0043-untrusted-contributor-pr-verification.md](RFC-0043-untrusted-contributor-pr-verification.md) | requires RFC-0042; assumes RFC-0011, RFC-0022; related RFC-0038, RFC-0039, RFC-0010. Zero-trust path for external/fork PRs: deterministic pre-LLM diff/AST gate (hard-blocks `.github/**`, deps, lockfiles, `.ai-sdlc/**`), NVIDIA OpenShell policy-enforced sandbox with credential withholding at the proxy layer + differential testing, prompt-injection-hardened 3-reviewer matrix, and clean-room RFC-0042 attestation decoupled from the untrusted-eval environment. **OQ walkthrough complete 2026-06-02 with full rigor rubric** — all 6 §Open Questions resolved. Resolutions: (OQ-1) static `trusted-reviewers.yaml` ONLY + periodic drift-detection workflow via RFC-0035 G0; (OQ-2) CI default + local opt-in (operator distinguished untrusted-PR cost surface from internal-dogfood AISDLC-353 strategy); (OQ-3) configurable defaults (10min/2 cores/4GB/deny network) + hard-abort + G0 Decision; (OQ-4) operator-key Merkle ONLY for v1 + future Decision auto-promote on ≥2 adopter requests (RFC-0042 §8 Sigstore deferral preserved); (OQ-5) Docker default + RFC-0022 regime override + Kata/gVisor/MicroVM opt-in; (OQ-6) current allowlist + explicit boundary principle + Decision-Catalog request hook. Engineering + Operator sign-off (Dominique) added. Implementation broken into 6 phase tasks AISDLC-497..502. |
| 0044 | Worktree-HEAD Parent-Repo Serialization                                                              | Withdrawn   | Superseded   | 0   | Alexander Kline                                    | [RFC-0044-worktree-head-parent-serialization.md](RFC-0044-worktree-head-parent-serialization.md)       | assumes RFC-0010, RFC-0037, RFC-0038, RFC-0039, RFC-0040, RFC-0041. Addresses parent-repo HEAD contamination under concurrent `isolation: "worktree"` dispatch (N>=4 empirical onset). Documents three options: Option A (HEAD lock), Option B (detach parent HEAD), Option C (operator concurrency gate, default cap 3). Recommends Option C as first-pass shipping behavior. Composes with RFC-0041 Dispatch Board for in-flight count; composes with RFC-0038 §10 subprocess-plugin path (Option C expressible as `OrchestratorPlugin.beforeRun` hook). GitHub issue #732. **Superseded 2026-12-24 (DEC-0615 to DEC-0618), provisional until Alexander Kline agrees:** shipped protections cover the cause, no gate is built; the multi-machine push race moved to RFC-0060. |
| 0045 | Adopter Health Reporting — Upstream Feedback Loop for Config-Audit Findings                          | Approved | Signed Off | 0   | Dominique Legault                                  | [RFC-0045-adopter-health-upstream-reporting.md](RFC-0045-adopter-health-upstream-reporting.md)         | assumes RFC-0025, RFC-0022. OPTIONAL, consent-gated channel carrying `ai-sdlc doctor` (AISDLC-578) config-health findings upstream so maintainers gain visibility into adopter misconfiguration (today: zero downstream→upstream signal; stars/forks measure nothing about install health). Extends RFC-0025's shipped anonymized, opt-in, operator-submitted pre-filled-issue pattern — NOT an auto telemetry beacon (explicitly rejected as default). 6 §Open Questions for operator walkthrough: consent model, cadence/trigger, transport, anti-DoS/dedup (load-bearing — un-deduped design self-DoSes the tracker), payload scope + anonymizer proof, default repoUrl. Split from AISDLC-578 (local doctor ships first) per 2026-09-05 operator decision. OQ-2, OQ-5 and OQ-6 answered 2026-12-24 (DEC-0620 to DEC-0622), provisional: hand-started with a hint line, fixed field list with no repository identifier, blank `repoUrl`. OQ-1 (consent) answered by the operator 2026-12-24 (DEC-0619), provisional: the adopter approves every report. |
| 0046 | Attested Reviewer Independence                                                                       | Approved     | Signed Off       | 0   | Dominique Legault                                  | [RFC-0046-attested-reviewer-independence.md](RFC-0046-attested-reviewer-independence.md)               | requires RFC-0043; assumes RFC-0042. Models reviewer independence as a re-derivable tier `independenceTier: none \| attested \| isolated`. `isolated` (the load-bearing claim) runs reviewers inside RFC-0043's `SandboxDriver` + clean-room-signer boundary (isolation the coordinator can't reach) — replacing RFC-0042's forgeable same-machine `verdictClass=independent` heuristic, which is deprecated (legacy-read only, NOT amended). All 5 OQs resolved 2026-09-06 via operator rubric: threat boundary = determined same-machine coordinator; hybrid re-derivable anchor; generalize RFC-0043 substrate (not a 3rd heuristic patch — the AISDLC-587 gaps become the honest `attested` lower tier); new field deprecating `verdictClass`; opt-in default + configurable gate-agnostic required-tier policy. Trigger: AISDLC-587. |
| 0047 | Re-Derivable Isolated-Review Anchor                                                                  | Withdrawn    | Superseded       | 0   | Dominique Legault                                  | [RFC-0047-re-derivable-isolated-anchor.md](RFC-0047-re-derivable-isolated-anchor.md)                   | Superseded by RFC-0061 (AISDLC-1322). requires RFC-0043; assumes RFC-0042, RFC-0046. Mints the anchor mechanism RFC-0046's `isolated` tier depends on but did not spec to a verifier-checkable level (AISDLC-590 / PR #1021 shipped a self-asserted `deployment: 'ci'` anchor signed with the operator's own key — a 3-reviewer reconcile 2026-09-06 found it CRITICAL-forgeable by RFC-0046 OQ-1's same-machine coordinator; held). **All 5 OQs resolved 2026-09-06 via operator rubric:** the anchor is a **CI-only ed25519 key** (private half only in a protected GH Actions environment; pubkey marked `ci-only` in `trusted-reviewers.yaml`) so the security anchor is the *root signature by that key* while the verifier stays 100% offline (reuses the ed25519 spine — Sigstore/Rekor is the forward hardening path); `{runId, workflowRef, signerKeyId}` bound into the hashed leaf as **audit-only** (closes the 590 over-claim); an unanchored `isolated` claim **downgrades** with a recorded reason (integrity failures still reject); the CI job **commits the attestation-only envelope to the PR branch** (fixes the 590 discarded-claim MAJOR); scope split — RFC-0046 keeps the taxonomy + `none`/`attested` + `requiredTier` policy engine (591 ships now), RFC-0047 owns the `isolated` producer/verifier + a single capability gate (`requiredTier: isolated` unsatisfiable until this ships). Trigger: AISDLC-590. |

| 0048 | Per-Repo Configurable Governance Hard-Rules                                                          | Implemented        | Implemented       | 0   | Dominique Legault                                  | [RFC-0048-per-repo-configurable-governance.md](RFC-0048-per-repo-configurable-governance.md)           | assumes RFC-0043. The plugin hard-codes governance hard-rules (NEVER merge PRs / force-push / close) into every session + subagent + `execute` command, while the enforcement substrate (`agent-role.yaml` `blockedActions`) is already per-repo — the two have drifted (`git merge*` doesn't match `gh pr merge`). Makes hard-rules one per-repo policy source of truth (`spec.governance`), rendered into every governance surface, **defaults strict**. **All 5 OQs resolved 2026-09-07 via operator rubric:** (1) dedicated `governance` block with per-rule value types; (2) merge-relaxation gates on work-item `sourceKind` provenance (internal-backlog trusted → auto-merge-on-green-CLEAN eligible, external-GitHub untrusted → never), policy declaration read base-branch-only; (3) operational rules (merge/force-push/close/branch-delete/reset-hard) configurable, integrity rules (CI-skip tokens, `.ai-sdlc/attestations\|verdicts` edits, PR-tree governance relaxation) permanently fixed; (4) deterministic `merge-if-eligible` CLI helper owns the green+CLEAN+tier gate, hook blocks raw `gh pr merge`; (5) ship granular **+** `operator-trusted` preset now (`strict`=defaults). Phases: AISDLC-601 (schema+presets+resolver+hooks), 602 (execute+enforcement), 603 (helper). Trigger: local-trades adopter (plugin 0.19.0). |
| 0049 | System One Judgment Layer (Typed-Question Provider Adapter, Jev First)                               | Approved     | Ready for Review | 0   | Dominique Legault                                  | [RFC-0049-system-one-judgment-layer.md](RFC-0049-system-one-judgment-layer.md)                         | assumes RFC-0004, RFC-0010, RFC-0011, RFC-0016, RFC-0019, RFC-0024, RFC-0035, RFC-0042, RFC-0043, RFC-0046, RFC-0048. Adds one rung to the deterministic-first ladder (RFC-0029 Principle 2): a provider-neutral judgment layer that answers closed-set questions (choice / score / yes-no) with probabilities and no text generation, first adapter Jev (typesafe.ai). Production backend for typed seams that were specified but never wired (classifier substrate, Decision Catalog Stage B placeholders, estimation class assignment), plus cheap gates in front of the expensive agents (DoR Stage B, acceptance-criteria coverage, finding grounding). Every judgment ships in `shadow`; `abstain` always means pre-RFC behaviour; attestation (RFC-0042/0046/0047) untouched. **All 7 OQs resolved 2026-09-30 via operator rubric:** (1) relaxation on trusted `sourceKind` only, bounded to per-PR selection of the AISDLC-617 merged reviewer set, security review always run, path regex as veto; (2) `work-item-text` egress by default, `code-diff` / `agent-output` explicit; (3) thin `fetch` adapter in `reference`, no vendor SDK; (4) promotion tiered by `riskClass` — seam/tighten by corpus or operator override, relax corpus-only (n ≥ 50 from the AISDLC-616 ledger, ≥ 95% act-band precision); (5) generic OpenAI-compatible adapter also ships, shadow-only. **Amended 2026-09-30 with capability liveness (§9), OQ-6 and OQ-7 resolved:** every optional capability reports `live` / `shadow` / `degraded`; (6) the four `Implemented` RFCs whose model-backed parts never ran (RFC-0011, 0016, 0024, 0035) keep their lifecycle and gain machine-checked `runtimeEvidence` blocks, and `Signed Off → Implemented` now requires that evidence; (7) a required capability that is degraded fails doctor and files a Decision, blocking nothing; plus a follow-up gate (follow-ups must cite a filed task) and a stub-in-production rule in the dark-code gate. Phases: AISDLC-629 to AISDLC-647. Trigger: typesafe.ai platform access. |
| 0050 | Usage Ledger and Evidence-Based Model Routing                                                        | Approved     | Signed Off        | 0   | Dominique Legault                                  | [RFC-0050-usage-ledger-and-model-routing.md](RFC-0050-usage-ledger-and-model-routing.md)             | assumes RFC-0004, RFC-0010, RFC-0016, RFC-0023, RFC-0035, RFC-0041, RFC-0049. The framework's own cost tracking has recorded nothing on the dogfood path (`cost_ledger` 0 rows, `SubscriptionLedger` unwired) because the harness, not framework code, makes the model calls. **Part A, usage ledger:** one record per model call (input / cache-write / cache-read / output per model) ingested from harness transcripts and direct reporters, attributed to role, task and billing pool; reports per model, role, task and window; snapshots that track the subscription allotment over time; per-model input / output / cache prices pulled daily from published sources into a dated price history. **Part B, evidence-based routing:** scorecards joining usage to review outcomes, deterministic exploration, offline reviewer replay, and a routing table keyed by role and task class whose entries cite evidence. **All 3 OQs resolved 2026-09-30 via operator rubric:** (1) ingest every Claude Code and Codex session as counts only, non-framework projects collapsed to an `other` bucket; (2) evidence from observed outcomes + exploration on a small share of trusted tasks + reviewer replay, security review never explored live; (3) asymmetric table changes — cheaper model needs approval via one weekly Decision (silence = no change), return to a stronger model is automatic; bar 30 tasks and 5 points. Phases: AISDLC-648 to AISDLC-659. Trigger: operator request. |
| 0051 | Session Hierarchy for Parallel Dispatch (planner, operator-dispatch, executors)                        | Implemented | Implemented | 0   | Dominique Legault                                  | [RFC-0051-session-hierarchy-parallel-dispatch.md](RFC-0051-session-hierarchy-parallel-dispatch.md)   | assumes RFC-0012, RFC-0035, RFC-0041, RFC-0048, RFC-0049, RFC-0050. Codifies the three-tier arrangement that worked in practice: one planner session (Fable), one operator-dispatch session (Opus/Sonnet) owning throughput, N executor sessions (Sonnet) each running one `/ai-sdlc execute` at a time, because a session can only dispatch subagents one level deep and `execute` must run at the top level. Fixed names and a roster, a bootstrap command (`cli-hierarchy up`), the RFC-0041 board as the assignment channel, an authority matrix, an upward escalation chain ending at the operator via the decision rubric, and `/clear` between tasks so executors never carry a finished task's context. **All 3 OQs resolved 2026-09-30 via operator rubric:** (1) board pull, messages carry status and questions only; (2) operational authority in policy — `allowForcePush: leaseOnOwnBranch` plus a `governance.operational` list, `main` permanently fixed; (3) dispatch and executors in `bypassPermissions` with the governance hook active and inbound messages accepted, planner in the operator's normal mode as the human gate. Phases: AISDLC-663 to AISDLC-671. Trigger: first RFC-0049/0050 parallel run, 2026-09-30. |
| 0052 | Staged Review Pipeline (deterministic, structural, judgment, plan, execute, synthesize)            | Approved     | Signed Off        | 0   | Dominique Legault                                  | [RFC-0052-staged-review-pipeline.md](RFC-0052-staged-review-pipeline.md)                             | assumes RFC-0012, RFC-0042, RFC-0043, RFC-0046, RFC-0049, RFC-0050. Replaces the three parallel reviewer agents with one review that reads once: code computes diff and structural facts, the RFC-0049 judgment layer ranks hunks into a risk map, the strongest model writes a plan from it, cheap executors run read-only probes in parallel, and the strongest model synthesizes the verdict from the evidence. A baseline checklist no plan can remove covers the coverage-bias risk; the diff stays untrusted. Evidence: review today is mostly reading done three times; the AISDLC-616 ledger shows 30 cycles with 0 blocks. **All 3 OQs resolved 2026-10-01 via operator rubric:** (1) the v1 pipeline carries all three remits (Fable plans, Sonnet executes, Fable synthesizes) with the standalone Opus security reviewer running beside it as a per-PR head-to-head; (2) the three-reviewer set keeps gating while the staged pipeline runs as shadow; after 50 compared PRs at 95% the staged and security verdicts gate and the code/test reviewers retire; (3) one transcript leaf per model-running stage. Phases: AISDLC-672 to AISDLC-679. Trigger: operator proposal, 2026-10-01. |
| 0053 | Just-In-Time Context Engine (Decision Context Engine) | Approved | Signed Off | 0 | Dominique Legault | [RFC-0053-just-in-time-context-engine.md](RFC-0053-just-in-time-context-engine.md) | requires RFC-0019, RFC-0035; assumes RFC-0008, RFC-0011, RFC-0029, RFC-0050. Replaces up-front context loading with a knowledge layer of scored, dated, cited entries, a hybrid retrieval index behind `cli-context query`, and a surfacing protocol at six moments (session start, task claim, every operator message, every tool touch, DoR decision point, explicit query) plus compaction, with a load-once session ledger, role profiles and a cache-vs-JIT measurement. Reuses the knowledge model of the operator's data-room kit and adds the retrieval it lacks. **All 8 OQs resolved 2026-10-09 via operator rubric:** (1) scope-split two roots; (2) local SQLite RetrievalIndex adapter; (3) inferred-only writes, verifier/human promotion; (4) tiered prefix (controls fixed, path rules conditional, rest JIT); (5) layered eval corpus, golden gate; (6) auto-memory indexed as a trunk in place; (7) data room read-only root, captured facts as protected entries; (8) narrow-by-role triggers widened by evidence. Phases: AISDLC-773 to AISDLC-788. Sign-off 2/4 (Engineering + Operator; Product and Design pending). Trigger: planner design brief, 2026-10-09. |
| 0054 | PR Lifecycle as Event-Driven Dispatch (one state machine from branch pushed to merged) | Approved | Signed Off | 0 | Dominique Legault | [RFC-0054-pr-lifecycle-event-driven-dispatch.md](RFC-0054-pr-lifecycle-event-driven-dispatch.md) | assumes RFC-0012, RFC-0035, RFC-0041, RFC-0042, RFC-0051. All 14 OQs resolved 2026-10-14 (full rubric, see each **Resolution** block): webhook-first event source with a coded poll reconciler (OQ-1, OQ-10 payload is a trigger); executor owns the PR until ready, the state machine from ready to merged (OQ-2); same-head loop guard beside the 847 cap (OQ-3); docs lane for no-task PRs and `reenter` keyed on PR state (OQ-4, OQ-11); `delivered`/`landed` (OQ-5); `landing/` board records, GitHub for facts (OQ-6); `land-prep` runner, executor flips (OQ-7); local only (OQ-8); 823/826/847 are Phase 0, 816/829 amended (OQ-9); rung 2 = RFC-0049 judgment layer by config, `rung:` frontmatter key, report-only budget (OQ-12 to 14). Tasks AISDLC-878 to 885. |
| 0055 | Continuous Agent Evals and the Committed Plan Gate | Approved | Signed Off | 0 | Dominique Legault | [RFC-0055-agent-evals-and-plan-gate.md](RFC-0055-agent-evals-and-plan-gate.md) | assumes RFC-0041, RFC-0042, RFC-0048, RFC-0049, RFC-0050, RFC-0051, RFC-0052, RFC-0053. From the 2026-10-16 gap analysis against Anthropic's AI-native SDLC playbook. Part A: a version-controlled corpus of real executed tasks (`evals/cases/`) with deterministic, judgment-layer and model graders on the DEC-0090 ladder, run nightly and on changes to agent-shaping paths, report-only first. Part B: the developer writes a plan artifact before its first edit, a PreToolUse hook gates other writes until `cli-plan accept` passes the ladder, the plan is committed in the PR and plan-diff drift is recorded in the verdict and RFC-0050 scorecard. **All 8 OQs resolved 2026-11-01 (full rubric, see each `Resolution (2026-11-01, full rubric)` block; lifecycle Draft to Ready for Review, sign-off follows in its own PR):** OQ-1 own `cli-evals` runner on the RFC-0050 replay plumbing, `claude plugin eval` deferred; OQ-2 layered golden (about ten, planner-owned, the only gating cases) plus mined by proposal, quarantine after two unexplained consecutive failures; OQ-3 rungs deterministic, judgment when configured, Sonnet reviewer, planner only on a second reject via the board; OQ-4 report-only until 30 nightly runs with golden flake under 2%, then one class (b) decision gates agent-shaping PRs on a golden flip outside its noise band; OQ-5 `.ai-sdlc/plans/<task-id>.md` committed, added to the three patch-id exclusion lists, Step 11 PR-body summary; OQ-6 `spec.build.planGate` report then enforce by decision after 50 tasks, task worktrees only; OQ-7 proposals in the operator digest from failed verdicts and red main shas, nothing auto-creates; OQ-8 reviewers get a labelled plan section plus code-computed drift, unplanned file a major finding unless justified. Phase tasks (0 to 3) are filed with `cli-file` after sign-off lands. |
| 0056 | Composable Workflow Graph (execute pipeline as a node/edge document) | Signed Off | Signed Off | 0 | Dominique Legault | [RFC-0056-composable-workflow-graph.md](RFC-0056-composable-workflow-graph.md) | assumes RFC-0012, RFC-0050, RFC-0051, RFC-0052, RFC-0054. From the 2026-10-18 workflow graph audit (https://claude.ai/artifact/WDYWRxGSnYUUn7cy8GphWZ). A `kind: Workflow` document (nodes: step, agent, anchor, fanout, human; edges with `when` and declared `loop`; `cap`, `expect`, `frozen`, `anchors`, `budget`) run by a small engine that keeps the next-step one-instruction-per-call contract; default document reproduces today's graph, golden replay test, phases 1-5. Walkthrough 2026-10-20 (full rubric, 5/5 resolved, see the `**Resolution**` blocks in §Open Questions): staged review is a non-gating shadow node with a `sample` knob (the "defect against DEC-0149" premise was wrong; RFC-0052 OQ-2 governs); `when` reuses the `@ai-sdlc/reference` expression grammar with identifier validation; frozen set = code-backed entries plus the fanout join, each citing its enforcer; `workflowDigest` optional v6 envelope field; the operator-dispatch role is retired by RFC-0057 (to be filed), which phase 5 requires. Engineering + Operator signed 2026-10-20; tasks AISDLC-991 to 995. Trigger: operator request, 2026-10-18. |
| 0057 | Retire the operator-dispatch role (deterministic scheduler for tick, sweep and reconcile) | Reserved | Placeholder | — | Dominique Legault | (no file yet) | Reserved by RFC-0056 OQ-5 (2026-10-20): the scheduler runs `tick`, `sweep` and `reconcile`; escalations are board files carrying the failure record, log tail and PR check summary; the planner is the only LLM in the control loop; executors stay sessions (RFC-0041 §4.1). RFC-0056 phase 5 requires it. RFC-0058 OQ-6 states the relation. |
| 0058 | Session Hierarchy on the Claude Code Mods API (retire the tmux keystroke layer) | Signed Off | Signed Off | 0 | Dominique Legault | [RFC-0058-session-hierarchy-on-mods.md](RFC-0058-session-hierarchy-on-mods.md) | assumes RFC-0041, RFC-0042, RFC-0051, RFC-0054, RFC-0056. From the ai-sdlc-io planner's 2026-10-22 Mods report (operator request). One `hierarchy` hooks module in the plugin with three roles; wake by `$.prompt.submit`, clear or compact in-session, rotation by `session.measure`, board events consumed by `session.receive` with no model turn; deletes pane-text idle detection, start tokens, the pid walk, the Stop-hook auto-clear, the `--wait` background hack and idle-backoff; keeps board, briefs, CLI and catalog; sender checks stay a mistake guard (Mods origin is self-asserted). Evidence: 346 of 359 auto-clears "did not come back", 13 keystroke-layer tasks, ~2,600 of 11,957 hierarchy lines. Walkthrough 2026-10-22 (full rubric, 6/6 resolved, see the `**Resolution**` blocks in §Open Questions): rotation clear > compact > relaunch with `$.store` (OQ-1); one role-gated hooks module inside the plugin (OQ-2); tmux as window manager only, sessions separate, headless revisited when upstream teammates leave tmux (OQ-3); user tier default, managed features when present (OQ-4); version floor plus capability probe refusing with a named reason (OQ-5); the model-less dispatch session hosts the RFC-0057 scheduler, phase 2 ships the host (OQ-6). Cross-cutting rule: a Mods gap is reported upstream first, workarounds are interim and cite the issue. Engineering + Operator signed 2026-10-22; tasks AISDLC-1033 to 1037 (phase 0 spike to phase 4 deletion); phase 5 is filed with RFC-0057. Trigger: operator request, 2026-10-22. |
| 0059 | Ephemeral executors, spawn per task and terminate on verdict | Implemented | Implemented | 0 | Dominique Legault | [RFC-0059-ephemeral-executors.md](RFC-0059-ephemeral-executors.md) | requires RFC-0051; assumes RFC-0058. Amends the executor lifecycle of RFC-0051 and RFC-0058: no standing executors; each eligible claim spawns `ai-sdlc-executor-<task-id>` (interactive claude, `AI_SDLC_EXECUTOR_TASK`), dispatch downs it in the tick that records the verdict (turn.complete exit is a fallback, 5-minute sweep), cap = min(`executors.max`, budget pacer allowance). Evidence: idle executors polling at 450k to 966k context used 3,702M of 7,980M weekly tokens (47 percent). Decided by operator rubric 2026-10-23 (4 resolved, 0 unresolved); born Signed Off in one PR; Engineering + Operator signed 2026-10-23; tasks AISDLC-1073 to 1076. |
| 0060 | Open source seams for scheduling LLM workers across machines | Approved | Signed Off | 0  | Dominique Legault | [RFC-0060-distributed-llm-worker-scheduler.md](RFC-0060-distributed-llm-worker-scheduler.md) | assumes RFC-0051, RFC-0059. OQ-1 to OQ-9 answered 2026-12-24 (DEC-0623 to DEC-0631); OQ-10 answered by the operator 2026-12-24 (DEC-0581): no automatic routing to paid API billing. Scope and title narrowed to the open source seams: dispatch board, scheduler hook, optional claim extension. Task AISDLC-461. |
| 0061 | Review verdict as a head-bound gate outside the branch (successor to RFC-0042) | Implemented | Implemented | 0 | Dominique Legault | [RFC-0061-review-verdict-gate-outside-the-branch.md](RFC-0061-review-verdict-gate-outside-the-branch.md) | amends RFC-0042; assumes RFC-0042, RFC-0043, RFC-0046, RFC-0052, RFC-0054. From the 2026-11-03 attestation design review: replaces the v6 in-branch signed envelope with a head-bound verdict record outside the branch feeding `ai-sdlc/pr-ready`. All 8 OQs resolved with the operator 2026-11-03 (full rubric): error-resistant trust claim with hook fence and upgrade trigger (OQ-8); `refs/ai-sdlc/verdicts/<headSha>` pushed atomically by Step 11, CI posts the result (OQ-1); clean-replay tree rule run by the gate, replacing patch-id (OQ-2); hard v6 cut with `cli-attestation verify` and `ai-sdlc/attestation` names kept (OQ-3); leaves in the verdict ref, catch ledger derived from status reason codes (OQ-4); merge-queue rule decided, built later (OQ-5); tier derived once at Step 8 (OQ-6); untrusted PRs via artifact plus trusted `workflow_run` writer (OQ-7). Signed Off 2026-11-03 (Engineering, Operator); phase tasks filed after landing. |
| 0062 | Algorithm improvement directions, wire what exists, then calibrate, then learn | Signed Off | Signed Off | 0 | Dominique Legault | [RFC-0062-algorithm-improvement-directions.md](RFC-0062-algorithm-improvement-directions.md) | assumes RFC-0005, RFC-0008, RFC-0010, RFC-0014, RFC-0016, RFC-0019, RFC-0050, RFC-0051, RFC-0056, RFC-0060, RFC-0061; requires RFC-0014, RFC-0035. From the external review "AI-SDLC Algorithm Improvement Directions" (2026-11-06), every code claim verified against main by four read-only audits; twenty corrections recorded. Three phases (wire, calibrate, learn) behind shadow mode with a 200-labelled-outcomes gate before Phase 3. All 6 OQs resolved 2026-11-06 by operator walkthrough (decision rubric; DEC-0385 to DEC-0390): OQ-1 delete the RFC-0010 §14 modules, budget-pressure priority floor in the pacer; OQ-2 RFC-0014 settled on `max`, live rank = bucket then critical path (Design Details tuple normative); OQ-3 labels from implicit outcomes plus review approval with the scheduler rank logged as propensity, no explicit label step; OQ-4 one audit-entry schema, JCS, cross-SDK fixture as a Phase 1 task; OQ-5 single-host packing behind a `fits` seam, RFC-0060 OQ-3/4/5 named for the successor; OQ-6 bounded native consistency check, no Z3. Phase 1 tasks AISDLC-1208 to AISDLC-1215. |
| 0063 | Flow KPIs with accountable owners instead of hard workflow limits | Implemented | Implemented | 0 | Dominique Legault | [RFC-0063-flow-kpis-and-agent-accountability.md](RFC-0063-flow-kpis-and-agent-accountability.md) | assumes RFC-0033, RFC-0049, RFC-0050, RFC-0051, RFC-0054, RFC-0058. From the operator direction of 2026-12-04 after DEC-0467 deleted the open-PR limit and park: replace hard limits with flow KPIs computed from GitHub (time to land, open task PRs, landing ratio, rework rounds, time blocked, closed-unmerged), committed targets, an owner per KPI (operator-dispatch, which regains a model per DEC-0469) and one breach episode per excursion with cause, mitigations and recovery time. Signed Off (Engineering + Operator) 2026-12-07 with all six OQs resolved by operator walkthrough through the rubric: OQ-1 the dispatch model wakes on a breach episode (and once more if unacknowledged), may only reorder repairs and re-run a failed check once alone, stays sonnet; OQ-2 targets seeded once from the last 30 days at twice measured values, then changed only by committed edit; OQ-3 dispatch never pauses, the planner may set the board hold on request; OQ-4 each checkout computes from GitHub, episodes are shared decision records with a duplicate-close rule; OQ-5 a `status` line and a KPI-episodes digest section; OQ-6 breach = time to land, open task PRs or oldest age over target, or landing ratio below 1.0. Trigger: operator request, 2026-12-04. |
| 0064 | Workflow gap watchdog, a fallback that does not run inside what it watches | Signed Off | Signed Off | 0 | Dominique Legault | [RFC-0064-workflow-gap-watchdog.md](RFC-0064-workflow-gap-watchdog.md) | assumes RFC-0051, RFC-0054, RFC-0058, RFC-0059. From the operator direction of 2026-12-06 after a dispatch stall of about 68 hours: each safety net ran inside the component it was meant to catch. Proposes a declared hand-off table, a watchdog outside the tick and host, repair / pushed report / re-raised escalation outcomes, a channel above the planner, a planner loop on the watchdog report, and a scheduled `restart --all` as a stopgap. Defects filed separately (AISDLC-1507, AISDLC-1514 to AISDLC-1519). Signed Off (Engineering + Operator) 2026-12-06 with all six OQs resolved by operator walkthrough through the rubric: OQ-1 own launchd job per repository every 30 seconds; OQ-2 a closed catalogue of four repairs, restarts on a bad liveness signal and a daily `restart --all` stopgap, kept separate from the RFC-0063 mitigation list, the requeue repair pausing under a board hold; OQ-3 desktop notification always plus a chat webhook when configured; OQ-4 a limit per row set by rule, the restart at 05:00 local, and `pr-hold --until` for a PR expected to wait; OQ-5 the planner loop driven by the watchdog report, superseding DEC-0401 on acceptance; OQ-6 one watchdog per repository. Phase tasks from AISDLC-1523. Number 0063 is taken by the flow-KPI draft in PR #3299. |
| 0065 | Native tracker-issue execution on the dispatch board | Approved | Signed Off | 0 | Dominique Legault | [RFC-0065-native-tracker-issue-execution.md](RFC-0065-native-tracker-issue-execution.md) | assumes RFC-0003, RFC-0011, RFC-0041, RFC-0048, RFC-0051, RFC-0060. From the operator's go of 2026-12-12 and the enterprise decision DEC-0103 (enterprise RFC-0001 OQ-R4-1): upstream runs tracker issues natively. Proposes a typed work-item reference, one source adapter contract with GitHub Issues, Jira and Linear implementations, a specification snapshot in the task branch, a fail-closed trust gate per source, and board support for a work item with no backlog file. The enterprise task ENT-3 claims only from Backlog.md tenants until this lands. **Ready for Review 2026-12-13, signed by Engineering + Operator + Security (Product pending):** the operator answered all nine Open Questions (DEC-0495 to DEC-0503): `source:key` with board id `SOURCE-KEY` (OQ-1); a new narrow contract in `pipeline-cli` wrapping the reference adapters (OQ-2); contract and GitHub Issues, Jira and Linear adapters open source (OQ-3); one redacted snapshot file per item on `main` (OQ-4); a list of permitted tracker accounts per source read from `main` (OQ-5); agent merge of tracker work per source, default never (OQ-6, tagged a weakening); landed means the snapshot is on `main`, write-back is comments only (OQ-7); an "Acceptance criteria" checklist is required, dependencies from the brief (OQ-8); brief, scheduler hook or direct `execute`, token in an environment variable (OQ-9). OQ-1, OQ-3, OQ-7 and OQ-8 are provisional until the Product owner reviews them. |
| 0066 | Local control service and desktop app, one graphical control pane over the session hierarchy | Signed Off | Signed Off | 0 | Dominique Legault | [RFC-0066-local-control-service-and-desktop-app.md](RFC-0066-local-control-service-and-desktop-app.md) | assumes RFC-0035, RFC-0051, RFC-0053, RFC-0058, RFC-0064. From the operator direction of 2026-12-12: a desktop app, and later a mobile app, as the control pane of ai-sdlc across several projects. Proposes read-only library seams with bounded results, one local service per machine with a typed API and an event stream, and a desktop client with a closed set of write actions. Operator direction recorded: build our own (no fork of t3code), the desktop app is open source, the mobile relay is enterprise (enterprise means collaborative across a team, or server-side resources that cost money). The web dashboard RFC promised when the terminal UI of RFC-0023 was retired (AISDLC-891). Ready for Review 2026-12-12 with all eight OQs resolved by the planner (DEC-0478 to DEC-0485); the operator re-walked all eight on 2026-12-13, changed three and confirmed five: OQ-1 the shell is Tauri and the first version has no plain-browser client (DEC-0490, overrules DEC-0478); OQ-2 one service per machine as an operating-system job installed by an explicit command (DEC-0479, confirmed); OQ-3 WebSocket RPC with one typed contract, the desktop app reads the token file (DEC-0491, overrules DEC-0480); OQ-4 an interactive terminal inside the app, terminal input in the closed write set (DEC-0492, overrules DEC-0481); OQ-5 a closed set of write actions with the CLI's evidence check kept and a hook rule against executor calls (DEC-0482, confirmed); OQ-6 the terminal UI and `dashboard/` deleted, each behind its precondition (DEC-0483, confirmed); OQ-7 nothing for a relay in the open-source service (DEC-0484, confirmed); OQ-8 the existing sender stays the only source of operating-system notices (DEC-0485, confirmed). The five confirmations are DEC-0493. Operator direction recorded as DEC-0486, DEC-0488 and DEC-0487. Open and the operator's: the signing account a signed Tauri build needs. Signed Off (Engineering + Operator) 2026-12-13; Product and Design pending. |
| 0069 | Memory lifecycle and the nightly dream, clean up, archive and a reviewed nightly pass over both memory folders | Draft | Draft | 0 | Dominique Legault | [RFC-0069-memory-lifecycle-nightly-dream.md](RFC-0069-memory-lifecycle-nightly-dream.md) | assumes RFC-0051, RFC-0053, RFC-0064, RFC-0066, RFC-0070. Drafted 2026-12-15 and filed 2026-12-30. OQ-2 to OQ-6 answered (DEC-0512 to DEC-0516); OQ-1, the models and a limit of 300,000 tokens a night, answered by the operator 2026-12-31 (DEC-0790). |
| 0070 | One home per fact; the knowledge store is the business ontology and every other context layer is read where it lives | Approved | Signed Off | 0 | Dominique Legault | [RFC-0070-one-home-per-fact-knowledge-store-is-the-business-ontology.md](RFC-0070-one-home-per-fact-knowledge-store-is-the-business-ontology.md) | assumes RFC-0053, RFC-0066; amends RFC-0053. From the operator direction of 2026-12-15: one source of truth per fact; agents pull context just in time; the knowledge store holds only the business's domain ontology (processes, products, systems) with a vocabulary grown at run time (DEC-0474); every other layer (decision catalog, RFCs, tasks, CLAUDE.md and rules, memory, tool descriptions, code) is read where it lives through read adapters; the 486 decision copies and 10 rule copies are removed once the adapters land; a CI check refuses copies. OQ-1, OQ-2, OQ-3 and OQ-5 answered 2026-12-24 (DEC-0632 to DEC-0635). OQ-4 (personal data) answered by the operator 2026-12-24 (DEC-0582), provisional until a privacy lawyer reviews it: named people only at protected scope on a store that can erase. |
| 0071 | Local-first observability for every ai-sdlc process, one trace per task run | Signed Off | Signed Off | 0 | Dominique Legault | [RFC-0071-local-first-observability.md](RFC-0071-local-first-observability.md) | assumes RFC-0024, RFC-0051, RFC-0063, RFC-0064, RFC-0066; amends RFC-0024 OQ-6 and OQ-9 (phase 5b). From the operator direction of 2026-12-20: one log shape per machine, one trace id per task run, a sign of life from the control service, and a `cli-logs` timeline. OQ-1 to OQ-4, OQ-6 and OQ-7 answered by the planner (DEC-0574 to DEC-0579); OQ-5 by the operator (crash reports stay local). Signed Off (Engineering + Operator) 2026-12-23. |
| 0072 | Run history, one permanent record per agent run with a readable transcript | Approved | Signed Off | 0 | Dominique Legault | [RFC-0072-agent-run-history.md](RFC-0072-agent-run-history.md) | assumes RFC-0050, RFC-0051, RFC-0059, RFC-0066, RFC-0071. From the operator direction of 2026-12-27: join each task attempt to its sessions and subagents by code, read transcripts redacted and paged, and show them in a Runs view that takes over the Logs screen of AISDLC-1695.1. |
| 0073 | Extensions manager, see and change what every agent session loads from the desktop app | Approved | Signed Off | 0 | Dominique Legault | [RFC-0073-extensions-manager.md](RFC-0073-extensions-manager.md) | requires RFC-0066; amends RFC-0066 (Non-Goals, OQ-5). From the operator direction of 2026-12-28: one list of plugins, agents, skills, commands, hooks, rules and MCP servers; project files change through a held draft pull request (DEC-0704), user files are saved at once with the old version kept, plugin files are read-only, and only a person may use the writes. |
| 0074 | Codex CLI port, run the plugin and one task end to end in Codex | Approved | Signed Off | 0 | Dominique Legault | [RFC-0074-codex-cli-port.md](RFC-0074-codex-cli-port.md) | assumes RFC-0010, RFC-0012, RFC-0051, RFC-0058, RFC-0061. From the operator direction of 2026-12-28: the first delivery is the plugin with its guards, then one task to a pull request; the hierarchy sessions come later; a run without active guards does not start. |

**Next available number:** RFC-0075.

> **Historical note (RFC-0003 collision):** Two different proposals (`-infrastructure-adapters` and `-product-first-implementation-strategy`) were both numbered 0003. AISDLC-109 resolved the collision by renumbering the product-strategy RFC to RFC-0013; RFC-0003 now refers unambiguously to the infrastructure-adapters RFC. Numbers are NOT recycled — slot collisions are confusing, so withdrawn entries keep their row in the registry.

## Open-question count record (AISDLC-1580)

`spec/rfcs/open-question-counts.json` maps each RFC file with at least one unresolved Open Question to its count. **A walkthrough that resolves (or adds) Open Questions updates this file in the same PR**, so the docs lane accepts it. `pnpm rfc:check` fails, naming the RFC file and both counts, when the file and the RFCs disagree. Regenerate it with `node scripts/check-rfc-oq-counts.mjs --print > spec/rfcs/open-question-counts.json` after `pnpm build`.

## Open Questions Inventory

> **Audited:** 2026-05-13 (manual). Until [RFC-0035](RFC-0035-decision-catalog-operator-routing.md) ships the Decision Catalog, this section is regenerated by hand when meaningful RFC churn happens. Source-of-truth for each OQ is the body of the linked RFC; titles below are summarized.
>
> **Totals:** 31 active RFCs audited (excluding template + reservation-only entries). **~54 unresolved OQs**, **~176 resolved** (RFC-0054 walkthrough 2026-10-14: 14 resolved, Draft to Signed Off, see registry row). RFC-0029 has no OQ section by design (vision doc; positions stated). 2026-05-13 retrofit closed 15 OQs across RFC-0002 / RFC-0003 / RFC-0004 / RFC-0005 / RFC-0013 against shipped implementation; 2026-05-15 operator walkthrough closed all 12 in RFC-0024 AND all 14 in RFC-0035 AND all 10 in RFC-0025; 2026-05-16 operator walkthrough closed all 5 in RFC-0031 (audit-affirmed; lifecycle stays Implemented) AND all 7 in RFC-0022 AND all 12 in RFC-0036 AND all 7 in RFC-0019 AND all 5 in RFC-0030 (lifecycles promoted Draft → Ready for Review). **2026-05-21 RFC-0019 re-walkthrough with full rigor rubric** (problem statement → industry research → 3-4 options with tradeoffs → recommendation + counter-argument per OQ) — replaces 2026-05-16 first-pass shallow resolutions ("skims over questions and recommends authors' recommendations"); OQ counts unchanged (was already 0 unresolved) but resolution rigor substantially improved with refinements on every OQ (see RFC-0019 registry row). **2026-05-26 RFC-0030 re-walkthrough with same full rigor rubric** — replaces 2026-05-16 first-pass shallow resolutions; OQ counts unchanged (was already 0 unresolved) but every OQ refined with substantive specification (v1 adapter scope, language detection mechanism, per-stage residency enforcement, manual-entry anti-gaming, z-score flooding detection); follow-up implementation refinements land via AISDLC-430..434 on top of already-shipped Phase 1-6 substrate (see RFC-0030 registry row). **2026-05-27 RFC-0028 OQ walkthrough with full rigor rubric** — all 4 §7 OQs resolved (lifecycle Draft → Ready for Review). Resolutions: field-level `identityClass` canonical taxonomy + canonical pairing of structural / statistical drift detection + normative centroid-slot preservation + light RFC-0009 cross-refs in §5.2 and §7.2. Implementation phase tasks AISDLC-452..456 filed. Closes 4 of the remaining unresolved OQs. **2026-05-28 RFC-0018 OQ walkthrough with full rigor rubric** — all 10 §10 OQs resolved (lifecycle Draft → Ready for Review). Resolutions: per-org configurable journey count + state cardinality limits; schema-enforced flat (no sub-journeys); closed completion-criteria enum + future CEL pre-recommendation; operator-supplied MetricSnapshot + future MetricsAdapter trajectory; graduated Eρ₅ accessibility cadence degradation; additive WCAG enum + WCAG 3.0 forward-compat; AST scan from v1 reusing RFC-0009 §13 Rule #1 infrastructure; cross-soul journey limitation + concrete per-soul-with-handoff workaround; 4th rule in same §13 engine + concrete `Tessellation§13RuleRegistry.register` registration mechanism. Implementation phase tasks AISDLC-465..470 filed. Closes 10 of the remaining unresolved OQs. **2026-05-28 RFC-0042 retrospective OQ walkthrough** — five additional OQs (OQ-8..OQ-12) documented post-hoc capturing design decisions that emerged during implementation (per-patch-id leaf storage + merge=binary driver + head-binding relaxations + exclusion-list symmetry invariant + CI per-patch-id staging). RFC was already Implemented; no new phase tasks filed (exempt per the rfc-oq-walkthrough skill). Existing implementer task references (AISDLC-419, 421, 422, 445, 448) cited in each Resolution block. Documentation-discipline pass, not new design work. **2026-06-02 RFC-0043 OQ walkthrough with full rigor rubric** — all 6 §Open Questions resolved (lifecycle Draft → Ready for Review). Resolutions: static `trusted-reviewers.yaml` ONLY + drift-detection workflow (OQ-1); CI default + local opt-in (OQ-2 — operator explicitly distinguished untrusted-PR cost surface from internal-dogfood AISDLC-353 strategy); configurable resource limits + hard-abort + G0 Decision (OQ-3); operator-key Merkle ONLY for v1 + future Decision auto-promote on ≥2 adopter requests (OQ-4 — RFC-0042 §8 Sigstore deferral preserved); Docker default + RFC-0022 regime override + Kata/gVisor/MicroVM opt-in (OQ-5); current allowlist + explicit boundary principle + Decision-Catalog request hook (OQ-6). Implementation phase tasks AISDLC-497..502 filed. Closes 6 of the remaining unresolved OQs. RFC-0036 introduced **cross-cutting catalog-routing framing** via RFC-0035 G0 non-blocking contract (added to RFC-0035 in PR #496) — every operator-impacting OQ resolution routes through the Decision Catalog with auto-resolution OR timeboxed default-on-silence; pipeline never halts. RFC-0019 resolution unblocks RFC-0009 Phase 4.2 Eτ rule #2 (embedding-distance drift detection). RFC-0024 was prematurely flipped to `Implemented` by AISDLC-269 against 2026-05-13 first-pass resolutions; the 2026-05-15 walkthrough revised 7/12 OQs and rolled the lifecycle back to `Ready for Review` pending the RFC-0024 Refit (AISDLC-320 / 321 + 275-278). **2026-10-09 RFC-0053 OQ walkthrough with the full rubric** — all 8 OQs resolved (OQ-1..3 earlier the same day, OQ-4..8 in a second sitting); Engineering + Operator signed and lifecycle promoted Draft → Signed Off; phase tasks AISDLC-773..788 filed. Remaining residuals documented in *Design locked* below. RFC-0056 walkthrough 2026-10-20: 5 resolved (5 to 0), Draft to Signed Off, see registry row. RFC-0058 walkthrough 2026-10-22: 6 resolved (6 to 0), Draft to Signed Off, tasks AISDLC-1033 to 1037, see registry row. RFC-0055 walkthrough 2026-11-01: 8 resolved (8 to 0), Draft to Ready for Review (sign-off PR to follow), see registry row.

### Active design walkthroughs (Draft lifecycle, OQs pending resolution)

These RFCs need operator / owner decisions before they can promote to Ready for Review.

**RFC-0017 — In-Soul Variant Pattern** (8 OQs; first 5)
- Maximum variants per Soul
- Nested variants
- Variant lifecycle (deprecation, removal)
- Cross-variant scoring rule precedence
- `designOverrides` extensibility

**RFC-0018 — In-Soul Journey Pattern** — *moved to Awaiting lifecycle promotion (10/10 OQs resolved 2026-05-28 with full rigor rubric)*

**RFC-0019 — Embedding Provider Adapter** (7 OQs; first 5)
- Vector storage backend for v1 (JSONL vs sqlite)
- Stale-vector policy default (lazy-re-embed vs fail-loud)
- Cross-provider compatibility (explicit no-op vs auto-migrate)
- Embedding provider deprecation grace period
- Where in pipeline-cli vs orchestrator the framework lives

**RFC-0022 — Compliance Posture + Audit Surface** (7 OQs; first 5)
- Regime → controls mapping location
- Operator override audit trail
- Source of truth for control mappings
- Audit export format (single tar vs per-kind directory)
- Real-time compliance monitoring vs on-demand export

**RFC-0024 — Emergent Issue Capture + Triage** — *moved to Awaiting lifecycle promotion (12/12 OQs resolved 2026-05-15)*

**RFC-0025 — Framework Quality Monitoring** (10 OQs; first 5) — *substrate partially shipped (2026-05-13)*
- Default classification when ambiguous
- Severity weight tuning surface
- Recurrence detection window
- Framework-bug attribution to module owners
- Adopter telemetry opt-in

> *Partial impl:* `tui/analytics/quality-reader.ts` reads `_quality/captures.jsonl` and computes the §8 reliability trend; `orchestrator/playbook/handlers/` ships 9 failure-mode handlers. Pending: `cli-quality-corpus aggregate`, auto `triage: framework-bug` routing, severity rubric.

**RFC-0028 — Engineering-Axis Substrate Enforcement** — *moved to Awaiting lifecycle promotion (4/4 OQs resolved 2026-05-27 with full rigor rubric)*
- `identityClass: core | evolving` at substrate-field level (§7.1)
- Structural-vs-statistical drift pairing (§7.2)
- Centroid computation slot (§7.3)
- Cross-reference path back to RFC-0009 §7.2 (§7.4)

**RFC-0030 — Signal Ingestion Pipeline** (5 OQs)
- Adapter authentication / credential management (§13.1)
- Multi-language signal processing (§13.2)
- Privacy / customer-data residency (§13.3)
- Manual signal entry (§13.4)
- Adversarial signal injection (§13.5)

**RFC-0031 — Calibration-Driven DID Revision** — *Implemented (AISDLC-271)*. All 5 OQs resolved normatively in §12; no open questions remain.

**RFC-0032 — Cost-Governance Seam** (5 OQs)
- Executive layer identity (§10.1)
- Multi-shard burst contention (§10.2)
- Auto-approve thresholds (§10.3)
- Burst-rejection learnings (§10.4)
- Per-pillar cost-veto (§10.5)

**RFC-0033 — Governance Reporting Layer** — *moved to Awaiting lifecycle promotion (5/5 OQs answered 2026-12-24, provisional until Product confirms)*

**RFC-0036 — Spec-Kit Bridge and Adopter Spec-Authoring Surface** (12 OQs; first 5)
- Seam artifact granularity
- `specRef` drift semantics
- DoR strictness at import
- Adopter RFC storage convention
- RFC template variants

### Awaiting lifecycle promotion (0 OQs; sign-off mechanics only)

OQs are resolved; what remains is per-owner sign-off ceremony, not new design work.

- **RFC-0009** Tessellated Design Intent — Lifecycle: Implemented. v3.4 resolves all 13 OQs.
- **RFC-0016** Estimation Calibration (T-Shirt Sizes) — Lifecycle: Implemented. All 8 OQs resolved via operator walkthrough 2026-05-03.
- **RFC-0024** Emergent Issue Capture + Triage — Lifecycle: Implemented. All 12 OQs resolved via operator walkthrough; §15.1 codifies timebox + default-on-silence convention with per-org configurability. Substrate partially shipped (`detector.ts` + `corpus/aggregate.ts`); authoring CLI + triage flow tracked in AISDLC-269.
- **RFC-0035** Decision Catalog and Operator Decision Routing — Lifecycle: Implemented. All 14 OQs resolved via operator walkthrough; §15.1 codifies the 8 normative design patterns (event-sourcing, clean Task/Decision separation, auto-apply with override window, shared LLM classifier corpus, composition over duplication, per-org configurability, fatigue-aware non-blocking, deterministic-first ladder). Implementation per §14 plan; design contract is the substrate every future operator-decision-pending subsystem composes against.
- **RFC-0055** Continuous Agent Evals and the Committed Plan Gate — Lifecycle: Ready for Review (promoted 2026-11-01). All 8 OQs resolved via operator walkthrough with the full rubric after a substrate survey; Engineering + Operator sign-off follows in its own PR, then phase tasks 0 to 3.
- **RFC-0027** Design Coherence Drift Detection — Lifecycle: Draft. All 10 OQs answered 2026-12-24 (DEC-0595 to DEC-0604), provisional until the domain owners confirm.
- **RFC-0033** Governance Reporting Layer — Lifecycle: Draft. All 5 OQs answered 2026-12-24 (DEC-0610 to DEC-0614), provisional until Product confirms.

### Design locked (residual OQs are implementation refinements)

These RFCs are Signed Off or Implemented. Remaining OQs are implementation-tier questions; they do not affect downstream RFCs' design contracts.

- **RFC-0002** Pipeline Orchestration Policy — Lifecycle: Implemented (retrofit 2026-05-13). 1 residual: OQ-3 `onTimeout: escalate` runtime not wired — the schema enum lands but `ApprovalWorkflow` has no timeout reconciler; RFC-0015's PR-labeling is the de-facto escalation path.
- **RFC-0003** Infrastructure Provider Adapters — Lifecycle: Implemented (retrofit 2026-05-13). All 3 OQs resolved as "stay simple" (no transactions, no ack, no versioning); design closed. RFC-0010 §13 `HarnessAdapter` is orthogonal, not superseding.
- **RFC-0004** Cost Governance and Attribution — Lifecycle: Implemented (retrofit 2026-05-13). 3 deferred OQs: OQ-1 humanReviewCost compute, OQ-2 cross-provider normalization, OQ-5 infrastructure cost allocation — all revisitable when a concrete consumer materializes. RFC-0032 (Draft) extends, does NOT supersede.
- **RFC-0005** Product Priority Algorithm — Lifecycle: Signed Off (retrofit 2026-05-13). Admission subset wired (`orchestrator/src/admission-composite.ts`, `sa-scoring/`); full runtime composite deferred to PPA v1.1 per RFC-0008 §17. 2 deferred OQs: OQ-2 lifecycle weights for non-Eρ₄ dimensions, OQ-5 calibration data retention.
- **RFC-0013** AI-SDLC Orchestrator Product Strategy — Lifecycle: Implemented (retrofit 2026-05-13). `@ai-sdlc/orchestrator` v0.10.0 ships the strategy. All 3 OQs resolved: OQ-1 license = Apache-2.0 (CHARTER.md CNCF alignment); OQ-2 per-pipeline cost attribution shipped (`CostTracker` + `cost_ledger` + `CostGovernancePlugin`); OQ-3 AAIF moot (project targets CNCF Sandbox, not AAIF).
- **RFC-0006** Design System Governance — Lifecycle: Implemented. 1 partial OQ (Q7 autonomy-threshold tooling decision); design locked.
- **RFC-0007** Figma Make Pipeline Integration — Lifecycle: Signed Off. 5 OQs framed as "must be resolved before advancing from draft," but RFC is Signed Off; treat as implementation-refinement queue.
- **RFC-0011** DoR Gate — Lifecycle: Implemented (lifecycle audit 2026-05-13 promoted Signed Off → Implemented). AISDLC-115 umbrella + all 9 phases 115.1–115.9 shipped; `evaluationMode: enforce` live in dogfood. All 10 OQs resolved (Q10 on 2026-12-28, DEC-0718).
- **RFC-0012** Two-Tier Pipeline Architecture — Lifecycle: Implemented (lifecycle audit 2026-05-13 promoted Signed Off → Implemented per operator confirmation). pipeline-cli is the production runtime substrate; phase tasks AISDLC-100.{1,2,3,5,6,7,8} + Codex adaptation 202.{1-4} shipped. Umbrella-task close-out lost in re-org but the two-tier contract runs every `/ai-sdlc execute` today. 4 implementation-tier residuals (subagent invocation discovery, per-tenant spawner config, integration testing without quota burn, plugin install path).
- **RFC-0014** Dependency Graph Composition — Lifecycle: Implemented (lifecycle audit 2026-05-13 promoted Draft → Implemented). AISDLC-167 umbrella + all 5 phases 167.1–167.5 shipped; `AI_SDLC_DEPS_COMPOSITION` flag stays opt-in per operator decision 2026-05-10.
- **RFC-0015** Autonomous Pipeline Orchestrator — Lifecycle: Signed Off (lifecycle audit 2026-05-13 promoted Ready for Review → Signed Off). AISDLC-169 umbrella + all 5 phases 169.1–169.5 shipped behind `AI_SDLC_AUTONOMOUS_ORCHESTRATOR=experimental`. Flag default-on promotion gated on AISDLC-253 fixture-leak fix + fresh corpus, not on implementation gap.
- **RFC-0023** Operator TUI — Lifecycle: Implemented (lifecycle audit 2026-05-13 promoted Ready for Review → Signed Off). AISDLC-178 umbrella + all 7 phases 178.1–178.7 + extension 178.4.1 shipped.

## Critical Path to RFC-0035 (Decision Catalog)

This section computes the dependency chain that must be design-stable for **RFC-0035 (Decision Catalog and Operator Decision Routing)** to ship. Source: `requires:` frontmatter edges, traced transitively. Two milestones are distinct:

1. **Sign-off-ready** — RFC-0035's direct dependencies are Signed Off (or Ready for Review with no open design questions) so the contract surface is stable. This is the near-term milestone the operator burns OQs to reach.
2. **Implementation-ready** — the dependent infrastructure (DoR Gate, dep graph, TUI, emergent-capture) is shipped to a degree that RFC-0035's Phase 1-11 implementation plan can land. This follows sign-off and is driven by milestone tracking, not OQ debt.

### Dependency graph

```mermaid
graph BT
    %% Critical-path graph rooted at RFC-0035 (Decision Catalog)
    %% Edge direction: child requires parent (bottom-up)
    %% Color: green = design locked, blue = signed off, yellow = ready for review / 0 OQs draft, red = OQs open, bold = target

    RFC0002["RFC-0002<br/>Pipeline Orch.<br/>Implemented"]
    RFC0004["RFC-0004<br/>Cost Gov.<br/>Implemented (3 deferred)"]
    RFC0005["RFC-0005<br/>PPA<br/>Signed Off (2 deferred)"]
    RFC0006["RFC-0006<br/>Design Sys.<br/>Implemented"]
    RFC0008["RFC-0008<br/>PPA Triad<br/>Implemented"]
    RFC0009["RFC-0009<br/>TDID<br/>Ready for Review / 0 OQs"]
    RFC0010["RFC-0010<br/>Parallel Exec<br/>Implemented"]
    RFC0011["RFC-0011<br/>DoR Gate<br/>Implemented"]
    RFC0012["RFC-0012<br/>2-Tier Pipeline<br/>Implemented"]
    RFC0014["RFC-0014<br/>Dep Graph<br/>Implemented"]
    RFC0015["RFC-0015<br/>Auto Orchestrator<br/>Signed Off"]
    RFC0023["RFC-0023<br/>Operator TUI<br/>Signed Off"]
    RFC0024["RFC-0024<br/>Emergent Capture<br/>Ready for Review / 0 OQs"]
    RFC0029["RFC-0029<br/>Product Pillar<br/>Draft / no OQ section"]
    RFC0035["RFC-0035<br/>Decision Catalog<br/>Ready for Review / 0 OQs"]

    RFC0002 --> RFC0006
    RFC0004 --> RFC0006
    RFC0006 --> RFC0008
    RFC0002 --> RFC0010
    RFC0008 --> RFC0010
    RFC0010 --> RFC0015
    RFC0011 --> RFC0015
    RFC0012 --> RFC0015
    RFC0014 --> RFC0015
    RFC0014 --> RFC0023
    RFC0015 --> RFC0023
    RFC0011 --> RFC0024
    RFC0015 --> RFC0024
    RFC0005 --> RFC0029
    RFC0008 --> RFC0029
    RFC0009 --> RFC0029
    RFC0011 --> RFC0035
    RFC0023 --> RFC0035
    RFC0024 --> RFC0035
    RFC0029 --> RFC0035

    classDef implemented fill:#d4edda,stroke:#155724,color:#155724
    classDef signedOff fill:#d1ecf1,stroke:#0c5460,color:#0c5460
    classDef readyOrZero fill:#fff3cd,stroke:#856404,color:#856404
    classDef draftOpen fill:#f8d7da,stroke:#721c24,color:#721c24
    classDef target fill:#cce5ff,stroke:#004085,color:#004085,stroke-width:3px

    class RFC0002,RFC0004,RFC0006,RFC0008,RFC0010,RFC0011,RFC0012,RFC0014 implemented
    class RFC0005,RFC0015,RFC0023 signedOff
    class RFC0009,RFC0024 readyOrZero
    class RFC0029 draftOpen
    class RFC0035 target
```

### Critical-path status table

The rows are listed in dependency order (ancestors first). The **Blocks RFC-0035?** column reports whether the RFC's current state blocks RFC-0035's near-term sign-off.

| RFC | Title | Lifecycle | Unresolved OQs | Blocks RFC-0035 sign-off? | Recommended next action |
|---|---|---|---|---|---|
| RFC-0008 | PPA Triad | Implemented | 0 | No | — |
| RFC-0009 | Tessellated Design Intent | Implemented | 0 | No (transitive only) | — |
| RFC-0011 | DoR Gate | Implemented | 0 | No | Q10 resolved by DEC-0718; Sonnet cost estimate unmeasured |
| RFC-0023 | Operator TUI | Implemented | 0 | No (direct dep, design locked) | Implementation phases 178.1–178.7 shipped; flag promotion follows opt-in pattern |
| RFC-0024 | Emergent Issue Capture | Implemented | 0 | No (direct dep, design locked) | All 12 OQs resolved 2026-05-15; shipped |
| RFC-0029 | Product Pillar | Draft | — (no OQ section) | Yes — direct dep | Promote to Signed Off (Product sign-off; vision doc, no OQ walkthrough needed) |
| RFC-0035 | Decision Catalog | Implemented | 0 | (target — design locked) | All 14 OQs resolved 2026-05-15; shipped |

### Action sequence (near-term decision burn)

The bulk of operator decision time before RFC-0035 sign-off is concentrated in two RFCs:

1. **RFC-0024 walkthrough** — 12 OQs. RFC-0035's `source: emergent-finding` feeder behavior depends on RFC-0024's capture / triage contract. Resolve first because RFC-0035 OQs (e.g. OQ-5 cross-source dedup, OQ-7 catalog vs projection) read out of RFC-0024's resolution.
2. **RFC-0035 walkthrough** — 14 OQs. Resolve after RFC-0024 lands so design coherence is preserved.

**Parallel sign-off ceremonies (no new design work):**

- RFC-0023 → Signed Off (Engineering + Operator + Product sign on §15 Resolved questions)
- RFC-0029 → Signed Off (Product sign-off; vision doc has no OQ surface)
- RFC-0009 → Signed Off (Alex's v3.4 Product sign-off)

**Total operator decision-burn for RFC-0035 sign-off: 0 OQs.** All 14 RFC-0035 OQs resolved 2026-05-15 via operator walkthrough; RFC-0024 also at Ready for Review (12/12 OQs resolved). Critical path is now per-owner sign-off only — no remaining design decisions block RFC-0035.

### What this section becomes once RFC-0035 ships

Once the Decision Catalog ships, this manually-curated section is replaced by a `cli-decisions critical-path --target RFC-0035` query that traverses the live catalog and the registry's `requires:` edges automatically. The Mermaid graph above is a snapshot — the live tool will regenerate it per-target on demand and reflect override events, deferred decisions, and capacity-aware prioritization (§7 of RFC-0035). For now, regenerate this section by hand when:

- A critical-path RFC's lifecycle changes (Draft → Ready for Review → Signed Off → Implemented)
- A critical-path RFC's OQs are resolved or new ones are added
- RFC-0035's `requires:` edges change

---

**2026-08-13 — RFC-0006 OQ walkthrough (OQ-7, OQ-8).** Both remaining open questions closed with the full rigor
rubric (problem statement → industry research → 3-4 options with tradeoffs → recommendation + counter-argument,
one AskUserQuestion per OQ). OQ count 1 → 0; lifecycle unchanged (already `Implemented`). Two substantive gaps
surfaced that a shallow resolution would have missed: (a) the six `DesignMetrics` that any autonomy-threshold
calibrator must consume are implemented and unit-tested but exported and imported by nothing, so building the
calibrator first would have shipped a second dead module — the work is now scheduled behind that wiring;
(b) RFC-0006 contained zero references to the Design Intent Document, RFC-0008 §4, or RFC-0009, leaving a reader
of the governing design-system RFC with no path to the artifact resolving its own OQ-8 — the documentation form
of the very divergence that OQ predicted. See the RFC-0006 registry row above and the `Resolution (2026-08-13,
full rubric)` markers in §18 of the RFC body. Clearing the gate additionally required three
non-substantive corrections (no new decisions): OQ-3 had no machine-readable marker despite its escalation target
RFC-0007 having shipped `Final`; OQ-6's `**Resolved.**` marker is period-terminated, which the upstream-OQ parser
does not match (it requires `:` or whitespace) — a blind spot isolated to this RFC, 1 occurrence repo-wide; and §9.5
still called RFC-0007 "not yet written". **Net effect: tasks citing RFC-0006 no longer need a `blocked.reason`
override**, verified by filing AISDLC-553 without one and watching the DoR gate pass.

**2026-09-30 — RFC-0049 drafted and walked through (OQ-1 to OQ-5).** New RFC, born `Signed Off` (Engineering + Operator) with all five
open questions resolved in the same PR, so the registry's unresolved-OQ total is unchanged. Two resolutions are
operator overrides of the rubric's recommendation: OQ-1 (relaxation permitted on trusted work, bounded to per-PR
selection of the AISDLC-617 merged reviewer set) and OQ-5 (a generic OpenAI-compatible adapter ships alongside Jev,
shadow-only). Substrate surfaced by the walkthrough that a shallow resolution would have missed: (a) the classifier
substrate, Decision Catalog Stage B and four other typed LLM seams have no production backend today, so the RFC wires
existing sockets instead of adding new ones; (b) AISDLC-616's findings ledger already produces the labelled rows the
relax-class promotion bar needs; (c) `redactSecrets` lives in `pipeline-cli` and must move into `reference` before the
runtime can use it. See the RFC-0049 registry row above and the `Resolution (2026-09-30, …)` markers in the RFC body.

**2026-09-30 — RFC-0049 amended (OQ-6, OQ-7).** After RFC-0049 merged (#1094), the operator asked for the controls that
would have caught its central finding. Added §9 capability liveness and two resolved open questions, so the registry's
unresolved-OQ total is again unchanged. Substrate surfaced: (a) the dark-code gate cannot see an imported module that
receives a stub, so a second rule is needed beside it; (b) the lifecycle gate checks ladder order only and asks for no
runtime evidence; (c) `rfc.schema.json` is `additionalProperties: false`, so `runtimeEvidence` needs a schema change
before any RFC can carry it; (d) nothing reads a completed task's `### Follow-up` section, which is how AISDLC-289's
unwired-invoker note was lost. Phase tasks AISDLC-642 to AISDLC-647.

**2026-09-30 — RFC-0050 drafted and walked through (OQ-1 to OQ-3).** New RFC, born `Signed Off` (Engineering + Operator) with all three
open questions resolved in the same PR, so the registry's unresolved-OQ total is unchanged. Substrate surfaced by the
walkthrough: (a) `cost_ledger` holds 0 rows and `SubscriptionLedger` has no caller, because on the dogfood path the
harness makes the model calls and framework code never sees them; (b) the harness transcripts do hold every call, with
cache-read tokens making up nearly all volume and the main session the largest consumer; (c) half the usage lines in
those transcripts are repeats, so counting without deduplication doubles totals; (d) roles are pinned to one model
each, so observed history cannot compare models and exploration is required; (e) the transcript leaf's `model` field
is written from a fixed default, not from the call. See the RFC-0050 registry row above.

**2026-09-30 — RFC-0051 drafted and walked through (OQ-1 to OQ-3).** New RFC, born `Signed Off` (Engineering + Operator)
with all three open questions resolved in the same PR; registry unresolved-OQ total unchanged. Substrate surfaced:
(a) the RFC-0041 Dispatch Board already provides atomic claim, heartbeat and a reaper, so assignment needs ordering
fields, not a new channel; (b) `allowForcePush` is a boolean rendered as "NEVER force push" when unset, while the
repo's own git flow prescribes lease pushes on feature branches — the first parallel run stalled on exactly that;
(c) cross-session messages are held between permission classes and can never grant permission, which fixes both the
tier modes and where authority must live; (d) `execute-parallel` spawns a window per task and so has no executor
identity to route a question back to. See the RFC-0051 registry row above.

**2026-10-01 — RFC-0052 drafted and walked through (OQ-1 to OQ-3).** New RFC, born `Signed Off` (Engineering + Operator) with all three
open questions resolved in the same PR; registry unresolved-OQ total unchanged. OQ-1 is the operator's own variant
(full-remit staged pipeline from day one, standalone Opus security reviewer kept as the comparison), stronger than the
author's hybrid recommendation. Evidence gathered for the RFC: from the RFC-0050 transcript data, reviewers spend
nearly all tokens reading and the three read the same diff three times; the AISDLC-616 ledger shows 30 review cycles
with zero blocking findings and 14 to 21 percent finding overlap, so three reviewers are not redundant but have not yet
caught a defect the ledger can show. See the RFC-0052 registry row above.

**2026-11-06 — RFC-0062 walked through (OQ-1 to OQ-6).** Draft → Signed Off (Engineering + Operator) the same day it was filed; registry
unresolved-OQ total drops by six. Every answer went through the full rubric and is recorded as a Decision record
(DEC-0385 to DEC-0390) in the same PR. Substrate surfaced: (a) the RFC-0010 §14 quota modules model a pool and a
ledger the hierarchy does not have, so "wiring" them is an adapter plus a second quota source, and the only rule
worth keeping (defer low priority under budget pressure) is a dozen lines in the pacer; (b) the Design Details rank
as drafted put critical-path cost ahead of the priority bucket, which would let a long chain of mediums outrank a
single critical fix; (c) the Decision Catalog's records decide process, not priority, so they are not PPA labels,
and the operator's own priority edits and park decisions are the cleanest label the repository produces; (d) the
three audit-chain encodings are a single-SDK float and escaping bug before they are an interop gap. See the
RFC-0062 registry row above.

**2026-12-06 — RFC-0064 walked through (OQ-1 to OQ-6).** Draft → Signed Off (Engineering + Operator) the same day it was filed, with
all six open questions resolved in the same PR, so the registry's unresolved-OQ total is unchanged. Every answer is
the operator's, given through the full rubric with a passing evidence ledger. Substrate surfaced: (a) the scheduler's
fallback tick fires only when the queue is non-empty, and a brief enters the queue only inside a tick; (b) `pr-hold`
exists and silences a routed PR, with no expiry, so a forgotten hold is silent until its PR closes; (c) a held tick
already skips claims, relaunches, re-queues, stall reaping and session restarts, so only the watchdog's requeue
repair needs a hold check; (d) `stall-notice` has no installed job, and the two limit keys are read from the board's
`config.json` only when set. See the RFC-0064 registry row above.

**2026-12-12 — RFC-0066 walked through (OQ-1 to OQ-8).** Draft → Ready for Review the same day it was filed, with all
eight open questions resolved in the same PR, so the registry's unresolved-OQ total is unchanged. Every answer is the
planner's under DEC-0468 (classes (a) and (b)), given through the full rubric with a passing evidence ledger
(DEC-0478 to DEC-0485); the three items of operator direction are recorded as DEC-0486, DEC-0488 and DEC-0487. No sign-off. Left to the
operator: a native shell and its signing account, where the enterprise analytics pages live once `dashboard/` goes,
and any tier row or price. Substrate surfaced: (a) browsers limit server-sent-event connections to 6 per browser and
domain when not over HTTP/2, so the event stream is per client, not per project; (b) a browser cannot read the
service's token file, so a browser session comes from a one-time link; (c) no hook stops an executor session from
calling a local write route, so a hook rule ships before the answer call; (d) `dashboard/` hosts the enterprise
repository's `@ai-sdlc-enterprise/dashboard` package, so its deletion waits for that repository's record; (e) a
decision that reaches the operator tier sends no notice today. See the RFC-0066 registry row above.

**2026-12-13 — RFC-0066 re-walked by the operator (OQ-1 to OQ-8).** The operator had not answered the Open Questions
that the planner resolved on 2026-12-12, and had each one presented again. Three answers changed: OQ-1 to Tauri
(DEC-0490, overrules DEC-0478), OQ-3 to WebSocket RPC (DEC-0491, overrules DEC-0480) and OQ-4 to an interactive
terminal inside the app (DEC-0492, overrules DEC-0481). Five were confirmed (DEC-0493). Still Ready for Review, no
sign-off, and the registry's unresolved-OQ total is unchanged. What the changes carry with them: no plain-browser
client in the first version, so the one-time link and session cookie are dropped and the app reads the token file;
terminal input joins the closed write set under the executor hook rule; the Rust toolchain in CI. Left to the
operator: the signing account a signed, notarized Tauri build needs (class c). See the RFC-0066 registry row above.

**2026-12-13 — RFC-0066 Signed Off (Engineering + Operator).** On the operator's instruction, after the re-walk
landed (#3466) and before the implementation tasks are filed. No change to the design; Product and Design pending.

**2026-12-13 — RFC-0065 walked through by the operator, Ready for Review (OQ-1 to OQ-9).** Draft → Ready for Review,
signed by Engineering + Operator + Security (Product pending); the move to Signed Off follows in its own PR. The operator answered each of the nine open questions through
the full rubric, one question at a time, each on a draft with a passing evidence ledger (DEC-0495 to DEC-0503).
The RFC-0065 row's count goes from nine to zero. Eight answers are the planner's recommendation; on OQ-6 the operator
chose a per-source setting, default never, over "never an agent" (DEC-0500, tagged a weakening of RFC-0048 OQ-2 where
it is switched on). The operator named themself Security owner and signed that row. Substrate surfaced: (a) Step 1
does not require the `#N` form of a criterion, and the GitHub issue path inserts a placeholder criterion; (b) no issue
text reaches a branch today, and nothing redacts it; (c) the `execute-approved` label is tested for presence, not for
who applied it; (d) the reference `Issue` type has no author field, so the trust gate needs a new contract; (e) the
boundary rule cited as unrecorded is DEC-0487. Owed: the RFC-0060 tier sketch is amended when RFC-0060 is walked (a
pointer is added there now); the Product owner reviews OQ-1, OQ-3, OQ-7 and OQ-8. See the RFC-0065 registry row above.

**2026-12-23 — RFC-0071 Signed Off (Engineering + Operator).** On the operator's instruction, after all seven
Open Questions were answered (DEC-0574 to DEC-0579; OQ-5 by the operator). No change to the design.

**2026-12-24 — 35 Open Questions answered by the planner across six RFCs (DEC-0468).** RFC-0027 (10), RFC-0033 (5),
RFC-0044 (4), RFC-0045 (3), RFC-0060 (9) and RFC-0070 (4), each on a passing evidence ledger; the operator told the
planner on 2026-12-24 to decide them and report in one digest. Most are provisional until the domain owner named in the
resolution confirms. RFC-0044 is superseded by shipped protections. Three questions stay open for the operator:
RFC-0045 OQ-1 (DEC-0619), RFC-0060 OQ-10 (DEC-0581) and RFC-0070 OQ-4 (DEC-0582). The RFC-0006 touch-target comment is
corrected to SC 2.5.5 (DEC-0595). No lifecycle was promoted and no sign-off was added. The unresolved-OQ total falls by
35. See the registry rows above.

**2026-12-25 — the operator's three answers written in.** RFC-0045 OQ-1 (DEC-0619, provisional until Alexander Kline
confirms), RFC-0060 OQ-10 (DEC-0581) and RFC-0070 OQ-4 (DEC-0582, provisional until a privacy lawyer reviews it),
all answered 2026-12-24. No lifecycle was promoted and no sign-off was added. The unresolved-OQ total falls by three.

**2026-12-25 — answers already given are written into RFC-0032 and RFC-0026.** RFC-0032: the operator's five answers of
2026-12-23 (DEC-0605 to DEC-0609), which drop the burst-spend mechanism; provisional until Alexander Kline reviews.
RFC-0026: its 12 questions are marked withdrawn with the RFC (DEC-0642, DEC-0583 to DEC-0594), not answered. No lifecycle
was promoted and no sign-off was added. The unresolved-OQ total falls by 17.

**2026-12-25 — 14 Open Questions answered by the planner in RFC-0038 (3), RFC-0039 (7) and RFC-0040 (4) (DEC-0468).** Each
has a passing evidence ledger and is provisional until Alexander Kline (Product owner, RFC author) reviews. Still open:
RFC-0037 (4), RFC-0038 OQ-1 and OQ-5 to OQ-9, and RFC-0039 OQ-8; they wait for facts about an adopter's present setup or
for a decision on the whole RFC. No lifecycle was promoted and no sign-off was added. The unresolved-OQ total falls by 14.

**2026-12-26 — the four Open Questions of RFC-0037 are answered (DEC-0661 to DEC-0664, DEC-0468).** The operator chose no
new context file (OQ-2); the planner answered the other three, which follow from it. Conventions go in `CLAUDE.md` or
`AGENTS.md`. Each answer has a passing evidence ledger and is provisional until Alexander Kline (Product owner, RFC author)
reviews. No lifecycle was promoted and no sign-off was added. The unresolved-OQ total falls by four.

**2026-12-26 — RFC-0038 OQ-5 is answered (DEC-0669, DEC-0468).** Section 10 (subprocess plugins) is not part of version 1;
scripted checks run as a verification command or a required CI check. The operator accepted the option; it has a passing
evidence ledger and is provisional until Alexander Kline (Product owner, RFC author) reviews. OQ-1 (DEC-0665) stays open
until the staged review trial of AISDLC-679 has a result. The unresolved-OQ total falls by one.

**2026-12-26 — RFC-0038 OQ-6 to OQ-9 are answered by the planner (DEC-0670 to DEC-0673, DEC-0468).** All four follow from
OQ-5: no graph field or snapshot (scripts run `cli-deps`), no skip flag, no new verdict field (exit codes are documented)
and no `ReviewerPlugin` type. Each has a passing evidence ledger and is provisional until Alexander Kline (Product owner,
RFC author) reviews. Only OQ-1 (DEC-0665) stays open. No lifecycle was promoted and no sign-off was added. The
unresolved-OQ total falls by four.

**2026-12-28 — the last two Open Questions are answered, and eleven Drafts are promoted to Ready for Review.** The operator
answered RFC-0038 OQ-1 (DEC-0665: added reviewers share the declared ceiling of 4) and RFC-0039 OQ-8 (DEC-0681: not built in
version 1; separate records if built). Both stay provisional until Alexander Kline (Product owner, RFC author) reviews. On the
operator's instruction of 2026-12-28, RFC-0027, RFC-0029, RFC-0032, RFC-0033, RFC-0037 to RFC-0040, RFC-0045, RFC-0060 and
RFC-0070 move from Draft to Ready for Review; their sign-offs follow in a separate change. The unresolved-OQ total falls by two.

**2026-12-28 — fifteen RFCs are signed off by Engineering and Operator.** On the operator's instruction of 2026-12-28, RFC-0027
to RFC-0030, RFC-0032, RFC-0033, RFC-0037 to RFC-0040, RFC-0045, RFC-0055, RFC-0060, RFC-0065 and RFC-0070 move from Ready for
Review to Signed Off. Pending Product, Design and legal reviews stay pending and are not signed here; answers marked provisional
stay provisional, and work that depends on them waits. RFC-0070 defers its concept doc and runbook to 2027-03-31. RFC-0018 and
RFC-0049 declare `reviewAuthorities`, so their promotion waits for those reviewers and an operator merge. The unresolved-OQ total
is unchanged.

**2026-12-29 — the last Open Question of RFC-0074 is answered, and RFC-0072 to RFC-0074 are promoted to Ready for Review.** The
operator answered RFC-0074 OQ-3 (DEC-0750: a Codex review is proven by its session file, a start record and a hook marker; none
counts at the merge gate until the security reviewer accepts the reader). On the operator's instruction of 2026-12-28, repeated on
2026-12-29, the three RFCs move from Draft to Ready for Review; their sign-off follows in a separate change. The unresolved-OQ
total falls by one.

**2026-12-29 — RFC-0072 to RFC-0074 are signed off, and RFC-0063 is Implemented.** On the operator's instruction of 2026-12-28,
repeated on 2026-12-29, Engineering and Operator sign RFC-0072, RFC-0073 and RFC-0074; provisional answers stay provisional and
the runbooks are deferred to 2027-03-31. An audit of the Signed Off RFCs without an open task found RFC-0063 built and in use. The
others have approved parts that are not built, or are gated; tasks for the missing parts are filed separately. RFC-0066 records the
writes that RFC-0073 and DEC-0704 add. RFC-0056 no longer defers its concept page, which exists. RFC-0018 and RFC-0049 still wait
for their `reviewAuthorities`; Engineering and Operator have already signed both. The unresolved-OQ total is unchanged.

**2026-12-31 — RFC-0069 has no open question left.** The operator answered OQ-1 (DEC-0790): `sonnet` for synthesis, `haiku` for
mining, and a limit of 300,000 tokens a night for both folders. The RFC stays Draft. The unresolved-OQ total falls by one.

**2026-12-30 — RFC-0069 is filed as Draft.** It was drafted on 2026-12-15 and its questions OQ-2 to OQ-6 were answered that day
(DEC-0512 to DEC-0516), but the file never reached `main`. It now follows RFC-0070: memory notes are read in place, not copied into
the knowledge store. OQ-1 (model, cost and a limit per run) is open for the operator, so the unresolved-OQ total rises by one.
