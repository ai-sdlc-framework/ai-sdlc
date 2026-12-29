/**
 * Retrieval layer contract (RFC-0053 OQ-2). The SQLite adapter is the default;
 * an `enterprise` adapter is declared in the registry but not implemented.
 */
import type { KnowledgeEntry } from '../entry.js';

/**
 * Structural subset of the RFC-0019 `EmbeddingAdapter` (`orchestrator/src/embedding/types.ts`).
 * pipeline-cli stays orchestrator-free, so any RFC-0019 adapter satisfies this shape.
 */
export interface Embedder {
  readonly name: string;
  readonly dimensions: number;
  embed(text: string): Promise<number[]>;
}

export interface QueryOptions {
  /** Maximum total tokens of the returned entries. Default: unlimited. */
  budget?: number;
  /** Minimum normalised relevance (0..1). Default 0. */
  minScore?: number;
  /** Maximum number of results before budget trimming. Default 20. */
  limit?: number;
  /** Entries to skip: `${id}@${contentHash}` keys already loaded in the session. */
  exclude?: ReadonlySet<string>;
  /** Entries whose `source` is in this set are skipped (pre-marked files such as CLAUDE.md). */
  excludeSources?: ReadonlySet<string>;
}

export interface QueryHit {
  id: string;
  contentHash: string;
  /** Normalised reciprocal-rank-fusion score in (0, 1]. */
  score: number;
  /** Where the claim came from: the entry's `source`. */
  citations: string[];
  tokens: number;
  /** The home the hit was read from (RFC-0070); `knowledge` for a store entry. */
  layer: string;
  /** Short text of a record read from another layer. */
  excerpt?: string;
}

export type RelationDirection = 'out' | 'in' | 'both';

export interface RelatedOptions {
  depth?: number;
  /** Relation types to follow; empty or unset follows every type. */
  types?: readonly string[];
  direction?: RelationDirection;
}

/** One reached entry: `from` --`type`--> `id` when direction is out, `id` --`type`--> `from` when in. */
export interface RelatedHit {
  id: string;
  type: string;
  depth: number;
  from: string;
  direction: 'out' | 'in';
}

/** A stored edge in local `src,type,dst` shape. */
export interface GraphEdge {
  src: string;
  type: string;
  dst: string;
}

/** What a graph read selects: the neighbourhood of `id`, else the entries of `trunk` and `type`. */
export interface GraphSelection {
  id?: string;
  /** Steps from `id`; default 2. */
  depth?: number;
  trunk?: string;
  type?: string;
  /** Relation types kept; empty keeps all. */
  relations?: readonly string[];
}

export interface Graph {
  /** Entry ids, sorted. */
  nodes: string[];
  /** Edges with both ends in `nodes`. */
  edges: GraphEdge[];
}

/** A graph with each node's distance from the seed entry and the count of nodes one step further. */
export interface DistancedGraph extends Graph {
  /** Steps from the seed entry; every node is 0 when there is no seed. */
  distance: Map<string, number>;
  /** Entries one step beyond the requested depth (0 when there is no seed). */
  beyond: number;
}

/** Edges read at call time; they replace the indexed edges of every source `owns` claims. */
export interface LiveEdges {
  owns(src: string): boolean;
  edges: readonly GraphEdge[];
}

export interface RetrievalIndex {
  readonly kind: string;
  /** Replace the index contents with the given entries (rebuild from source of truth). */
  /** `sources` is the fingerprint of the files the entries came from, kept with the index. */
  rebuild(entries: KnowledgeEntry[], sources?: string): Promise<number>;
  query(text: string, opts?: QueryOptions): Promise<QueryHit[]>;
  /** Ids reachable from `id` over typed edges, up to `depth` hops (recursive CTE). */
  related(id: string, depth?: number): string[];
  /** Typed walk from `id`: each reached entry with the edge that first reached it. */
  relatedEdges(id: string, opts?: RelatedOptions, live?: LiveEdges): RelatedHit[];
  /** Edges whose two ends are both in `ids`, optionally filtered by relation type. */
  edgesAmong(ids: ReadonlySet<string>, types?: readonly string[], live?: LiveEdges): GraphEdge[];
  close(): void;
}

export function loadKey(id: string, contentHash: string): string {
  return `${id}@${contentHash}`;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
