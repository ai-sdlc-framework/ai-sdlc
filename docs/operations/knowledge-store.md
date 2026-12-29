# Knowledge store (RFC-0053)

The knowledge layer holds facts that agents and people need as scored, dated entries
in files. This page covers the entry schema, the two roots, the scope rule and the
checks (AISDLC-773).

## Entry schema

An entry is a markdown file with YAML frontmatter at `<root>/<trunk>/<topic>.md`.

| Field         | Meaning                                                       |
| ------------- | ------------------------------------------------------------- |
| `id`          | Unique id across both roots                                   |
| `trunk`       | One of the ontology trunks; must match the directory          |
| `type`        | One of the ontology entry types                               |
| `value`       | The fact, as one statement                                    |
| `confidence`  | Number from 0 to 1                                            |
| `authority`   | `inferred`, `specialist` or `canonical`                       |
| `scope`       | `internal`, `universal` or `protected`                        |
| `source`      | Where the fact came from (a path, URL or record id)           |
| `observed`    | Date last observed                                            |
| `decay`       | `volatile`, `seasonal`, `durable` or `evergreen`              |
| `relations`   | List of `{type, target}`; `type` must be an ontology relation |
| `supersedes`  | Id of the entry this one replaces (optional)                  |
| `contentHash` | sha256 hex of `value`                                         |

Agent-written entries add `writtenBy: agent`, and must have `authority: inferred`,
`confidence` at most 0.85 and a `reverify` note. Promotion above `inferred` is done by a
verifier or a human, never by the writer.

## Ontology

`<trackedRoot>/ontology.yaml` declares `trunks`, `entryTypes`, `relations` and
`proofKinds`, the closed vocabulary of proofs a verifier may re-run to promote an entry.
An entry that uses an undeclared trunk, type or relation fails validation. When the file
is absent the built-in default applies. The default trunks are `systems`, `products`,
`customers`, `decisions`, `people`, `process` and `memory` (indexed auto-memory, held at
`scope: protected`).

A store backend may supply the ontology instead (AISDLC-1435), so a shared remote store
holds one ontology for every clone. `KnowledgeStore.ontology?(): Ontology` is optional:
when a backend implements it, validation (`cli-context validate`), `ingest-memory` and the
`cli-context` ingest, promote and human commands use what it returns and ignore
`ontology.yaml`. A backend without it, `files` included, reads `<trackedRoot>/ontology.yaml`
exactly as before: the file replaces the default wholesale, and a malformed file is a
validation error. Every caller resolves the ontology through `storeOntology(store,
trackedRoot)` in `knowledge-store.ts`; nothing else calls `loadOntology`.

The file or backend ontology is the starting vocabulary, not the whole of it. Run-time
routes to add types, relation types and trunks and to alias them are described below
(AISDLC-1539.2); routes to propose, accept, merge and rename types are being added
(AISDLC-1539.3 to .7). The design, including the
scoring bands and the exclusion of `proofKinds` from run-time growth, is the
"vocabulary grows at run time" amendment of 2026-12-09 in RFC-0053 (DEC-0473, DEC-0474).

### Add and alias routes (AISDLC-1539.2)

A term in `ontology.yaml` is either a plain name (no definition, example or aliases yet) or
`{name, definition, example, version, aliases}`; the file may also carry a store `aliases`
list and a `version`. A file of plain lists, no file, and a backend without the routes all
load and validate as before. `proofKinds` stay plain names and never grow at run time.

| Command                                                                                | Effect                                 |
| -------------------------------------------------------------------------------------- | -------------------------------------- |
| `cli-context vocab add-type <name> --definition <d> --example <e>`                     | add an entry type                      |
| `cli-context vocab add-relation <name> --definition <d> --example <e>`                 | add a relation type                    |
| `cli-context vocab add-trunk <name> --definition <d> --example <e>`                    | add a trunk                            |
| `cli-context vocab alias <alias> [--on store\|<trunks\|entryTypes\|relations>:<name>]` | alias the store (default) or a term    |
| `cli-context vocab list`                                                               | print the effective vocabulary as JSON |

### Rename and merge (AISDLC-1539.4)

| Command                                                                | Effect                    |
| ---------------------------------------------------------------------- | ------------------------- |
| `cli-context vocab rename <name> <to> [--kind type\|relation\|trunk]`  | rename a term             |
| `cli-context vocab merge <name> <into> [--kind type\|relation\|trunk]` | merge a term into another |

Each re-points every entry that uses the old name through the `repoint` write kind (one
`repointed` log event per entry; a trunk change moves the file to the new `<trunk>/`
directory), keeps the old name as an alias of the new one so old queries still resolve, and
logs one versioned `vocab-renamed` or `vocab-merged` event naming both names and the entries
re-pointed. The routes are the optional `renameVocabTerm` and `mergeVocabTerm` methods; the
default kind is `type`. `cli-context validate` passes afterwards.

### Proposals (AISDLC-1539.3)

A writer whose data fits no type proposes one instead of adding it. The store scores the
proposal by text comparison (no model call) and per-store bands decide.

| Command                                                                                                                          | Effect                                       |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `cli-context vocab propose <name> --kind type\|relation\|trunk --definition <d> --example <e> [--entry <id>...] [--score <0-1>]` | propose a term                               |
| `cli-context vocab proposals`                                                                                                    | list proposals with status                   |
| `cli-context vocab accept <proposal>` / `reject <proposal>`                                                                      | a human decides a pending one                |
| `cli-context vocab rescore <proposal>`                                                                                           | recompute the score from the log and compare |

- **Completeness:** no definition or no example is refused, with no score. A proof kind is
  refused: `promotion.proofKinds` never grows at run time.
- **Distinctness:** 1 minus the closest text match (name trigrams, name and definition
  tokens) among existing types, aliases and pending proposals of the kind. A match of 0.4 or
  more names the type to reuse (`reuse`).
- **Demand:** half entries waiting (full at 5), half distinct writers (full at 3).
- **Score** = weighted distinctness and demand, defaults 0.6 and 0.4.
- **Band** on min(store score, proposer score): above `upper` (0.90) the term is created
  through the add route with `origin=proposal`, the score and inputs; from `lower` (0.70) to
  `upper` it is held as pending; below `lower` it is dropped with a log line. An upper of 1.0
  sends every proposal to a human.

**Writers (AISDLC-1539.5).** `cli-context create --propose --definition <d> --example <e>`
sends an unknown entry type, relation or trunk through this route, prints each proposal
(outcome and band) and writes the entry only when every term was created; a pending, dropped
or refused proposal leaves the entry unwritten and exits 1 with the reason. Without
`--propose` the create is refused as before. An adopter's own agent calls the same store
method, `store.propose(...)`; there is no second route. Never bend a type to fit or mark the
kind in the entry id.

Weights and bands are stored per store beside the vocabulary:

```yaml
proposals:
  weights: { distinctness: 0.6, demand: 0.4 }
  bands: { upper: 0.9, lower: 0.7 }
```

A pending proposal is created only by a human `accept`; no timebox, decision lapse or
schedule creates it. Every proposal, its score, inputs and outcome is a `proposed` log event
(decisions are `proposal-accepted` and `proposal-rejected`); `rescore` recomputes from it.

Each command addresses the store of `--project-dir` as configured. A definition and an
example are required; a missing one, a malformed or taken name, or an alias that already
names a term is refused and nothing is written. On the files backend each change rewrites
`<trackedRoot>/ontology.yaml` (created from the effective starting vocabulary when absent),
raises its `version` by one and appends one `vocab-added` or `alias-added` event to the
knowledge log with that version, so an entry under the new type validates at once.

The routes are the optional `KnowledgeStore` methods `addVocabTerm` and `addVocabAlias`; for
a backend without them `cli-context vocab` prints `{"ok":false,"supported":false}`.
`cli-context query` widens its text by the aliases it contains: an alias of a trunk, type or
relation adds that name, and an alias of the store adds every trunk name.

## Ranked search, relation queries and the graph view

`cli-context query <text>` is ranked hybrid search and the default: SQLite FTS5/BM25 keyword
ranking fused with vector similarity by reciprocal rank fusion, over an index that
`cli-context index` rebuilds from the entries on disk.

On the `files` backend that rebuild needs no manual step: the index keeps a fingerprint of the
files it was built from, and a `query` that finds it missing or behind starts `cli-context index`
detached. That query still answers from the old index; a later one sees the new entries.
`cli-context status` prints `index: current|behind|missing` and `doctor` warns. A failed rebuild
is retried after a minute, and `query` reports its error on stderr.

`cli-context related <id> [--depth n] [--type <relation>...] [--direction out|in|both] [--json]`
lists the entries reachable over the typed relation edges (`relations` and `supersedes`), one
line per entry with the relation type and the depth of the hop that first reached it.
`--direction out` (default) follows `id -> target`, `in` follows `target -> id`, `both` follows
either; `--type` is repeatable and limits which relations are followed.

`cli-context graph [<id> --depth n | --trunk <t> | --type <entry type>] [--relation <type>...]
--format mermaid|dot|json` prints the subgraph as text, with no server or UI. `mermaid`
output is a `graph LR` block that renders in a fenced mermaid block:

```mermaid
graph LR
  n_a["a"]
  n_b["b"]
  n_a -->|depends-on| n_b
```

Which backends serve `related` and `graph`:

| Backend | Answered by |
| --- | --- |
| `files` | the local retrieval index |
| a registered backend whose store has `related` / `graph` | that method |
| a registered backend without it | refused with a message naming the backend (never an empty result) |

The two methods are independent: a store with only `graph` serves `graph` and `related` is
refused. The desktop app's `knowledge.related` and `knowledge.graph` calls follow the same
rule. `query` is unchanged: it builds the local index from `store.list()`.

A backend module adds them by implementing the optional `KnowledgeStore` methods, with the
types exported from `@ai-sdlc/pipeline-cli/knowledge`:

```ts
related?(id: string, opts?: RelatedOptions): Promise<RelatedHit[]>;
graph?(selection: GraphSelection): Promise<DistancedGraph>;
```

The doc comments on `KnowledgeStore` give the contract (defaults, order, `distance` and
`beyond`). A service whose edges are `{from,type,to,depth}` maps each one to
`{src: from, type, dst: to}` for `graph`, and to a `RelatedHit` whose `from` is the entry the
hop started at and whose `id` is the entry it reached. An open-source install ships no backend
with these methods.

### Embedder

```yaml
retrieval:
  embedder: local-hashed # default
```

The only embedder `pipeline-cli` constructs is `local-hashed` (offline, deterministic); an
unknown name is refused. `pipeline-cli` does not depend on the orchestrator, so the RFC-0019
adapters (for example `openai-text-embedding-3-small`, which needs a provider key) are not
reachable by name yet; the key and the `Embedder` contract are in place for that. `index`
records the embedder name and dimensions in the index; `query`, `related` and `graph`
against an index built with a different embedder are refused, naming the rebuild command
`cli-context index`. An index built before this check carries no record and is accepted.

## Two roots and the scope rule

Scope decides location:

- `internal` and `universal` entries live in the tracked root, `.ai-sdlc/knowledge/`.
  They are reviewed and versioned like any other file.
- `protected` entries (client and data-room material) live in the gitignored root
  `.ai-sdlc/knowledge-protected/`. They never enter the repository or a PR body.

Both roots feed one retrieval index. Configure the roots in `.ai-sdlc/context.yaml`:

```yaml
knowledge:
  trackedRoot: .ai-sdlc/knowledge # default
  protectedRoot: .ai-sdlc/knowledge-protected # default
  classification:
    dataRoomRoots: [client-data/] # source paths that mark protected material
    clientIdentifiers: [Acme] # names that mark protected material
```

### Store backend (DEC-0427)

`knowledge.backend` defaults to `files`, the only backend open source ships. Another name
needs `knowledge.backendModule`: a bare npm package specifier, resolved from the project
root, whose package exports `registerKnowledgeBackends(registry)` and calls
`registry.registerKnowledgeBackend(name, factory)`. Relative or absolute paths and URL
specifiers are refused. Selection fails closed: an unregistered backend or a module that
fails to load raises `KnowledgeBackendError`, `cli-context` exits 1, and the surfacing hook
surfaces nothing and prints the error to stderr. It never falls back to files.

A registered factory has the signature `(cfg, { projectRoot, options }) => KnowledgeStore`
(`KnowledgeBackendFactory`, AISDLC-1432). `cfg` holds the roots and the backend selection;
`projectRoot` is the project the store is opened for (always set: every
`openKnowledgeStore` call passes it, so relative roots and `backendModule` never resolve
against the working directory); `options` is the raw `knowledge.<backend>` block of
`.ai-sdlc/context.yaml`, or `null` when the block is absent. For `backend: remote` that is
the `knowledge.remote` mapping:

```yaml
knowledge:
  backend: remote
  backendModule: '@example/knowledge-remote'
  remote:
    endpoint: https://kb.example.com
    credentialsRef: env:KB_TOKEN
```

`loadKnowledgeConfig` carries the block through unvalidated as `backendOptions` (unknown
keys and nested values arrive unchanged); the backend owns validation. The built-in
`files` backend takes no options and ignores a `knowledge.files` block.

Release note (0.45.0 factory type): the registered backend factory is now
`(cfg, { projectRoot, options })`; replace `(cfg, projectRoot)`.

The module is loaded with `require`, so an ES-module backend package (`"type": "module"`)
relies on `require(esm)`, which runs without a flag from Node 22.12.0. `pipeline-cli`
declares `engines.node` `>=22.12.0` for that reason (AISDLC-1427); on older Node an
ES-module backend fails closed with `KnowledgeBackendError ... failed to load`. A CommonJS
backend loads on any supported Node.

#### Local paths (AISDLC-1433)

A backend that keeps content on disk (a replica or cache) declares where with the optional
`KnowledgeStore.localPaths(): string[]`: project-relative files or directories. The push
gate holds each to the protected-root rules: `cli-context check-scope` fails when a declared
path is not git-ignored or has tracked files, and with `--rev` when a pushed commit adds a
file under it. A path outside the repository is skipped (it cannot be committed). If
`localPaths()` throws, the gate fails closed. The `files` backend declares none; its roots
are already checked, so a project on `files` sees no new finding.

`cli-context check-backend [--format json]` reports whether `knowledge.backendModule`
resolves, the factory opens, and each declared path is git-ignored; it exits 1 on any of
those failures. The `knowledge-backend` check of `ai-sdlc doctor` runs it and maps the report:
fail when the module does not resolve, the factory does not open, or a path is not
git-ignored; warn when a non-files backend declares zero paths; pass otherwise and for
`files` ([doctor.md](doctor.md)). `localPaths()` changes no write signature.

#### Machine-local override (AISDLC-1497)

`.ai-sdlc/context.local.yaml` lets one machine change the configuration, for example select
`backend: remote`, without a committed change. The file is git-ignored (`.gitignore`), so the
committed `context.yaml` stays on `files` and outside contributors never meet a backend they
cannot load. It has the same schema as `context.yaml`.

Merge rule (a contract):

- Mappings deep-merge; the local value wins per key.
- Arrays and scalars in the local file replace the committed value whole. They are never
  concatenated.
- A missing local file changes nothing; so does an empty one. A local file without a
  committed `context.yaml` is read on its own.

The merged result goes through the same validation as `context.yaml` alone. A file that does
not parse, a document or `knowledge` block that is not a mapping, or a non-string
`knowledge.backend`/`knowledge.backendModule` raises `KnowledgeConfigError`; when the override
is in effect the message names it (`invalid .ai-sdlc/context.yaml merged with override
.ai-sdlc/context.local.yaml: ...`). A backend selected by the override fails closed exactly as
DEC-0427 says above: `KnowledgeBackendError`, exit 1, no fall-back to files, and the message
ends `(configured via .ai-sdlc/context.local.yaml)`.

`cli-context status` adds `"override": ".ai-sdlc/context.local.yaml"` to its JSON line, and
`cli-context check-backend` reports `override` (and prints `override ... in effect` in text
form), whenever the file is merged.

Adopters' tools that read this configuration, for example the enterprise knowledge client's
`loadRemoteConfig`, must read the same file name and apply the same merge rule, or the two
sides will disagree about which backend is in effect.

### Named writes (AISDLC-1455, DEC-0443)

`KnowledgeStore` writes are two async named operations; reads (`get`, `list`, `listRaw`)
stay synchronous. A server backend can then authorize and audit each write by its kind
instead of receiving an opaque edit function.

- `create({ fields, body }, { scope, path?, principal })` creates an entry. It is rejected
  when the location already holds one; a source re-ingest uses `write(id, { kind: 'reingest' })`.
- `write(id, { kind, fields, principal, body? }, { scope? })` applies one named operation.

`WriteKind` is a closed union (`WRITE_KINDS`); adding a kind is an interface change:

| Kind        | `fields`                                        | Log event    |
| ----------- | ----------------------------------------------- | ------------ |
| `confirm`   | patch (confidence, observed); may be empty      | `confirmed`  |
| `correct`   | patch (value, contentHash, observed)            | `corrected`  |
| `supersede` | the full fields of the NEW entry                | `superseded` |
| `promote`   | must carry `authority` (the target) and `proof` | `promoted`   |
| `reobserve` | patch (confidence, observed)                    | `reobserved` |
| `refute`    | patch (normally `authority: inferred`)          | `refuted`    |
| `reingest`  | the full fields that replace the entry          | `reingested` |
| `excise`    | none; removes the entry                         | `excised`    |

`supersede` is one call: `write(oldId, { kind: 'supersede', fields: <new entry fields> })`
creates the new entry (with `supersedes: oldId` and a `supersedes` relation) and marks the
old one `status: superseded`. The result names the new id and path.

Every write returns `WriteResult` `{ id, path, created, status, reason? }`. `status` is
`applied`, `proposed` (queued as a proposal for someone with authority to accept) or
`rejected` (`reason` says why; nothing changed). The `files` backend returns `applied`, or
`rejected` for a missing entry, a `promote` without authority or proof, or any `excise`,
which it does not support.

`promote`, `supersede`, `confirm` and `excise` are never deferred offline: a backend
applies, proposes or rejects them synchronously with the call, never queues them for a later
sync.

Every applied `create` and `write` appends exactly one knowledge-log event naming its kind
and principal, including kinds that change no field (`confirm`). A rejected write changes
nothing and logs nothing. Events record field names, never values; a protected entry's event
carries no value and no hash of one (AISDLC-1424).

`principal` (`human:<email>`, `agent:<session>`, `agent:task:<id>`) is recorded in the
local knowledge log only, and `by` derives from it (`human:` is a human, anything else an
agent). A server backend takes the principal from its own credential and ignores the value
passed in.

`create` and `write` are the only write path; `put` and `update` were removed (AISDLC-1456).
Every caller awaits its result:

- `cli-context confirm`, `correct`, `reobserve`, `refute`, `promote`, `supersede` and
  `capture` print `applied: ...`, `proposed: queued as a proposal`, or `rejected: <reason>`
  on stderr with exit code 1. A proposal is never reported as done.
- `ingest`, `ingest-sections` and `ingest-memory` create a new entry and re-ingest an
  existing one; the summary line adds `N queued as a proposal` and `N rejected`, and any
  rejection exits 1.
- `supersede <old> <new> --value <v>` is one `supersede` write: `<new>` is created from
  `<old>` with the new value and must not exist yet; `<old>` is kept and marked superseded.
- A canonical promotion without `--proof` records `proof: operator`, since every `promote`
  carries a proof. `refute --reason` keeps the reason as the entry's `reverify` note,
  because the log records field names only.
- `capture` of an id that already exists is rejected instead of overwriting it.

### Create, list and get (AISDLC-1470)

Agents enter and read knowledge through `cli-context`, never through the entry files, so
every backend sees every write and serves every read. The three commands use only `create`,
`list` and `get`; the store has no query method, so filters run in the CLI.

- `cli-context create [--input <file>]` reads one entry as JSON on stdin (or `--input`):
  `{ "fields": { ... }, "body"?: "..." }`. In an agent session `writtenBy: agent` is set, so
  the agent caps apply (authority `inferred`, confidence at most 0.85, a `reverify` note).
  `contentHash` is filled from `value` when absent. The fields are validated against the
  schema and the store ontology; `scope: protected` routes the entry to the protected root,
  anything else to the tracked root. It calls `store.create` with the session principal and
  prints the `WriteResult` as one JSON line (`id, path, created, status, reason?, version?`).
  Malformed JSON, an invalid entry, `rejected` and `conflict` exit 1.
- `cli-context list [--json] [--scope tracked|protected|all] [--trunk <t>] [--type <t>]
[--status <s>] [--authority <a>]` lists `store.list(scope)` (default `tracked`) with every
  given filter applied; an entry without `status` counts as `active`. `--json` prints an
  array of `{ id, scope, path, version?, fields, body }`; without it, one tab-separated line
  per entry (id, root, trunk, type, authority, status).
- `cli-context get <id> [--json]` prints the entry `store.get(id)` finds (tracked root first,
  then protected), as the same JSON object or as an entry file. An unknown id prints
  `error: no knowledge entry with id '<id>'` and exits 1.

`/ai-sdlc context-capture` creates entries with `create`, searches with `list` and `query`,
and corrects with `supersede`; it has no `Write` tool. `/ai-sdlc context-hygiene` loads
entries with `list --json --scope all`.

## Scaffold

`/ai-sdlc init` (and `ai-sdlc init`, `cli-init`, `doctor --fix`) writes two optional files
from the config manifest (`pipeline-cli/src/config-manifest/manifest.ts`, AISDLC-1408) so
a fresh install shows that the store exists and where its keys go:

- `.ai-sdlc/context.yaml` with every `knowledge.*` and `retrieval.*` key at its built-in
  default. Loading it yields the same config as having no file, so deleting it changes
  nothing.
- `.ai-sdlc/knowledge/README.md`, a short note on the tracked root. Validation skips a
  `README.md` at the top of a root; it is not an entry.

Both are optional: a missing one does not refuse a run or fail `cli-init --check`, and a
re-run never overwrites an existing file. Nothing else changes: reads of a missing root
return no entries, and writes create the folders they need.

## Checks

- `node pipeline-cli/bin/cli-context.mjs validate [--strict]` checks every entry in both
  roots and the ontology. Classification findings (source under a data-room root, or a
  client identifier in an unprotected entry) are warnings; `--strict` makes them errors.
- `scripts/check-knowledge-scope.sh` (also `pnpm knowledge:check`, wired into
  `.husky/pre-push`) delegates to `cli-context check-scope`, which uses the real
  frontmatter parser and the roots configured in `.ai-sdlc/context.yaml`. It fails when a
  `protected` entry sits in the configured tracked root, or the configured protected root
  has tracked files or is not git-ignored. Under the pre-push hook it also reads git's
  push ranges from stdin and scans every pushed commit (`--rev <sha> --rev ^<remote-sha>`;
  a new branch scans back to the merge-base with `origin/main`), so an entry added in one
  commit and removed in a later one is still caught, and any file committed under the
  protected root fails even if it is gone from HEAD. If `pipeline-cli/dist` is not built it skips
  with a message outside CI and fails in CI (`CI` set).
- `scripts/check-pr-body-protected.sh <body-file>` (or
  `cli-context check-pr-body --body-file <file>`) fails when a PR body cites a protected
  entry id or the configured protected root path. The pre-push hook runs it when
  `AI_SDLC_PR_BODY_FILE` points at the body. Step 11 (PR creation) should export
  `AI_SDLC_PR_BODY_FILE` to enable this check; until it does, the check runs only when a
  pusher sets the variable.

## Body ingest and directory form

`ingest --source rfc` and `--source tasks` store the markdown body of each RFC or task
(frontmatter stripped) in the entry `body`, so retrieval can match and inject the substance
and not only the title (AISDLC-1496). `ingest-sections <path>` takes a file or a directory;
a directory ingests every `*.md` under it recursively in sorted order, for example
`ingest-sections docs/operations`. Re-running on unchanged inputs adds and changes nothing.

Each `##` section with text becomes one entry (AISDLC-1772):

- The id is `section-<source>-<heading>`, both lowercased with every other run of characters
  turned into `-`. A second or later equal heading in one document gets `-2`, `-3` and so on in
  reading order, so inserting an equal heading above another moves the numbers.
- The file is `<trunk>/<id>.md`; a name over 200 characters is cut and ends in a hash of the id.
- An existing entry is found by id, so one stored under the earlier `<trunk>/<heading>.md` path
  stays there. It is rewritten only when the section text changed, and the summary line counts
  the others as `unchanged`.

## Decisions are read from the catalog

The store holds no copy of a decision (RFC-0070, AISDLC-1884). `pipeline-cli/src/knowledge/homes.ts`
names the one home of each kind of fact, and `layers.ts` reads `.ai-sdlc/_decisions` at call time.

- `get DEC-0423` returns the catalog record with `layer: decisions`, open and withdrawn ones included.
- `index` and `query` cover answered decisions; a hit carries `layer`, an `excerpt` and a citation.
  A store hit has `layer: knowledge`.
- `get`, `related` and `graph` read the catalog directly, so a superseded decision shows at once.
  `query` sees a new decision once the index is rebuilt (on `files`, the rebuild starts by itself).
- An entry cites a decision by its catalog id (`target: DEC-0423`).
- An earlier imported copy (`decisions/dec-*.md`) is not removed for you; delete it yourself.

## Generated records ingest

`node pipeline-cli/bin/cli-context.mjs ingest --source generated --file <path>` writes the
records of a JSON file to the tracked root (AISDLC-1436, the item-11 decision record). It
is not an enterprise-gated feature: it reads only the file the operator names, and is
outside the enterprise gate. `--file` is required with this source.

The file is a JSON array of `{id, trunk, type, value, source, proof}` records, all strings.
Each valid record is written like any other ingest source: re-ingest is idempotent by
`contentHash`, and a changed `value` rewrites the entry with `supersedes`. Entries get
decay `seasonal` and confidence 0.8.

Authority is `specialist` only when `proof` is `allowlisted-command:<id>::<expected>` and
`<id>` is in `knowledge.promotion.commands`; the command is not run at ingest. Any other
proof (a path, a test id, free text, or a command id outside the allowlist) is `inferred`.

A record with a missing or non-string field, an id outside `[a-z0-9._-]`, or fields that
fail entry validation (unknown trunk or type, for example) is reported on stderr with its
index and skipped; the other records are still written and the run does not fail. The
write interface is unchanged: each record is a `create`, or a `reingest` write when the
entry exists.

## Sync contract

A store backend that syncs from a remote source (RFC-0053 amendment of 2026-11-26, the
item-9 decision record) writes the backend's own replica that `list()` reads, then calls
`rebuildIndex` (`pipeline-cli/src/knowledge/retrieval/service.ts`). Nothing but rebuild
writes the index; the index stays derived, so RFC-0053 OQ-2 is unchanged.

### Sync trigger and status (AISDLC-1459, DEC-0444)

A backend may implement two optional `KnowledgeStore` methods; the `files` backend omits
both:

- `sync(): Promise<{ pulled, pushed }>` refreshes the replica `list()` reads and sends queued
  writes.
- `status(): Promise<{ queued, rejected, dropped?, refused?, lastSyncAt?, lastError? }>`
  reports writes waiting for the remote, writes it refused, and the backend's own last sync.
  The two optional counts (AISDLC-1472) cover the other writes that did not land: `dropped`,
  queued writes that expired before reaching the remote, and `refused`, writes purged because
  their id was excised. A backend that does not track them omits both.

`cli-context sync` calls `sync()`, then `rebuildIndex`, prints one JSON line
(`{"supported":true,"at":...,"ok":true,"pulled":N,"pushed":N,"indexed":N}`) and records the
same outcome in `.ai-sdlc/state/knowledge-sync.json` (git-ignored runtime state). A sync or
rebuild error is recorded as `ok: false` with `error` and the command exits 1.
`cli-context status` prints `status()` merged with that stamp: `queued`, `rejected`,
`dropped` and `refused` (only when the backend returns them; a zero is kept),
`lastSyncAt` and `lastError` (the stamp's time and error win when a `cli-context sync` ran)
plus the raw stamp as `lastSync`. A `status()` that throws prints
`{"ok":false,"supported":true,"error":...}` and exits 1. On a backend without the method,
either command prints `{"ok":true,"supported":false}` and exits 0.

### Session-start sync (AISDLC-1460, DEC-0444)

The `context-surface.sh sessionStart` hook runs the sync at session start only, never on
every stop: a write already reaches the server at once, so a sync only refreshes the local
replica, and a per-stop sync would rebuild the whole index after every turn. When
`knowledge.backend` is not `files`, the hook starts `cli-context sync` detached (never
awaited) at most once per interval, debounced by the stamp file
`.ai-sdlc/state/knowledge-sync-launch`, then prints one line from `cli-context status` as the
hook's `systemMessage`: `knowledge sync: queued N, rejected N, last sync <time|never>`, plus
`, last error: <message>` when the last sync failed. The interval is
`knowledge.syncIntervalMinutes` in `.ai-sdlc/context.yaml`, default 15 (a reversible
default):

```yaml
knowledge:
  backend: remote
  syncIntervalMinutes: 15
```

With the `files` backend the hook starts nothing and prints nothing. It fails open: a failing
sync or status never blocks the session; a status failure prints
`knowledge sync: status unavailable` and nothing more.

With a configured API embedder each rebuild re-embeds every entry; there is no embedding
cache. A `contentHash` cache is a follow-up only if measured cost requires it.

## Decision-point moment (AISDLC-1492)

`decisionPoint` is the RFC-0053 decision-point moment. It has no hook of its own: the
PreToolUse `context-surface.sh toolTouch` hook fires it instead of `toolTouch` when the tool
call files a draft and the role's profile lists `decisionPoint`. The triggers, and the query
text each one sends to `cli-context query --moment decisionPoint`:

| Tool call                                                             | Query text                                                |
| --------------------------------------------------------------------- | --------------------------------------------------------- |
| Bash `cli-file task <path>` (also through `node`, `npx`, `pnpm exec`) | the task file's frontmatter `title` and its markdown body |
| Bash `cli-decisions add ...`                                          | every `--summary` and `--option` value                    |
| Write of a new `spec/rfcs/RFC-*.md` (the file does not exist yet)     | the written content                                       |

Anything else, such as `cli-decisions list`, `cli-file task --close`, an Edit of an RFC or a
Write over an existing RFC, stays a plain `toolTouch`.

At this moment the injected data carries entry text: for each hit the hook runs
`cli-context get <id> --json` and adds the entry body under its id, score and citations. The
text fits the moment budget (estimated at 4 characters per token): each entry gets an even
share of the budget left, a longer body is cut with a `[truncated]` marker, and the id and
citations are always kept. A failing `get` leaves the id and citations alone. Other moments
render ids and citations only, as before.

The planner profile enables the moment with a budget of 3000 tokens. The executor,
operator-dispatch, reviewer and relay profiles do not list it. `.ai-sdlc/context-profiles.yaml`
overrides the budget (`budget: { decisionPoint: N }`) or removes the moment from a role's
`moments`; adding it to a role or raising its budget is a widening and needs a decision record.

## Known gaps

- The agent caps (authority `inferred`, confidence 0.85, `reverify` note) apply only when
  an entry sets `writtenBy: agent`. Promotion of agent entries is a later phase, so an
  agent that omits the field is not capped yet.

## Exporting a readable copy

`cli-context export` prints the shareable tracked entries as JSON. `--trunk`, `--type` and
`--query <text>` (case-insensitive match over id, value and body) narrow the set, and
`--format markdown` renders each entry with its id, type, trunk, authority, confidence and
body. The protected partition is excluded by scope whatever the filter.
