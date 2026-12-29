---
id: RFC-0070
title: One home per fact; the knowledge store is the business ontology and every other context layer is read where it lives
status: Approved
lifecycle: Signed Off
author: 'Dominique Legault'
created: 2026-12-15
updated: 2026-12-28
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0053, RFC-0066]
runtimeEvidence: []
requiresDocs:
  - concept
  - operator-runbook
deferredDocs: true
deferredDocsDeadline: 2027-03-31
---

# RFC-0070: One home per fact; the knowledge store is the business ontology and every other context layer is read where it lives

**Status:** Signed Off, Engineering + Operator (2026-12-28). Amends RFC-0053. OQ-1 to OQ-3 and OQ-5 answered 2026-12-24 (DEC-0632 to DEC-0635); OQ-4, personal data, answered 2026-12-24 by the operator (class c, DEC-0582), provisional until a privacy lawyer reviews it.
**Lifecycle:** Signed Off
**Author:** Dominique Legault
**Created:** 2026-12-15
**Updated:** 2026-12-28
**Target Spec Version:** v1alpha1

> Draft from the operator's direction of 2026-12-15, given in the planner session:
> "we have various levels of context, there is the claude.md file, tools/mcp, memories,
> knowledge, decisions, and code. An agent needs the ability to be able to dynamically bring in
> the context it needs when it needs it. We can't have duplicated information. There should
> only be a single source of truth." And: "the knowledge store is meant to hold domain
> knowledge, it's supposed to be an ontology of the business, where it stores facts about its
> business processes, products, and systems. When you start storing information about people
> then you have to consider things like GDPR and personal information ... especially about
> clients' information. The entities and relationships also need to be dynamically generated
> ... the existing root ontology is likely to be wrong for a business." The facts below come
> from a read-only audit of `main` at `618d8374f` on 2026-12-15; inferences are marked.

## Summary

Every fact an agent may need has exactly one home. The knowledge store is the home of one kind
of fact only: what a business knows about its own processes, products and systems, under a
vocabulary the business grows as it goes (DEC-0474). Decisions, designs, work, rules,
preferences, tool capabilities and behaviour already have homes (the decision catalog, RFCs,
backlog tasks, `CLAUDE.md` and `.claude/rules/`, the memory folder, tool and MCP descriptions,
code). The context engine reads each of those where it lives, through a read adapter, at the
moment an agent needs it. Nothing is copied into a tracked file to make it findable; a
gitignored index that rebuilds from the homes is a cache, not a copy. Named people may be held
only at `protected` scope on a store that can erase, with basis, purpose, retention and an
erase-by-person command (OQ-4). Open source ships no such store today.

## Motivation

RFC-0053 designed the store as the place where everything an agent should know is found, and
its ingest adapters "project what ai-sdlc already structures (decision catalog, RFCs, review
logs, orchestrator events, backlog tasks) into knowledge entries"
(`pipeline-cli/src/knowledge/ingest-sources.ts:1-5`). Its memory resolution (OQ-5) recorded the
objection that "two systems surfacing the same note is the duplication the operator asked to
eliminate" and kept both paths. The result on `main` today:

- **The store is mostly copies.** `.ai-sdlc/knowledge/` holds 496 entries: 486 `decision`
  entries copied from `.ai-sdlc/_decisions` by AISDLC-1628 (`import-decisions.ts`), and 10
  `constraint` and `procedure` entries that restate `CLAUDE.md` bullets (for example
  `systems/rule-local-verify-affected-tests-only.md:6` against `CLAUDE.md:24`). It holds no
  fact about a product, a process or a system that has no other home.
- **Copies go stale silently.** Nothing re-runs the decision import when a decision is answered
  or superseded, and nothing records which copy is authoritative or detects drift.
- **Rules are written many times.** "Never close PRs or issues" is in `CLAUDE.md:18`,
  `prompt-rules.js:46`, a rendered agent prompt, two operations docs, a knowledge entry, the
  SubagentStart hook text and the planner handoff notes. The audit found nine more rules with
  three to seven copies each (merge path, rebase, CHANGELOG, dark-code gate, scope creep,
  decision authority, five-step algorithm, force-push, affected tests). The only single-source
  mechanism, `prompt-rules.js` with its drift test, covers agent and command prompts only.
- **The default vocabulary is a guess.** `ontology.yaml` ships the trunks `systems, products,
  customers, decisions, people, process` and the types `fact, decision, constraint, procedure,
  person, system`; `ontology.ts:45-52` ships the same plus `memory`, so the file and the code
  already disagree. Neither is the vocabulary of any adopter's business.
- **Personal data has no rules.** `people`, `customers` and `person` exist with no field
  schema, no lawful basis, no retention and no erasure path: the files backend refuses `excise`
  (`knowledge-store.ts:771`). The only protection is the `protected` scope and the push guard,
  which keep content off tracked roots and PR bodies but say nothing about why it is held or
  for how long.

## Operator direction (2026-12-15)

1. A single source of truth for every fact; no duplicated information across context layers.
2. Agents bring in the context they need dynamically, when they need it.
3. The knowledge store is the business's domain ontology: processes, products, systems.
4. People and client information raise GDPR and personal-data obligations.
5. Entities and relations are created dynamically as the business is captured; the root
   ontology is likely wrong for a business (recorded as DEC-0474, `auto-allowed`).

## Goals

- One home per kind of fact, written down as a table the tooling reads.
- The knowledge store holds only business domain facts with no other home.
- One retrieval call reaches every layer where it lives and returns pointers and short excerpts.
- No tracked file restates a fact whose home is elsewhere, checked in CI.
- The graph in the desktop app (RFC-0066) shows nodes from every layer without copies.
- Facts about natural persons are held only under the policy of OQ-4.

## Non-Goals

- Changing where any non-knowledge layer lives or its write path (`cli-decisions`, RFC files,
  backlog MCP, the harness memory folder, `CLAUDE.md`).
- Replacing the fixed prefix of RFC-0053 OQ-4: controls stay always-on; this RFC only stops
  them from also being copied elsewhere.
- The planner handoff notes' overlap with board state (noted in the audit; a separate change).
- Legal advice. OQ-4 records an operator decision; it does not certify compliance.

## Proposal

### 1. The homes table

| Kind of fact | Its one home | Written by |
|---|---|---|
| Controls (always-on rules) | `CLAUDE.md`, configuration rendered by hooks, `prompt-rules.js` | operator, config CLIs |
| File-bound rules | `.claude/rules/*.md` | operator |
| Reference and how-to | `docs/operations/*.md` | developers |
| Decisions | the decision catalog (`.ai-sdlc/_decisions`) | `cli-decisions` |
| Designs and open questions | `spec/rfcs/` | RFC process |
| Work | backlog tasks | backlog MCP, `cli-file` |
| Operator preferences, lessons | the memory folder | the harness |
| Capabilities | tool, MCP and skill descriptions | their packages |
| Behaviour | code and tests | developers |
| Business processes, products, systems | the knowledge store | capture, hygiene |

The table lives in code beside the read adapters, so a new layer cannot be added without a home.
A layer that points at another (a `CLAUDE.md` line citing `DEC-0423`) is a pointer, not a copy.

### 2. The knowledge store is the business ontology

The store holds facts about the business's own processes, products and systems that have no
other home. Agents capture them at `inferred` authority as RFC-0053 OQ-3 says. The vocabulary is
the business's: the shipped root ontology is a minimal neutral seed (OQ-3) and grows through the
proposal path of AISDLC-1539 under DEC-0474. The `decisions` trunk and the `decision` type leave
the default ontology. A named person may be recorded only under the OQ-4 conditions
(DEC-0582): `protected` scope, a store that can erase, a declared basis, purpose and retention,
and an erase-by-person command. DEC-0582 does not say whether `people`, `customers` and `person`
stay in the default seed; this RFC does not decide it. A business decision is stored as a fact about what it changed, with a pointer to the
record of the decision (OQ-1, DEC-0632).

### 3. Read where it lives

`cli-context query`, `get`, `related` and `graph` gain read adapters, one per layer in the homes
table. Each adapter reads its layer in place (the decision projection `projectAll`, RFC
frontmatter and Open Questions, backlog task files, the memory folder, rule files) and returns
records with a stable id in that layer's namespace (`DEC-0423`, `RFC-0053#OQ-5`, `AISDLC-1539`,
`memory:<file>`, `rule:<file>#<anchor>`), a short excerpt and a citation. The retrieval index
stays gitignored and rebuilds from the store and the adapters (RFC-0053 OQ-2 already makes it
disposable). `query` uses the index; `get`, `related` and `graph` read each layer directly (OQ-2,
DEC-0633). The index refreshes itself when a source changed, and `query` fails when the index is
empty and the store is not, instead of returning nothing. The context-surface hooks and the load-once ledger are unchanged in shape; a ledger
row's id names the layer it came from. The desktop graph joins nodes across layers by the
references each layer already carries (a task's `references`, an RFC's `assumes`, a decision's
`scope`).

### 4. No copies, checked

A CI check (`knowledge:check`, extended) looks for two things (OQ-5, DEC-0635):

- a tracked knowledge entry's `source` names another layer in the homes table (the shape of all
  496 entries today). This blocks; or
- a tracked file in one layer repeats, word for word after normalising, a rule sentence whose home
  is another layer. This only reports, until its roughly 30 current findings are sorted.

Copies that exist when the source check lands sit in a baseline file that only shrinks, like the
dark-code baseline.

## Design Details

### Schema Changes

- `ontology.yaml`: the default seed per OQ-3 (trunks `systems`, `products`, `process`; types `fact`,
  `constraint`, `procedure`; the four relations; plus `people`, `customers` and `person`, whose place in the default
  seed DEC-0582 does not settle); `ontology.ts` `DEFAULT_ONTOLOGY` matches it (the
  `memory` disagreement goes away with the `memory` trunk, see Migration).
- A `homes` table in `pipeline-cli/src/knowledge/` (kind, home path or CLI, adapter id, id
  namespace).
- No new entry fields are decided. OQ-4 needs a personal-data policy in `context.yaml` (basis,
  purpose and retention) and an erase-by-person command; neither exists.

### Behavioral Changes

- `cli-context ingest` sources `decisions`, `rfc`, `tasks`, `reviews`, `events` and
  `ingest-memory` stop writing entries; their logic moves into the read adapters. `generated`
  and `data-room` stay (they are business-domain inputs with no other home in this repository).
- `cli-context import decisions` (AISDLC-1628) is removed.
- Query results carry the layer of each hit.

### Migration Path

1. Read adapters for decisions and rules land, and the graph reads decisions from the catalog.
2. In the same change, the 486 `decisions/dec-*.md` entries and the 10 `rule-*.md` entries are
   deleted, so the graph never goes empty.
3. The ingest sources of Behavioral Changes are retired one per change, each with its adapter.
4. The `memory` trunk is dropped once the data-room entries filed under it have a new home; memory
   is read in place (amends RFC-0053 OQ-5).
5. Adopter stores: `cli-context check` lists entries whose `source` names another layer and
   prints the command that removes them; nothing is deleted without the adopter running it. The
   upgrade first lists entries whose trunk or type leaves the default ontology and would fail
   validation; a store that uses the `decision` type declares it itself first (OQ-1, OQ-3).

## Backward Compatibility

Queries keep their command line and JSON shape; hits gain a `layer` field. Adopters with
imported decision or memory entries see them flagged, not removed. The arcana store (enterprise
`remote` backend) holds 1,923 entries seeded from its wiki Markdown, which `move-to-store`
moved rather than copied, so it is the intended shape; its `decisions` trunk (3 entries from a
wiki page) is declared in that store before the upgrade, or its entries become facts with a pointer
(OQ-1).

## Alternatives Considered

### Keep the copies and synchronise them

Re-run the import on every `cli-decisions answer` and `supersede`, and fail CI on drift. Cheap,
keeps today's graph. Rejected by the operator direction: two copies with a sync job are still two
sources, and every new layer needs another sync.

### Everything in the store

Make the store the only home and move decisions, RFCs and tasks into it. Rejected: each of those
layers has a write path, review rules and tools that work today; moving them is a migration of
the whole framework for no gain in findability that a read adapter does not give.

### Index only, no adapters

Build the gitignored index from every layer and query only the index. Close to the proposal and
part of OQ-2: the question is whether `get` and `graph` read the layer at call time or the index.

## Implementation Plan

Tasks are filed after the Open Questions are resolved, with dependency edges where they touch the
same files.

- [ ] Homes table and layer namespace in `pipeline-cli/src/knowledge/`
- [ ] Decision read adapter; graph and query read decisions from the catalog; delete the 486
      copies and `import decisions`
- [ ] Rule read adapter (`CLAUDE.md`, `.claude/rules/`); delete the 10 rule entries
- [ ] RFC, task and memory read adapters; retire the matching ingest sources; drop `memory` trunk
- [ ] Default ontology seed per OQ-3; `ontology.yaml` and `DEFAULT_ONTOLOGY` agree
- [ ] Personal-data policy per OQ-4: basis, purpose and retention; named people only at
      `protected` scope on a store that can erase; erase-by-person command
- [ ] Duplication check per OQ-5: source check blocking, word-for-word match report-only
- [ ] Index self-refresh and the empty-index failure per OQ-2
- [ ] Upgrade listing of entries that would fail the new seed; new home for data-room entries (OQ-3)
- [ ] RFC-0053 amendment notes on OQ-2, OQ-4 and OQ-5; `docs/operations/knowledge-store.md`
- [ ] Concept doc and operator runbook (`requiresDocs`)

## Assumptions

- (Inference) Agents find a decision through its catalog projection as well as through a copied
  entry, because the projection holds the summary, the answer and the body the copy was made
  from.
- (Inference) Read adapters over local files stay inside the context-surface hook's deadline for
  this repository's size (934 decision events, 62 RFCs, about 1,770 tasks); to be measured
  before the hook uses them.

## Context

- **Knowledge store.** `cli-context query "knowledge store ontology duplication source of truth"`
  returned no entries on 2026-12-15 (the store holds only the copies this RFC removes).
- **Records.** RFC-0053 (store, retrieval, OQ-2 index, OQ-3 authority, OQ-4 prefix, OQ-5 memory),
  DEC-0427 (non-files backends), DEC-0474 (types created at run time, `auto-allowed`,
  2026-12-15), AISDLC-1539 (vocabulary at run time), AISDLC-1628 (the decision import),
  AISDLC-1640 and enterprise ENT-84 (graph through the store backend), RFC-0066 (desktop
  Knowledge view), enterprise ENT-80 (excision on the remote store).
- **Audit.** Read-only audit of `main` at `618d8374f`, 2026-12-15, summarised in Motivation.

## Open Questions

**OQ-1. What happens to decision-shaped content in a business store?** The catalog is the home
of framework decisions. A business also makes decisions about its products and processes
(arcana's `docs/wiki/decisions/what-we-decided.md`). Options: (a) business decisions are
captured as facts about the process or product they change, with a pointer to where the decision
is recorded, and the store has no `decision` type; (b) the store keeps a `decision` type for
business decisions that have no catalog, and the framework catalog is read by adapter; (c) every
business decision goes into a decision catalog of the adopter's, never the store.

**Resolution (2026-12-24, full rubric): a business decision is stored as a fact about what it changed, with a pointer to the record of the decision. No `decision` type ships by default (option a).** (DEC-0632)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0632.json`.
Requirement: one home per fact; the 486 copies and their two writers go.
**Counter-argument:** agents will write "we decided X" as a plain fact and lose who decided and why. The pointer carries that, and a shipped type would invite the copies back.
**Depends on:** the decision catalog, `projectAll` and `cli-context vocab add-type` (exist); the catalog read adapter (undefined, implementation plan). The pointer uses `proof` (`decision-id:`) for a catalog record, or `source` for a record outside every layer in the homes table. Nothing checks that a pointer target exists.
**Check:** most business decisions are already recorded somewhere a pointer can name. Falsified if a pilot has many whose only record would be the store.

**OQ-2. Read at call time or through the index?** Options: (a) `query` uses the gitignored index
built from the store and every adapter, `get`, `related` and `graph` read the layer at call
time; (b) everything goes through the index, rebuilt on change; (c) everything reads at call
time, no index for non-store layers.

**Resolution (2026-12-24, full rubric): search uses the index; `get`, `related` and `graph` read each layer directly (option a). The index refreshes itself when a source changed, and an empty index beside a non-empty store fails.** (DEC-0633)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0633.json`.
Requirement: an agent must not read a stale or empty index as "no results".
**Counter-argument:** reading everything directly is simpler and affordable. Ranking across layers needs word statistics that a plain read does not have.
**Depends on:** the index and `rebuildIndex` (exist); per-layer adapters, a source fingerprint and partial refresh (undefined, implementation plan).
**Check:** a refresh fits inside the 4-second hook limit. Rebuild time over all layers was not measured; falsified if it takes longer.

**OQ-3. What does the shipped root ontology contain?** Options: (a) the neutral seed `process`,
`product`, `system` trunks with `fact`, `procedure`, `constraint` types and the four relations,
grown under DEC-0474; (b) nothing but the relations, every trunk and type proposed by the
business; (c) the seed of (a) plus optional packs an adopter enables at init.

**Resolution (2026-12-24, full rubric): a small neutral seed: trunks `systems`, `products`, `process`; types `fact`, `constraint`, `procedure`; and the four relations (option a). `people`, `customers` and `person` stay until DEC-0582 is answered.** (DEC-0634)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0634.json`.
Requirement: the first capture needs something to match, and today's spellings avoid renaming entries.
**Counter-argument:** even three trunks are our guess, which the operator objected to. Shipping only relations is refused by the current code and leaves the first capture with nothing to match.
**Depends on:** `DEFAULT_ONTOLOGY`, `ontology.yaml` and the vocabulary routes (exist); the upgrade listing and a new home for data-room entries (undefined, implementation plan, both before `memory` is dropped).
**Check:** most businesses can place their first facts under the three trunks. Falsified if a pilot's first 50 captures mostly need a new one.
**Provisional:** until Alexander Kline (Product Authority) confirms.
**Update (2026-12-24):** DEC-0582 is answered (OQ-4). It does not say whether the three terms stay in the seed.

**OQ-4. May a knowledge store hold facts about natural persons, and under what policy? (class c,
operator)** Clients' people, staff, contacts. Options: (a) no: the store holds roles and
processes, never a named person; a person is referenced only by an id held in the system that
owns it (a CRM, an HR system); (b) yes, only at `protected` scope, only on a backend that can
erase (the enterprise store's excision, ENT-80; not the files backend), with a declared lawful
basis, purpose and retention per trunk in `context.yaml`, and an erasure command that removes
every entry about a person; (c) yes on the enterprise store only, as (b), and never in open
source. What would reject all of these: a decision that personal data is out of scope for the
framework entirely, which (a) already is.

**Resolution (2026-12-24, operator, class c): named people only at `protected` scope, on a store that can erase, with basis, purpose, retention and an erase-by-person command (option b).** (DEC-0582)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0582.json`. The record holds the operator's choice and no rationale; the requirement, counter-argument and check below come from the evidence ledger, which recommended option a.
Requirement: the operator's direction of 2026-12-15 names GDPR and clients' information; the shipped vocabulary has `people`, `customers` and `person` with no rules.
**Counter-argument:** option a (no named people) costs less and needs nothing new; b relies on parts that do not exist, agents may write a name into free text that no check reliably finds, and an id that stands for a person may still be personal data.
**Depends on:** the `protected` scope and the `excise` write in the store contract (exist). The `files` backend, the only one open source ships, refuses `excise`, and tracked entries stay in git history, so named people cannot be held on it; excision on the enterprise store (ENT-80) is outside this repository and was not verified here. The basis, purpose and retention fields, the capture instruction and the erase-by-person command do not exist (undefined). Nothing enforces this answer until they do. Memory notes and transcripts can also hold names and are not covered.
**Check:** adopters can work with roles and ids wherever no store that can erase is available. Falsified if a pilot needs named contacts on the `files` backend.
**Provisional:** until a privacy lawyer has reviewed it. This is a design decision, not a claim of compliance with GDPR or any other law; law outside the EU was not researched.

**OQ-5. How is a restated fact detected?** Options: (a) only structural: a knowledge entry whose
`source` is another layer, and a rule sentence found verbatim (normalised) in two layers;
(b) (a) plus similarity above a threshold, reported not blocking; (c) a list of control ids
(`prompt-rules.js` style) that every layer must reference by id rather than restate.

**Resolution (2026-12-24, full rubric): the source check blocks; the word-for-word match only reports until its roughly 30 findings are sorted.** (DEC-0635)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0635.json`.
Requirement: copies must not return after they are deleted. The source check alone catches all 496 known copies.
**Counter-argument:** reworded copies are the ones that contradict each other, and rule ids would stop them. Ids mean rewriting every layer, and today's text patterns are not accurate enough to block on.
**Depends on:** `pnpm knowledge:check` (exists, checks only protected scope today); the homes table, source check and report (undefined, implementation plan). An entry may cite a decision as `proof`; only `source` counts.
**Check:** tools, not people, create most copies. Falsified if a sample of new entries finds reworded rules with an unrelated `source`.

## Sign-Off

OQ-4 (personal data) stays provisional until a privacy lawyer reviews it; no personal-data work starts before that. The concept doc and operator runbook are deferred to 2027-03-31.

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | Dominique Legault | ✅ Signed (on the operator's instruction of 2026-12-28; answers marked provisional stay provisional) | 2026-12-28 |
| Operator | Dominique Legault | ✅ Signed (on the operator's instruction of 2026-12-28; answers marked provisional stay provisional) | 2026-12-28 |
| Product | Alexander Kline | pending (OQ-3) | |

## References

- `spec/rfcs/RFC-0053-just-in-time-context-engine.md`
- `pipeline-cli/src/knowledge/ingest-sources.ts`, `ingest-memory.ts`, `import-decisions.ts`,
  `ontology.ts`, `knowledge-store.ts`, `scope-check.ts`
- `.ai-sdlc/knowledge/ontology.yaml`
- `ai-sdlc-plugin/hooks/lib/context-surface.js`, `pipeline-cli/src/knowledge/retrieval/ledger.ts`
- `ai-sdlc-plugin/hooks/lib/prompt-rules.js`, `scripts/check-claude-md-size.test.mjs`
