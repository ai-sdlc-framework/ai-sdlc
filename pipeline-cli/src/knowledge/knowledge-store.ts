/**
 * The knowledge-store seam (AISDLC-1418, AISDLC-1419): every entry read and write goes through
 * `KnowledgeStore`.
 *
 * RFC-0053 OQ-2 stands as the open-source default: the entries on disk are the source of truth
 * and `FilesKnowledgeStore` is the only implementation open source ships. The RFC-0053
 * amendment of 2026-11-26 (DEC-0427) adds a registration seam: `knowledge.backend` names a
 * backend that an installed package (`knowledge.backendModule`) registers. Selection fails
 * closed, like `retrieval/registry.ts`: an unregistered backend throws `KnowledgeBackendError`
 * and never falls back to files. Reads (`get`, `list`, `listRaw`) are synchronous; the named
 * writes `create` and `write` are async so a network backend can honour them (AISDLC-1455,
 * DEC-0443). Modelled on the `RetrievalIndex` contract (`retrieval/types.ts`).
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { dump } from '../util/yaml.js';
import { DEFAULT_KNOWLEDGE_BACKEND, type KnowledgeConfig } from './config.js';
import { parseEntryFile, toEntry, type KnowledgeEntry } from './entry.js';
import { appendKnowledgeEvent, readKnowledgeLog, type KnowledgeEventKind } from './log.js';
import {
  DEFAULT_PROPOSAL_SETTINGS,
  bandOf,
  candidatesOf,
  combine,
  demand,
  distinctness,
  incompleteReason,
  proposalsFromLog,
  REUSE_SIMILARITY,
  rescoreRecord,
  type ProposalInput,
  type ProposalRecord,
  type ProposalState,
} from './proposals.js';
import {
  loadOntology,
  type Ontology,
  withAlias,
  withMerge,
  withRename,
  withTerm,
  writeOntology,
  type VocabKind,
  type VocabTarget,
} from './ontology.js';
import type {
  DistancedGraph,
  GraphSelection,
  RelatedHit,
  RelatedOptions,
} from './retrieval/types.js';

/** The two RFC-0053 roots: the git-tracked root and the git-ignored protected root. */
export type StoreScope = 'tracked' | 'protected';

/** A root to list, or every configured root (tracked first). */
export type ListScope = StoreScope | 'all';

export interface StoredEntry {
  fields: Record<string, unknown>;
  /** Everything after the closing `---` line, written back verbatim. */
  body: string;
  scope: StoreScope;
  /** Location of the entry inside its root (files: path relative to the root). */
  path: string;
  /**
   * Opaque concurrency token (AISDLC-1457, DEC-0443). Optional for backends: one that
   * supports it returns the entry's current version here and refuses a `write` whose
   * `expectedVersion` differs with `status: 'conflict'`. The files backend returns none.
   */
  version?: string;
}

/** One stored file with its parse result, so a validator can report what does not parse. */
export interface RawStoredEntry {
  scope: StoreScope;
  /** Location of the file inside its root (files: path relative to the root). */
  path: string;
  parsed: { fields: Record<string, unknown>; body: string } | { error: string };
}

export interface GetOptions {
  /** Search only this root. Default: tracked, then protected (each when configured). */
  scope?: StoreScope;
  /** Read this location directly instead of searching by id. Requires `scope`. */
  path?: string;
}

/**
 * The closed set of named write operations (AISDLC-1455, DEC-0443). A server backend
 * authorizes and audits by kind, so adding a kind is an interface change.
 *
 * - `confirm`: a person confirms the entry; `fields` is the patch (confidence, observed).
 * - `correct`: replace the value; `fields` is the patch (value, contentHash, observed).
 * - `supersede`: ONE call. `fields` are the full fields of the new entry; the backend creates
 *   it (linked by `supersedes`) and marks the old entry `status: superseded`.
 * - `promote`: raise authority; `fields` must carry `authority` (the target) and `proof`.
 * - `reobserve`: a fresh observation; `fields` is the patch (confidence, observed).
 * - `refute`: drop authority; `fields` is the patch (normally `authority: inferred`).
 * - `reingest`: a source re-ingest overwrites the entry; `fields` replace all fields.
 * - `excise`: remove the entry outright. The files backend does not support it.
 * - `repoint`: a vocabulary rename or merge changes the entry's `trunk`, `type` or `relations`
 *   (AISDLC-1539.4); `fields` is the patch. A new trunk moves the entry to that trunk's directory.
 *
 * `promote`, `supersede`, `confirm` and `excise` are never deferred offline: a backend
 * applies, proposes or rejects them synchronously with the call.
 */
export const WRITE_KINDS = [
  'confirm',
  'correct',
  'supersede',
  'promote',
  'reobserve',
  'refute',
  'reingest',
  'excise',
  'repoint',
] as const;

export type WriteKind = (typeof WRITE_KINDS)[number];

export interface WriteOp {
  kind: WriteKind;
  fields: Record<string, unknown>;
  /**
   * Who acted. Recorded in the local knowledge log only; a server backend takes the principal
   * from its own credential and never trusts this value.
   */
  principal: string;
  /** Body of the entry that `supersede` creates or `reingest` writes. Default: kept / empty. */
  body?: string;
}

export interface WriteResult {
  /** The entry written: for `supersede`, the NEW entry. */
  id: string;
  /** Location inside its root; empty when rejected. */
  path: string;
  /** True when a new entry was created (`create`, `supersede`). */
  created: boolean;
  /**
   * `proposed`: queued as a proposal. `conflict`: `expectedVersion` no longer matched the
   * stored entry, nothing was written (optional for backends; AISDLC-1457). The files backend
   * returns `applied` or `rejected`, never `conflict`.
   */
  status: 'applied' | 'proposed' | 'rejected' | 'conflict';
  /** Why the write was rejected, proposed or in conflict. */
  reason?: string;
  /** The entry's version after the write, when the backend supports versions (optional). */
  version?: string;
}

export interface WriteOptions {
  scope?: StoreScope;
  /**
   * The `version` the caller read (AISDLC-1457). A backend that supports versions returns
   * `status: 'conflict'` when the stored entry's version differs; one that does not (files)
   * ignores it. Undefined means no check.
   */
  expectedVersion?: string;
}

/** Attempts a core write helper makes in total when the backend reports `conflict`. */
export const WRITE_ATTEMPTS = 3;

/**
 * Run `attempt` (re-read the entry, re-run the caller's decision, write with the version it
 * read) until the result is not a `conflict`, at most `WRITE_ATTEMPTS` times in total
 * (AISDLC-1457). A conflict on the last attempt is returned with the attempts in its reason.
 */
export async function retryOnConflict<T extends { status: string; reason?: string }>(
  attempt: () => Promise<T>,
): Promise<T> {
  let r = await attempt();
  for (let n = 1; n < WRITE_ATTEMPTS && r.status === 'conflict'; n++) r = await attempt();
  if (r.status !== 'conflict') return r;
  const why = r.reason ? `: ${r.reason}` : '';
  return { ...r, reason: `write conflict persisted after ${WRITE_ATTEMPTS} attempts${why}` };
}

export interface CreateOptions {
  scope: StoreScope;
  /** Location inside the root. Default `<trunk>/<id>.md`. */
  path?: string;
  /** Who acted; recorded in the local knowledge log only (see `WriteOp.principal`). */
  principal: string;
}

export interface KnowledgeStore {
  readonly kind: string;
  /** The entry with this id, or null when none is found (or the addressed file does not parse). */
  get(id: string, opts?: GetOptions): StoredEntry | null;
  /**
   * Parseable entries: every entry of a root (or of all configured roots) in path order, or,
   * given a trunk, those stored directly under that trunk of one root.
   */
  list(scope: ListScope | { scope: StoreScope; trunk: string }): StoredEntry[];
  /** Every stored file of a root (or of all configured roots) with its parse result or error. */
  listRaw(scope: ListScope): RawStoredEntry[];
  /**
   * Project-relative paths (files or directories) where this backend keeps content locally,
   * such as a replica or cache (AISDLC-1433). `cli-context check-scope` holds each to the
   * protected-root rules: git-ignored, untracked, absent from pushed commits. Optional: the
   * files backend declares none, because its roots are already checked.
   */
  localPaths?(): string[];
  /**
   * The entries reachable from `id` over typed relation edges, for a backend that answers this
   * itself. `cli-context related` uses it; without it, only the `files` backend (local index)
   * serves the command and any other is refused. `opts.depth` defaults to 2, `opts.direction`
   * to `out`, and an empty or unset `opts.types` follows every type. One hit per entry, at the
   * depth it was first reached, ordered by depth then id; `id` itself is not a hit.
   *
   * A remote implementation maps each edge `{from, type, to, depth}` it walked to
   * `{id, type, depth, from, direction}`: for `out`, `from` is the edge's `from` and `id` its
   * `to`; for `in`, `from` is the edge's `to` and `id` its `from`.
   */
  related?(id: string, opts?: RelatedOptions): Promise<RelatedHit[]>;
  /**
   * The relation subgraph a selection names, for a backend that answers this itself. Used by
   * `cli-context graph` and the control service; the same fallback as `related`. With
   * `selection.id`: the entries within `depth` (default 2) steps in either direction,
   * following only `relations` when given; `distance` holds each node's steps from `id` (0 for
   * `id`) and `beyond` counts the entries exactly one step further, which are not in `nodes`.
   * Without it: the non-superseded entries matching `trunk` and `type`, every distance 0 and
   * `beyond` 0. `nodes` is sorted.
   *
   * A remote implementation maps each edge `{from, type, to, depth}` to `{src, type, dst}`
   * (`from` to `src`, `to` to `dst`) and keeps only edges with both ends in `nodes`.
   */
  graph?(selection: GraphSelection): Promise<DistancedGraph>;
  /** Create a new entry; rejected when its location already holds one. Logs `created`. */
  create(
    entry: { fields: Record<string, unknown>; body: string },
    opts: CreateOptions,
  ): Promise<WriteResult>;
  /** Apply a named operation to the entry `id`; logs exactly one event when applied. */
  write(id: string, op: WriteOp, opts?: WriteOptions): Promise<WriteResult>;
  /**
   * Refresh the local replica that `list()` reads from the backend's remote source and send
   * queued local writes (AISDLC-1459, DEC-0444). `cli-context sync` calls it, then
   * `rebuildIndex` (the sync contract, DEC-0430). Optional: the files backend has no remote,
   * so it omits it and `cli-context sync` reports `supported: false`.
   */
  sync?(): Promise<{ pulled: number; pushed: number }>;
  /**
   * Writes waiting to reach the remote (`queued`), writes it refused (`rejected`), and the
   * backend's own record of its last sync. `cli-context status` prints it merged with the
   * stamp of the last `cli-context sync`. Optional, like `sync`; the files backend omits it.
   * Two optional counts report other writes that did not land (AISDLC-1472): `dropped`,
   * queued writes that expired before reaching the remote, and `refused`, writes purged
   * because their id was excised. A backend without them omits both.
   */
  status?(): Promise<{
    queued: number;
    rejected: number;
    dropped?: number;
    refused?: number;
    lastSyncAt?: string;
    lastError?: string;
  }>;
  /**
   * The ontology this backend supplies (AISDLC-1435), so a shared remote store can hold one
   * ontology for every clone. Optional: a backend without it, `files` included, uses
   * `<trackedRoot>/ontology.yaml` (or the built-in default) through `storeOntology`.
   */
  ontology?(): Ontology;
  /**
   * Add a trunk, entry type or relation type to the vocabulary at run time (AISDLC-1539.2).
   * `definition` and `example` are required; a refusal throws and changes nothing. Optional:
   * a backend without it keeps a fixed vocabulary and `cli-context vocab` reports the route
   * as not supported. Returns the new vocabulary version.
   */
  addVocabTerm?(
    kind: VocabKind,
    term: { name: string; definition?: string; example?: string },
    principal: string,
    origin?: string,
  ): Promise<{ version: number }>;
  /**
   * Propose a vocabulary term (AISDLC-1539.3). The store scores it by text comparison and the
   * per-store bands decide: create, hold as pending, or drop. Every proposal is a log event.
   * Optional, like `addVocabTerm`, which a creating backend must also implement.
   */
  propose?(input: ProposalInput, principal: string): Promise<ProposalResult>;
  /** Every proposal in the log with its status; `pending` ones await a human. */
  proposals?(): ProposalState[];
  /** A human accepts (creates the term) or rejects a pending proposal. */
  decideProposal?(
    id: string,
    decision: 'accept' | 'reject',
    principal: string,
  ): Promise<{ version?: number }>;
  /** Recompute a proposal's score from the log alone, next to the recorded one. */
  rescore?(id: string): { recorded?: number; recomputed?: number };
  /**
   * Rename a trunk, entry type or relation type (AISDLC-1539.4): re-point every entry through
   * the `repoint` write (one log event each), keep the old name as an alias, and log one
   * versioned `vocab-renamed` event. Optional, like `addVocabTerm`.
   */
  renameVocabTerm?(
    kind: VocabKind,
    from: string,
    to: string,
    principal: string,
  ): Promise<VocabRepointResult>;
  /** Merge one term into another of the same kind; same effects as a rename (`vocab-merged`). */
  mergeVocabTerm?(
    kind: VocabKind,
    from: string,
    into: string,
    principal: string,
  ): Promise<VocabRepointResult>;
  /** Add an alias to the store or to an existing term. Optional, like `addVocabTerm`.  */
  addVocabAlias?(
    target: VocabTarget,
    alias: string,
    principal: string,
  ): Promise<{ version: number }>;
}

/** The reply to a vocabulary rename or merge. */
export interface VocabRepointResult {
  /** The new vocabulary version. */
  version: number;
  /** Ids of the entries re-pointed. */
  repointed: string[];
}

/** The reply to a proposal. */
export interface ProposalResult extends ProposalRecord {
  /** The new vocabulary version when the term was created. */
  version?: number;
}

/**
 * The ontology for a store: the one the backend supplies, else `loadOntology(trackedRootAbs)`
 * exactly as before (the file replaces the default wholesale; a malformed file yields errors).
 * The only `loadOntology` caller outside `ontology.ts` (AISDLC-1435).
 */
export function storeOntology(
  store: Pick<KnowledgeStore, 'ontology'>,
  trackedRootAbs: string,
): { ontology: Ontology; errors: string[] } {
  const supplied = store.ontology?.();
  return supplied ? { ontology: supplied, errors: [] } : loadOntology(trackedRootAbs);
}

const EVENT_OF: Record<WriteKind, KnowledgeEventKind> = {
  confirm: 'confirmed',
  correct: 'corrected',
  supersede: 'superseded',
  promote: 'promoted',
  reobserve: 'reobserved',
  refute: 'refuted',
  reingest: 'reingested',
  excise: 'excised',
  repoint: 'repointed',
};

/** The log `by` role from a principal: `human:<email>` is a human, anything else an agent. */
function roleOf(principal: string): string {
  return principal.startsWith('human:') ? 'human' : 'agent';
}

function isProtected(scope: StoreScope, fields: Record<string, unknown>): boolean {
  const s = typeof fields.scope === 'string' ? fields.scope.trim().toLowerCase() : '';
  return scope === 'protected' || s === 'protected';
}

/** Field names only: the log is committed, so no value (or hash of one) ever enters it. */
function fieldNames(fields: Record<string, unknown>): string {
  const names = Object.keys(fields).sort();
  return names.length === 0 ? 'no fields changed' : `fields: ${names.join(', ')}`;
}

/**
 * The backend a caller opens. `backend` is required so that no call site can omit it and
 * end up on the files store while another backend is configured (DEC-0427, fail closed).
 */
export type KnowledgeBackendSelection = Pick<KnowledgeConfig, 'backend'> &
  Partial<Pick<KnowledgeConfig, 'backendModule' | 'backendOptions'>>;

/** The files roots a store is opened on. */
export type KnowledgeRoots = Partial<Pick<KnowledgeConfig, 'trackedRoot' | 'protectedRoot'>>;

export type KnowledgeStoreRoots = KnowledgeRoots & KnowledgeBackendSelection;

/** The backend fields of a loaded config, for callers that open a store on their own roots. */
export function backendSelection(config: KnowledgeBackendSelection): KnowledgeBackendSelection {
  return {
    backend: config.backend,
    backendModule: config.backendModule ?? null,
    backendOptions: config.backendOptions ?? null,
  };
}

/** Entries as markdown files with YAML frontmatter under the tracked and protected roots. */
export class FilesKnowledgeStore implements KnowledgeStore {
  readonly kind = 'files';
  private readonly roots: Partial<Record<StoreScope, string>> = {};

  constructor(roots: KnowledgeRoots, projectRoot?: string) {
    const abs = (p: string): string => (projectRoot ? resolve(projectRoot, p) : resolve(p));
    if (roots.trackedRoot) this.roots.tracked = abs(roots.trackedRoot);
    if (roots.protectedRoot) this.roots.protected = abs(roots.protectedRoot);
  }

  private root(scope: StoreScope): string {
    const r = this.roots[scope];
    if (!r) throw new Error(`knowledge store: no ${scope} root configured`);
    return r;
  }

  private scopes(scope?: StoreScope): StoreScope[] {
    if (scope) return [scope];
    return (['tracked', 'protected'] as const).filter((s) => this.roots[s] !== undefined);
  }

  private files(scope: StoreScope, dir: string): string[] {
    const full = join(this.root(scope), dir);
    if (!existsSync(full)) return [];
    const out: string[] = [];
    for (const d of readdirSync(full, { withFileTypes: true })) {
      const rel = dir === '' ? d.name : join(dir, d.name);
      if (d.isDirectory()) out.push(...this.files(scope, rel));
      else if (d.isFile() && d.name.endsWith('.md')) out.push(rel);
    }
    return out;
  }

  private read(scope: StoreScope, path: string): StoredEntry | null {
    const parsed = parseEntryFile(readFileSync(join(this.root(scope), path), 'utf-8'));
    return 'fields' in parsed ? { ...parsed, scope, path } : null;
  }

  private find(scope: StoreScope, dir: string, id: string): StoredEntry | null {
    const full = join(this.root(scope), dir);
    if (!existsSync(full)) return null;
    for (const d of readdirSync(full, { withFileTypes: true })) {
      const rel = dir === '' ? d.name : join(dir, d.name);
      if (d.isDirectory()) {
        const r = this.find(scope, rel, id);
        if (r) return r;
      } else if (d.name.endsWith('.md')) {
        const e = this.read(scope, rel);
        if (e && e.fields.id === id) return e;
      }
    }
    return null;
  }

  private writeFile(
    scope: StoreScope,
    path: string,
    fields: Record<string, unknown>,
    body: string,
  ): void {
    const file = join(this.root(scope), path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `---\n${dump(fields)}---\n${body}`);
  }

  /** True when `path` resolves inside the root of `scope` (an id or trunk cannot escape it). */
  private inside(scope: StoreScope, path: string): boolean {
    const rel = relative(this.root(scope), resolve(this.root(scope), path));
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  }

  get(id: string, opts: GetOptions = {}): StoredEntry | null {
    if (opts.path !== undefined) {
      if (!opts.scope) throw new Error('knowledge store: get by path requires a scope');
      return existsSync(join(this.root(opts.scope), opts.path))
        ? this.read(opts.scope, opts.path)
        : null;
    }
    for (const scope of this.scopes(opts.scope)) {
      const e = this.find(scope, '', id);
      if (e) return e;
    }
    return null;
  }

  list(scope: ListScope | { scope: StoreScope; trunk: string }): StoredEntry[] {
    if (typeof scope === 'string') {
      return this.listRaw(scope).flatMap((r) =>
        'fields' in r.parsed ? [{ ...r.parsed, scope: r.scope, path: r.path }] : [],
      );
    }
    const opts = scope;
    const dir = join(this.root(opts.scope), opts.trunk);
    if (!existsSync(dir)) return [];
    const out: StoredEntry[] = [];
    for (const name of readdirSync(dir).filter((x) => x.endsWith('.md'))) {
      const e = this.read(opts.scope, join(opts.trunk, name));
      if (e) out.push(e);
    }
    return out;
  }

  listRaw(scope: ListScope): RawStoredEntry[] {
    const scopes = scope === 'all' ? this.scopes() : [scope];
    return scopes.flatMap((s) =>
      this.files(s, '')
        .sort()
        .map((path) => ({
          scope: s,
          path,
          parsed: parseEntryFile(readFileSync(join(this.root(s), path), 'utf-8')),
        })),
    );
  }

  /** The knowledge log sits next to the tracked root; every applied write needs it. */
  private log(
    kind: KnowledgeEventKind,
    id: string,
    principal: string,
    extra: { from?: string; to?: string; proof?: string; detail?: string } = {},
  ): void {
    appendKnowledgeEvent(this.root('tracked'), {
      event: kind,
      id,
      by: roleOf(principal),
      principal,
      ...extra,
    });
  }

  /** The effective vocabulary to add to: the file, else the built-in default. */
  private startingOntology(): Ontology {
    const { ontology, errors } = loadOntology(this.root('tracked'));
    if (errors.length > 0) throw new Error(`ontology.yaml is invalid: ${errors.join('; ')}`);
    return ontology;
  }

  async addVocabTerm(
    kind: VocabKind,
    term: { name: string; definition?: string; example?: string },
    principal: string,
    origin?: string,
  ): Promise<{ version: number }> {
    const { ontology, version } = withTerm(this.startingOntology(), kind, term);
    writeOntology(this.root('tracked'), ontology);
    this.log('vocab-added', term.name.trim(), principal, {
      to: String(version),
      detail: origin ? `${kind} v${version} ${origin}` : `${kind} v${version}`,
    });
    return { version };
  }

  /** The patch that moves an entry off `from`, or null when the entry does not use it. */
  private repointPatch(
    kind: VocabKind,
    fields: Record<string, unknown>,
    from: string,
    to: string,
  ): Record<string, unknown> | null {
    if (kind === 'trunks') return fields.trunk === from ? { trunk: to } : null;
    if (kind === 'entryTypes') return fields.type === from ? { type: to } : null;
    const rels = Array.isArray(fields.relations)
      ? (fields.relations as { type: string; target: string }[])
      : [];
    if (!rels.some((r) => r.type === from)) return null;
    const seen = new Set<string>();
    const next = rels
      .map((r) => (r.type === from ? { ...r, type: to } : r))
      .filter((r) => {
        const key = `${r.type}\u0000${r.target}`;
        return seen.has(key) ? false : (seen.add(key), true);
      });
    return { relations: next };
  }

  private async changeVocab(
    how: 'rename' | 'merge',
    kind: VocabKind,
    from: string,
    to: string,
    principal: string,
  ): Promise<VocabRepointResult> {
    const start = this.startingOntology();
    const { ontology, version } =
      how === 'rename' ? withRename(start, kind, from, to) : withMerge(start, kind, from, to);
    const target = to.trim();
    const affected = this.list('all').flatMap((e) => {
      const patch = this.repointPatch(kind, e.fields, from, target);
      return patch ? [{ e, patch }] : [];
    });
    if (kind === 'trunks') {
      for (const { e } of affected) {
        const path = join(target, basename(e.path));
        if (!this.inside(e.scope, path) || existsSync(join(this.root(e.scope), path))) {
          throw new Error(`cannot move '${e.path}': '${path}' is outside the root or exists`);
        }
      }
    }
    writeOntology(this.root('tracked'), ontology);
    const repointed: string[] = [];
    for (const { e, patch } of affected) {
      const id = String(e.fields.id);
      const r = await this.write(
        id,
        { kind: 'repoint', fields: patch, principal },
        { scope: e.scope },
      );
      if (r.status !== 'applied') throw new Error(`re-point of '${id}' failed: ${r.reason}`);
      repointed.push(id);
    }
    this.log(how === 'rename' ? 'vocab-renamed' : 'vocab-merged', from, principal, {
      from,
      to: target,
      detail: `${kind} v${version} entries=${repointed.length}${repointed.length > 0 ? `: ${repointed.join(', ')}` : ''}`,
    });
    return { version, repointed };
  }

  renameVocabTerm(
    kind: VocabKind,
    from: string,
    to: string,
    principal: string,
  ): Promise<VocabRepointResult> {
    return this.changeVocab('rename', kind, from, to, principal);
  }

  mergeVocabTerm(
    kind: VocabKind,
    from: string,
    into: string,
    principal: string,
  ): Promise<VocabRepointResult> {
    return this.changeVocab('merge', kind, from, into, principal);
  }

  proposals(): ProposalState[] {
    return proposalsFromLog(readKnowledgeLog(this.root('tracked')));
  }

  async propose(input: ProposalInput, principal: string): Promise<ProposalResult> {
    const tracked = this.root('tracked');
    const existing = this.proposals();
    const id = `prop-${existing.length + 1}`;
    const name = (input.name ?? '').trim();
    const base = {
      proposal: id,
      kind: input.kind,
      name,
      definition: input.definition?.trim() || undefined,
      example: input.example?.trim() || undefined,
      proposerScore: input.proposerScore,
    };
    const waiting = (input.waiting ?? []).map((w) => (typeof w === 'string' ? { id: w } : w));
    const record = (r: ProposalRecord): ProposalRecord => {
      this.log('proposed', id, principal, { detail: JSON.stringify(r) });
      return r;
    };
    const refuse = (reason: string): ProposalResult =>
      record({ ...base, waiting: waiting.map((w) => w.id), outcome: 'refused', reason });
    if (input.kind === 'proofKinds') {
      return refuse('proof kinds never grow at run time (promotion.proofKinds is fixed)');
    }
    const incomplete = incompleteReason(input);
    if (incomplete) return refuse(incomplete);

    const ontology = this.startingOntology();
    const settings = ontology.proposals ?? DEFAULT_PROPOSAL_SETTINGS;
    const pending = existing.filter((p) => p.status === 'pending' && p.kind === input.kind);
    const against = [
      ...candidatesOf(ontology, input.kind),
      ...(ontology.aliases ?? []).map((a) => ({ name: a })),
      ...pending.map((p) => ({ name: p.name, definition: p.definition })),
    ];
    const dist = distinctness({ name, definition: base.definition }, against);
    const created = new Map(
      readKnowledgeLog(tracked)
        .filter((e) => e.event === 'created' && e.principal)
        .map((e) => [e.id, e.principal as string]),
    );
    const writers = new Set(waiting.map((w) => w.writer ?? created.get(w.id) ?? principal));
    const dem = demand(waiting.length, writers.size);
    const score = combine(dist.distinctness, dem, settings.weights);
    const { band, effective } = bandOf(score, input.proposerScore, settings.bands);
    const reuse =
      dist.nearest && dist.nearest.similarity >= REUSE_SIMILARITY ? dist.nearest.name : undefined;
    const scored: ProposalRecord = {
      ...base,
      waiting: waiting.map((w) => w.id),
      outcome: band === 'upper' ? 'created' : band === 'middle' ? 'pending' : 'dropped',
      score,
      effectiveScore: effective,
      band,
      inputs: {
        distinctness: dist.distinctness,
        demand: dem,
        entries: waiting.length,
        writers: writers.size,
        nearest: dist.nearest,
      },
      settings,
      reuse,
    };
    if (band !== 'upper') return record(scored);
    try {
      const { version } = await this.addVocabTerm(
        input.kind,
        { name, definition: base.definition, example: base.example },
        principal,
        `origin=proposal proposal=${id} score=${score}`,
      );
      return { ...record(scored), version };
    } catch (err) {
      return record({ ...scored, outcome: 'refused', reason: (err as Error).message });
    }
  }

  async decideProposal(
    id: string,
    decision: 'accept' | 'reject',
    principal: string,
  ): Promise<{ version?: number }> {
    if (roleOf(principal) !== 'human') throw new Error('only a human decides a proposal');
    const p = this.proposals().find((x) => x.proposal === id);
    if (!p) throw new Error(`no proposal '${id}'`);
    if (p.status !== 'pending') throw new Error(`proposal '${id}' is ${p.status}, not pending`);
    if (decision === 'reject') {
      this.log('proposal-rejected', id, principal, { detail: p.name });
      return {};
    }
    const { version } = await this.addVocabTerm(
      p.kind as VocabKind,
      { name: p.name, definition: p.definition, example: p.example },
      principal,
      `origin=proposal proposal=${id} score=${p.score}`,
    );
    this.log('proposal-accepted', id, principal, { to: String(version), detail: p.name });
    return { version };
  }

  rescore(id: string): { recorded?: number; recomputed?: number } {
    const p = this.proposals().find((x) => x.proposal === id);
    if (!p) throw new Error(`no proposal '${id}'`);
    return rescoreRecord(p);
  }

  async addVocabAlias(
    target: VocabTarget,
    alias: string,
    principal: string,
  ): Promise<{ version: number }> {
    const { ontology, version } = withAlias(this.startingOntology(), target, alias);
    writeOntology(this.root('tracked'), ontology);
    const on = target.kind === 'store' ? 'store' : `${target.kind}/${target.name}`;
    this.log('alias-added', alias.trim(), principal, {
      to: String(version),
      detail: `${on} v${version}`,
    });
    return { version };
  }

  async create(
    entry: { fields: Record<string, unknown>; body: string },
    opts: CreateOptions,
  ): Promise<WriteResult> {
    const id = String(entry.fields.id);
    const path = opts.path ?? join(String(entry.fields.trunk), `${id}.md`);
    const reason = !this.inside(opts.scope, path)
      ? `'${path}' is outside the ${opts.scope} root`
      : existsSync(join(this.root(opts.scope), path))
        ? `'${path}' exists`
        : null;
    if (reason !== null) {
      return { id, path: '', created: false, status: 'rejected', reason };
    }
    this.writeFile(opts.scope, path, entry.fields, entry.body);
    this.log('created', id, opts.principal, {
      detail: isProtected(opts.scope, entry.fields) ? 'protected entry created' : undefined,
    });
    return { id, path, created: true, status: 'applied' };
  }

  /** Ignores `expectedVersion`: files entries carry no version and never conflict. */
  async write(id: string, op: WriteOp, opts: WriteOptions = {}): Promise<WriteResult> {
    const reject = (reason: string): WriteResult => ({
      id,
      path: '',
      created: false,
      status: 'rejected',
      reason,
    });
    if (!(WRITE_KINDS as readonly string[]).includes(op.kind)) {
      return reject(`unknown write kind '${String(op.kind)}'`);
    }
    if (op.kind === 'excise') return reject('the files backend does not support excise');
    if (op.kind === 'promote' && (!op.fields.authority || !op.fields.proof)) {
      return reject('promote requires the target authority and the proof');
    }
    const e = this.get(id, { scope: opts.scope });
    if (!e) return reject(`entry '${id}' not found`);
    const prot = isProtected(e.scope, e.fields);

    if (op.kind === 'supersede') {
      const newId = String(op.fields.id ?? '');
      if (newId === '') return reject('supersede requires the new entry id');
      if (newId === id) return reject('an entry cannot supersede itself');
      if (typeof op.fields.trunk !== 'string') return reject('supersede requires the new trunk');
      const path = join(op.fields.trunk, `${newId}.md`);
      if (!this.inside(e.scope, path)) return reject(`'${path}' is outside the ${e.scope} root`);
      if (existsSync(join(this.root(e.scope), path))) return reject(`'${path}' exists`);
      const rels = Array.isArray(op.fields.relations)
        ? [...(op.fields.relations as { type: string; target: string }[])]
        : [];
      if (!rels.some((r) => r.type === 'supersedes' && r.target === id)) {
        rels.push({ type: 'supersedes', target: id });
      }
      const fields = { ...op.fields, supersedes: id, relations: rels };
      this.writeFile(e.scope, path, fields, op.body ?? '');
      this.writeFile(e.scope, e.path, { ...e.fields, status: 'superseded' }, e.body);
      this.log('superseded', id, op.principal, { to: newId, detail: `${newId} supersedes ${id}` });
      return { id: newId, path, created: true, status: 'applied' };
    }

    if (op.kind === 'repoint') {
      const keys = Object.keys(op.fields);
      if (keys.length === 0 || keys.some((k) => !['trunk', 'type', 'relations'].includes(k))) {
        return reject('repoint changes only trunk, type or relations');
      }
      const fields = { ...e.fields, ...op.fields };
      let path = e.path;
      if (typeof op.fields.trunk === 'string' && op.fields.trunk !== e.fields.trunk) {
        path = join(op.fields.trunk, basename(e.path));
        if (!this.inside(e.scope, path)) return reject(`'${path}' is outside the ${e.scope} root`);
        if (existsSync(join(this.root(e.scope), path))) return reject(`'${path}' exists`);
      }
      this.writeFile(e.scope, path, fields, e.body);
      if (path !== e.path) unlinkSync(join(this.root(e.scope), e.path));
      const extra: { from?: string; to?: string; detail: string } = {
        detail: fieldNames(op.fields),
      };
      for (const k of ['trunk', 'type'] as const) {
        if (op.fields[k] !== undefined) {
          extra.from = String(e.fields[k]);
          extra.to = String(op.fields[k]);
        }
      }
      this.log('repointed', id, op.principal, extra);
      return { id, path, created: false, status: 'applied' };
    }

    const before = e.fields;
    const fields = op.kind === 'reingest' ? { ...op.fields } : { ...e.fields, ...op.fields };
    this.writeFile(e.scope, e.path, fields, op.kind === 'reingest' ? (op.body ?? e.body) : e.body);
    const extra: { from?: string; to?: string; proof?: string; detail?: string } = {
      detail: `${fieldNames(op.fields)}${prot ? ' (protected; values not logged)' : ''}`,
    };
    if (op.kind === 'promote' || (op.kind === 'refute' && op.fields.authority !== undefined)) {
      extra.from = String(before.authority);
      extra.to = String(op.fields.authority);
    }
    if (op.kind === 'promote') extra.proof = String(op.fields.proof);
    this.log(EVENT_OF[op.kind], id, op.principal, extra);
    return { id, path: e.path, created: false, status: 'applied' };
  }
}

/** The domain view of stored entries. */
export function toEntries(stored: StoredEntry[]): KnowledgeEntry[] {
  return stored.map((e) => toEntry(e.fields, e.body));
}

/** Raised whenever a non-files backend cannot be selected; never a silent fall-back to files. */
export class KnowledgeBackendError extends Error {
  override name = 'KnowledgeBackendError';
}

/** What a registered factory receives besides the roots (AISDLC-1432). */
export interface KnowledgeBackendContext {
  /** The project the store is opened for; relative roots resolve against it. */
  projectRoot: string;
  /**
   * The raw `knowledge.<backend>` block of `.ai-sdlc/context.yaml`, unvalidated (the backend
   * owns validation); `null` or undefined when the block is absent.
   */
  options: unknown;
}

export type KnowledgeBackendFactory = (
  cfg: KnowledgeStoreRoots,
  ctx: KnowledgeBackendContext,
) => KnowledgeStore;

/** What a `knowledge.backendModule` package receives in `registerKnowledgeBackends(registry)`. */
export interface KnowledgeBackendRegistry {
  registerKnowledgeBackend(name: string, factory: KnowledgeBackendFactory): void;
}

const backends = new Map<string, KnowledgeBackendFactory>();
/**
 * `backendModule` specifiers whose `registerKnowledgeBackends` already ran in this process.
 * Keyed by specifier, so a library call that resolves from the working directory reuses the
 * module the CLI loaded from the project root.
 */
const loadedModules = new Set<string>();

/** Register a store backend by name. `files` is built in; a name registered twice is an error. */
export function registerKnowledgeBackend(name: string, factory: KnowledgeBackendFactory): void {
  if (name === DEFAULT_KNOWLEDGE_BACKEND) {
    throw new KnowledgeBackendError(
      `knowledge backend '${DEFAULT_KNOWLEDGE_BACKEND}' is built in and cannot be overridden`,
    );
  }
  if (backends.has(name)) {
    throw new KnowledgeBackendError(`knowledge backend '${name}' is already registered`);
  }
  backends.set(name, factory);
}

/**
 * Refuse anything but a bare npm package specifier: no relative or absolute path, no
 * `file:`/`data:` or other URL scheme (a colon also rules out `node:` and drive letters).
 */
/** An npm package name (optionally scoped) with an optional subpath; `.`/`..` segments refused. */
const BARE_SPECIFIER = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(\/[\w.-]+)*$/i;

function assertBareSpecifier(spec: string, backend: string): void {
  const dotSegment = spec.split('/').some((seg) => seg === '.' || seg === '..');
  if (!BARE_SPECIFIER.test(spec) || dotSegment) {
    throw new KnowledgeBackendError(
      `knowledge.backendModule '${spec}' (backend '${backend}') must be a bare npm package specifier; ` +
        'relative paths, absolute paths and URL specifiers are refused',
    );
  }
}

function loadBackendModule(spec: string, backend: string, projectRoot: string): void {
  assertBareSpecifier(spec, backend);
  if (loadedModules.has(spec)) return;
  let mod: { registerKnowledgeBackends?: unknown };
  try {
    const req = createRequire(join(projectRoot, 'package.json'));
    mod = req(req.resolve(spec)) as { registerKnowledgeBackends?: unknown };
  } catch (err) {
    throw new KnowledgeBackendError(
      `knowledge backend '${backend}': knowledge.backendModule '${spec}' failed to load: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
  if (typeof mod.registerKnowledgeBackends !== 'function') {
    throw new KnowledgeBackendError(
      `knowledge backend '${backend}': knowledge.backendModule '${spec}' does not export registerKnowledgeBackends(registry)`,
    );
  }
  const registry: KnowledgeBackendRegistry = { registerKnowledgeBackend };
  try {
    (mod.registerKnowledgeBackends as (r: KnowledgeBackendRegistry) => void)(registry);
  } catch (err) {
    if (err instanceof KnowledgeBackendError) throw err;
    throw new KnowledgeBackendError(
      `knowledge backend '${backend}': registerKnowledgeBackends in '${spec}' threw: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
  loadedModules.add(spec);
}

/**
 * The factory of the selected backend, or `null` for the built-in `files` backend. Loads
 * `backendModule` (resolved from `projectRoot`) when set. Throws `KnowledgeBackendError` when
 * no backend is selected, the module fails to load, or the backend is not registered
 * (DEC-0427, fail closed). Does not call the factory.
 */
export function resolveKnowledgeBackend(
  cfg: KnowledgeBackendSelection,
  projectRoot: string,
): KnowledgeBackendFactory | null {
  const backend = (cfg as Partial<KnowledgeBackendSelection>).backend;
  if (typeof backend !== 'string' || backend === '') {
    throw new KnowledgeBackendError(
      'no knowledge backend selected; pass knowledge.backend from the loaded config (refusing to assume files)',
    );
  }
  if (backend === DEFAULT_KNOWLEDGE_BACKEND) return null;
  const spec = cfg.backendModule ?? null;
  if (spec !== null) loadBackendModule(spec, backend, projectRoot);
  const factory = backends.get(backend);
  if (!factory) {
    throw new KnowledgeBackendError(
      `knowledge backend '${backend}' is not registered (knowledge.backendModule: ${
        spec === null ? 'unset' : `'${spec}'`
      }); refusing to fall back to files`,
    );
  }
  return factory;
}

/**
 * Open the knowledge store for a `KnowledgeConfig` (or the roots a caller writes to plus the
 * configured backend). `backend` is required: a missing one throws rather than picking files.
 * `files` gives `FilesKnowledgeStore` (no backend options); relative roots resolve against
 * `projectRoot`. Any other backend must be registered, by `backendModule` (resolved from
 * `projectRoot`) or in process, and its factory receives `{ projectRoot, options }`;
 * otherwise this throws `KnowledgeBackendError` naming the backend and the module
 * (DEC-0427, fail closed). `projectRoot` is required: no store opens without its project.
 */
export function openKnowledgeStore(cfg: KnowledgeStoreRoots, projectRoot: string): KnowledgeStore {
  const factory = resolveKnowledgeBackend(cfg, projectRoot);
  if (factory === null) return new FilesKnowledgeStore(cfg, projectRoot);
  return factory(cfg, { projectRoot, options: cfg.backendOptions ?? null });
}
