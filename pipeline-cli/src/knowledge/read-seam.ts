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
import { paginate, clampLimit, type Page, type PageRequest } from '../read-seam/range.js';
import {
  buildGraph,
  queryIndex,
  relatedEntries,
  type Graph,
  type GraphSelection,
  type QueryRequest,
} from './retrieval/service.js';
import type { Embedder, QueryHit, RelatedHit, RelatedOptions } from './retrieval/types.js';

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

/** One page of entries related to `id`; depth is capped at MAX_GRAPH_DEPTH. */
export function knowledgeRelated(
  projectRoot: string,
  id: string,
  opts: RelatedOptions & PageRequest = {},
  embedder?: Embedder,
): Page<RelatedHit> {
  const { offset, limit, ...rel } = opts;
  const depth = Math.min(Math.max(1, Math.floor(rel.depth ?? 1)), MAX_GRAPH_DEPTH);
  return paginate(relatedEntries(projectRoot, id, { ...rel, depth }, embedder), { offset, limit });
}

export interface BoundedGraph extends Graph {
  /** Depth actually used after the cap. */
  depth: number;
  /** True when the requested depth exceeded the cap. */
  depthLimited: boolean;
  /** True when nodes were dropped to stay within the node cap. */
  nodesLimited: boolean;
}

export interface KnowledgeGraphRequest extends GraphSelection {
  /** Node cap; clamped to MAX_GRAPH_NODES. */
  maxNodes?: number;
}

/** The graph around an entry (or the filtered store), bounded by depth and node count. */
export function knowledgeGraph(
  projectRoot: string,
  req: KnowledgeGraphRequest = {},
  embedder?: Embedder,
): BoundedGraph {
  const { maxNodes, ...sel } = req;
  const asked = Math.max(1, Math.floor(sel.depth ?? 1));
  const depth = Math.min(asked, MAX_GRAPH_DEPTH);
  const cap = Math.min(Math.max(1, Math.floor(maxNodes ?? MAX_GRAPH_NODES)), MAX_GRAPH_NODES);
  const g = buildGraph(projectRoot, { ...sel, depth }, embedder);
  const nodesLimited = g.nodes.length > cap;
  if (!nodesLimited) return { ...g, depth, depthLimited: asked > depth, nodesLimited };
  // Keep the seed entry, then the rest in sorted order.
  const rest = g.nodes.filter((n) => n !== sel.id);
  const nodes = (sel.id ? [sel.id, ...rest] : rest).slice(0, cap).sort();
  const kept = new Set(nodes);
  return {
    nodes,
    edges: g.edges.filter((e) => kept.has(e.src) && kept.has(e.dst)),
    depth,
    depthLimited: asked > depth,
    nodesLimited,
  };
}
