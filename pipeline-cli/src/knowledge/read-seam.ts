/**
 * Bounded read calls over the retrieval service (RFC-0066 section 1, AISDLC-1556): query,
 * related and graph. The store seam is untouched; every call takes the project root, pages its
 * list and caps depth and node count in code.
 *
 * @module knowledge/read-seam
 */
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { loadRetrievalConfig } from './config.js';
import {
  paginate,
  clampLimit,
  MAX_PAGE_LIMIT,
  type Page,
  type PageRequest,
} from '../read-seam/range.js';
import { loadKnowledgeConfig } from './config.js';
import { openKnowledgeStore, storeOntology, toEntries } from './knowledge-store.js';
import type { KnowledgeEntry } from './entry.js';
import { layerOf } from './homes.js';
import { layerRecords, listedEntries } from './layers.js';
import {
  buildDistancedGraph,
  indexDistancedGraph,
  indexRelatedEntries,
  queryIndex,
  relatedEntries,
  type QueryRequest,
} from './retrieval/service.js';
import type {
  DistancedGraph,
  Embedder,
  Graph,
  GraphSelection,
  QueryHit,
  RelatedHit,
  RelatedOptions,
} from './retrieval/types.js';
import { WORK_ITEM_ID_SOURCE } from '../dispatch/work-item-id.js';

/** Thrown when the project's store does not serve a read; a client words this case itself. */
export { RetrievalBackendError as StoreReadUnsupportedError } from './retrieval/service.js';

export const MAX_GRAPH_DEPTH = 3;
export const MAX_GRAPH_NODES = 200;

export interface KnowledgeQueryRequest extends Omit<QueryRequest, 'limit'>, PageRequest {}

/** One page of query hits. */
export async function knowledgeQuery(
  projectRoot: string,
  req: KnowledgeQueryRequest,
  embedder?: Embedder,
): Promise<Page<QueryHit>> {
  // A read records nothing: the session ledger fields are dropped, and a missing index is an
  // error because opening a sqlite file creates it.
  const { offset, limit: reqLimit, sessionId: _session, moment: _moment, ...rest } = req;
  const indexPath = loadRetrievalConfig(projectRoot).indexPath;
  if (!existsSync(isAbsolute(indexPath) ? indexPath : join(projectRoot, indexPath))) {
    throw new Error('retrieval index not found; build it with: cli-context index');
  }
  const limit = clampLimit(reqLimit);
  const start = Math.max(0, Math.floor(offset ?? 0));
  const hits = await queryIndex(projectRoot, { ...rest, limit: start + limit + 1 }, embedder);
  const items = hits.slice(start, start + limit);
  const end = start + items.length;
  return {
    items,
    total: hits.length,
    offset: start,
    limit,
    nextOffset: end < hits.length ? end : null,
  };
}

function boundedRelated(opts: RelatedOptions & PageRequest) {
  const { offset, limit, ...rel } = opts;
  const depth = Math.min(Math.max(1, Math.floor(rel.depth ?? 1)), MAX_GRAPH_DEPTH);
  return { page: { offset, limit }, rel: { ...rel, depth } };
}

/**
 * One page of entries related to `id` from the local index; depth is capped at MAX_GRAPH_DEPTH.
 * `readKnowledgeRelated` also asks a backend that serves relation reads.
 */
export function knowledgeRelated(
  projectRoot: string,
  id: string,
  opts: RelatedOptions & PageRequest = {},
  embedder?: Embedder,
): Page<RelatedHit> {
  const { page, rel } = boundedRelated(opts);
  return paginate(indexRelatedEntries(projectRoot, id, rel, embedder), page);
}

/** `knowledgeRelated`, answered by the configured backend when it serves relation reads. */
export async function readKnowledgeRelated(
  projectRoot: string,
  id: string,
  opts: RelatedOptions & PageRequest = {},
  embedder?: Embedder,
): Promise<Page<RelatedHit>> {
  const { page, rel } = boundedRelated(opts);
  return paginate(await relatedEntries(projectRoot, id, rel, embedder), page);
}

/** What the desktop app shows of one entry in the tree and on a graph node. */
export interface NodeSummary {
  id: string;
  /** The entry value cut to one line. */
  title: string;
  trunk: string;
  type: string;
  authority: string;
  confidence: number;
  superseded: boolean;
  /** The entry that replaced this one, when there is one. */
  supersededBy: string | null;
  /** Steps from the seed entry of a graph (0 for the seed, and everywhere in a tree). */
  distance: number;
}

const TITLE_MAX = 120;

function oneLine(value: string): string {
  const t = (value.split(/\r?\n/).find((l) => l.trim() !== '') ?? '').replace(/\s+/g, ' ').trim();
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t;
}

interface Store {
  entries: KnowledgeEntry[];
  byId: Map<string, KnowledgeEntry>;
  replacedBy: Map<string, string>;
}

function loadStore(projectRoot: string): Store {
  const k = loadKnowledgeConfig(projectRoot);
  const records = layerRecords(projectRoot);
  const entries = [
    ...toEntries(openKnowledgeStore(k, projectRoot).list('all')),
    ...listedEntries(records),
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const replacedBy = new Map<string, string>();
  for (const e of entries) {
    if (e.supersedes) replacedBy.set(e.supersedes, e.id);
    for (const r of e.relations) if (r.type === 'supersedes') replacedBy.set(r.target, e.id);
  }
  const byId = new Map(entries.map((e) => [e.id, e]));
  // A record that is not listed still answers a lookup by its id.
  for (const [id, record] of records) {
    byId.set(id, record.entry);
    if (record.supersededBy) replacedBy.set(id, record.supersededBy);
  }
  return { entries, byId, replacedBy };
}

function summarize(store: Store, id: string, distance = 0): NodeSummary {
  const e = store.byId.get(id);
  if (!e) {
    return {
      id,
      title: id,
      trunk: '',
      type: '',
      authority: '',
      confidence: 0,
      superseded: false,
      supersededBy: null,
      distance,
    };
  }
  return {
    id,
    title: oneLine(e.value),
    trunk: e.trunk,
    type: e.type,
    authority: e.authority,
    confidence: e.confidence,
    superseded: e.superseded === true,
    supersededBy: store.replacedBy.get(id) ?? null,
    distance,
  };
}

export interface BoundedGraph extends Graph {
  /** One summary per node, in the order of `nodes`. */
  summaries: NodeSummary[];
  /** Depth actually used after the cap. */
  depth: number;
  /** True when the requested depth exceeded the cap. */
  depthLimited: boolean;
  /** True when nodes were dropped to stay within the node cap. */
  nodesLimited: boolean;
  /** Nodes dropped to stay within the node cap. */
  hidden: number;
  /** Entries one step beyond `depth` (0 at the depth cap). */
  beyond: number;
}

export interface KnowledgeGraphRequest extends GraphSelection {
  /** Node cap; clamped to MAX_GRAPH_NODES. */
  maxNodes?: number;
}

function graphBounds(req: KnowledgeGraphRequest) {
  const { maxNodes, ...sel } = req;
  const asked = Math.max(1, Math.floor(sel.depth ?? 1));
  const depth = Math.min(asked, MAX_GRAPH_DEPTH);
  const cap = Math.min(Math.max(1, Math.floor(maxNodes ?? MAX_GRAPH_NODES)), MAX_GRAPH_NODES);
  return { selection: { ...sel, depth }, asked, depth, cap };
}

function boundGraph(
  projectRoot: string,
  { selection: sel, asked, depth, cap }: ReturnType<typeof graphBounds>,
  g: DistancedGraph,
): BoundedGraph {
  const store = loadStore(projectRoot);
  const dist = (n: string): number => g.distance.get(n) ?? 0;
  const nodesLimited = g.nodes.length > cap;
  let nodes = g.nodes;
  if (nodesLimited) {
    const rest = g.nodes
      .filter((n) => n !== sel.id)
      .sort((a, b) => dist(a) - dist(b) || (a < b ? -1 : a > b ? 1 : 0));
    nodes = (sel.id ? [sel.id, ...rest] : rest).slice(0, cap).sort();
  }
  const kept = new Set(nodes);
  return {
    nodes,
    summaries: nodes.map((n) => summarize(store, n, dist(n))),
    edges: nodesLimited ? g.edges.filter((e) => kept.has(e.src) && kept.has(e.dst)) : g.edges,
    depth,
    depthLimited: asked > depth,
    nodesLimited,
    hidden: g.nodes.length - nodes.length,
    beyond: depth >= MAX_GRAPH_DEPTH ? 0 : g.beyond,
  };
}

/**
 * The graph around an entry (or the filtered store) from the local index, bounded by depth and
 * node count. A cut keeps the seed entry, then the nearest entries by depth (ties by id).
 * `readKnowledgeGraph` also asks a backend that serves relation reads.
 */
export function knowledgeGraph(
  projectRoot: string,
  req: KnowledgeGraphRequest = {},
  embedder?: Embedder,
): BoundedGraph {
  const bounds = graphBounds(req);
  const g = indexDistancedGraph(projectRoot, bounds.selection, embedder);
  return boundGraph(projectRoot, bounds, g);
}

/** `knowledgeGraph`, answered by the configured backend when it serves relation reads. */
export async function readKnowledgeGraph(
  projectRoot: string,
  req: KnowledgeGraphRequest = {},
  embedder?: Embedder,
): Promise<BoundedGraph> {
  const bounds = graphBounds(req);
  const g = await buildDistancedGraph(projectRoot, bounds.selection, embedder);
  return boundGraph(projectRoot, bounds, g);
}

export interface KnowledgeTreeRequest extends PageRequest {
  trunk?: string;
  type?: string;
  /** Keeps entries whose id or value contains the text (case-insensitive). */
  text?: string;
}

export interface KnowledgeTree extends Page<NodeSummary> {
  /** Counts of the text-matching entries, per trunk then type; every ontology trunk is listed. */
  trunks: { trunk: string; count: number; types: { type: string; count: number }[] }[];
  /** Entries in the whole store that match the text. */
  all: number;
}

/** Counts by trunk and type, and one page of the entries of a trunk and type. */
export function knowledgeTree(projectRoot: string, req: KnowledgeTreeRequest = {}): KnowledgeTree {
  const k = loadKnowledgeConfig(projectRoot);
  const kstore = openKnowledgeStore(k, projectRoot);
  const store = loadStore(projectRoot);
  const { ontology, errors } = storeOntology(kstore, resolveRoot(projectRoot, k.trackedRoot));
  const needle = req.text?.trim().toLowerCase() ?? '';
  const matching = store.entries.filter(
    (e) =>
      needle === '' ||
      e.id.toLowerCase().includes(needle) ||
      e.value.toLowerCase().includes(needle),
  );
  const trunkNames = [...(errors.length === 0 ? ontology.trunks : [])];
  const typeNames = [...(errors.length === 0 ? ontology.entryTypes : [])];
  for (const e of matching) {
    if (!trunkNames.includes(e.trunk)) trunkNames.push(e.trunk);
    if (!typeNames.includes(e.type)) typeNames.push(e.type);
  }
  const trunks = trunkNames.map((trunk) => {
    const inTrunk = matching.filter((e) => e.trunk === trunk);
    return {
      trunk,
      count: inTrunk.length,
      types: typeNames
        .map((type) => ({ type, count: inTrunk.filter((e) => e.type === type).length }))
        .filter((t) => t.count > 0),
    };
  });
  const shown = matching.filter(
    (e) =>
      (!req.trunk || e.trunk === req.trunk) &&
      (!req.type || e.type === req.type) &&
      (req.trunk || req.type || needle !== ''),
  );
  const page = paginate(
    shown.map((e) => summarize(store, e.id)),
    req,
  );
  return { ...page, trunks, all: matching.length };
}

function resolveRoot(projectRoot: string, p: string): string {
  return isAbsolute(p) ? p : join(projectRoot, p);
}

export type ProofKind = 'decision' | 'task' | 'rfc' | 'other';

export interface KnowledgeRelationRow extends NodeSummary {
  /** The relation type. */
  relation: string;
  /** `out`: this entry points at the other one; `in`: the other points here. */
  direction: 'out' | 'in';
}

export interface KnowledgeEntryDetail extends NodeSummary {
  /** The home the entry was read from (RFC-0070). */
  layer: string;
  value: string;
  scope: string;
  source: string;
  observed: string;
  decay: string;
  reverify: string | null;
  proof: { id: string; kind: ProofKind } | null;
  relations: KnowledgeRelationRow[];
  /** Relations of the entry; `relations` holds at most MAX_PAGE_LIMIT of them. */
  relationsTotal: number;
}

function proofKind(p: string): ProofKind {
  if (/^DEC-\d+$/.test(p)) return 'decision';
  if (/^RFC-\d+$/.test(p)) return 'rfc';
  if (new RegExp(`^${WORK_ITEM_ID_SOURCE}$`).test(p)) return 'task';
  return 'other';
}

/** One entry with its detail fields and its relations in both directions; null when absent. */
export function knowledgeGet(projectRoot: string, id: string): KnowledgeEntryDetail | null {
  const store = loadStore(projectRoot);
  const e = store.byId.get(id);
  if (!e) return null;
  const rows: KnowledgeRelationRow[] = [];
  for (const r of e.relations) {
    rows.push({ ...summarize(store, r.target), relation: r.type, direction: 'out' });
  }
  for (const o of store.entries) {
    for (const r of o.relations) {
      if (r.target === id)
        rows.push({ ...summarize(store, o.id), relation: r.type, direction: 'in' });
    }
  }
  return {
    ...summarize(store, id),
    layer: layerOf(id),
    value: e.value,
    scope: e.scope,
    source: e.source,
    observed: e.observed,
    decay: e.decay,
    reverify: e.reverify ?? null,
    proof: e.proof ? { id: e.proof, kind: proofKind(e.proof) } : null,
    relations: rows.slice(0, MAX_PAGE_LIMIT),
    relationsTotal: rows.length,
  };
}
