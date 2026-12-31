/** Glue between config, the entries on disk, the adapter registry and the session ledger. */
import { existsSync, renameSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { readDataRoomEntries } from '../data-room.js';
import { loadKnowledgeConfig, loadRetrievalConfig } from '../config.js';
import { harnessRecallHits } from '../ingest-memory.js';
import {
  backendSelection,
  openKnowledgeStore,
  storeOntology,
  toEntries,
  type KnowledgeStore,
} from '../knowledge-store.js';
import { STORE_LAYER } from '../homes.js';
import { layerRecords, listedEntries, liveLayerEdges } from '../layers.js';
import { expandQuery } from '../ontology.js';
import {
  compactLedger,
  ensureLedger,
  loadedKeys,
  loadedSources,
  recordLoaded,
  resetLedger,
} from './ledger.js';
import { resolveEmbedder } from './embedder.js';
import { sourceFingerprint } from './freshness.js';
import { createRetrievalIndex } from './registry.js';
import {
  loadKey,
  type DistancedGraph,
  type Embedder,
  type Graph,
  type GraphSelection,
  type QueryHit,
  type QueryOptions,
  type RelatedHit,
  type RelatedOptions,
} from './types.js';

export type { DistancedGraph, Graph, GraphSelection } from './types.js';

function abs(root: string, p: string): string {
  return isAbsolute(p) ? p : join(root, p);
}

function open(projectRoot: string, embedder?: Embedder) {
  const cfg = loadRetrievalConfig(projectRoot);
  const indexPath = abs(projectRoot, cfg.indexPath);
  // Resolve the adapter first so an unimplemented kind fails before touching disk.
  const chosen = embedder ?? resolveEmbedder(cfg.embedder);
  return { index: createRetrievalIndex(cfg.adapter, { indexPath, embedder: chosen }), indexPath };
}

/** Rebuild the index from both knowledge roots and the layer adapters. Returns entry count. */
export async function rebuildIndex(projectRoot: string, embedder?: Embedder): Promise<number> {
  const k = loadKnowledgeConfig(projectRoot);
  // Taken before the reads, so a change made during the rebuild leaves the index behind.
  const sources = sourceFingerprint(projectRoot).hash;
  const entries = [
    ...toEntries(openKnowledgeStore(k, projectRoot).list('all')),
    ...(k.dataRoomRoot ? readDataRoomEntries(abs(projectRoot, k.dataRoomRoot)) : []),
    ...listedEntries(layerRecords(projectRoot)),
  ].filter((e) => !e.superseded);
  const cfg = loadRetrievalConfig(projectRoot);
  const indexPath = abs(projectRoot, cfg.indexPath);
  // Non-sqlite kinds throw here (enterprise: declared, not implemented) before any file is touched.
  if (cfg.adapter !== 'sqlite') createRetrievalIndex(cfg.adapter, { indexPath, embedder });
  const chosen = embedder ?? resolveEmbedder(cfg.embedder);
  // Build beside the index and rename over it, so a query never reads a half-built file.
  const building = `${indexPath}.tmp-${process.pid}`;
  try {
    const fresh = createRetrievalIndex(cfg.adapter, { indexPath: building, embedder: chosen });
    let count: number;
    try {
      count = await fresh.rebuild(entries, sources);
    } finally {
      fresh.close();
    }
    for (const suffix of ['-wal', '-shm']) rmSync(`${indexPath}${suffix}`, { force: true });
    renameSync(building, indexPath);
    return count;
  } finally {
    rmSync(building, { force: true });
  }
}

export interface QueryRequest extends QueryOptions {
  text: string;
  sessionId?: string;
  /** Injection moment recorded in the ledger (for example session-start, prompt). */
  moment?: string;
}

/** The query widened by aliases of the store, trunks, types and relations it contains. */
function expandedText(projectRoot: string, text: string): string {
  const k = loadKnowledgeConfig(projectRoot);
  const trackedAbs = abs(projectRoot, k.trackedRoot);
  const store = openKnowledgeStore(
    {
      ...backendSelection(k),
      trackedRoot: trackedAbs,
      protectedRoot: abs(projectRoot, k.protectedRoot),
    },
    projectRoot,
  );
  const { ontology, errors } = storeOntology(store, trackedAbs);
  return errors.length > 0 ? text : expandQuery(text, ontology);
}

export async function queryIndex(
  projectRoot: string,
  req: QueryRequest,
  embedder?: Embedder,
): Promise<QueryHit[]> {
  const { index } = open(projectRoot, embedder);
  try {
    if (req.sessionId) ensureLedger(projectRoot, req.sessionId);
    const exclude = req.sessionId ? loadedKeys(projectRoot, req.sessionId) : undefined;
    const excludeSources = req.sessionId ? loadedSources(projectRoot, req.sessionId) : undefined;
    const hits = await index.query(expandedText(projectRoot, req.text), {
      ...req,
      exclude,
      excludeSources,
    });
    if (req.sessionId)
      recordLoaded(projectRoot, req.sessionId, hits, { moment: req.moment, query: req.text });
    if (hits.every((h) => h.layer === STORE_LAYER)) return hits;
    const records = layerRecords(projectRoot);
    return hits.map((h) => {
      const record = records.get(h.id);
      return record ? { ...h, excerpt: record.excerpt } : h;
    });
  } finally {
    index.close();
  }
}

/**
 * The harness recall path surfaced these memory notes: mark them loaded so the engine does not
 * inject them again. Notes already in the ledger are not recorded twice.
 */
export function recordHarnessRecall(
  projectRoot: string,
  sessionId: string,
  memoryDir: string,
  files: string[],
): number {
  ensureLedger(projectRoot, sessionId);
  const seen = loadedKeys(projectRoot, sessionId);
  const hits = harnessRecallHits(memoryDir, files).filter(
    (h) => !seen.has(loadKey(h.id, h.contentHash)),
  );
  // A recall that adds nothing is not a query attempt: no empty row.
  if (hits.length > 0) recordLoaded(projectRoot, sessionId, hits, { moment: 'harness-recall' });
  return hits.length;
}

/** `/clear`: the session starts again with only the pre-marked entries loaded. */
export function resetSession(projectRoot: string, sessionId: string): void {
  resetLedger(projectRoot, sessionId);
}

const squash = (t: string): string => t.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * After a compaction: an entry stays loaded when its id or its value text appears in the compaction
 * summary; the rest become eligible for injection again.
 */
export function compactSession(
  projectRoot: string,
  sessionId: string,
  summary: string,
): { kept: number; dropped: number } {
  const k = loadKnowledgeConfig(projectRoot);
  const text = squash(summary);
  const values = new Map<string, string>();
  for (const e of [
    ...toEntries(openKnowledgeStore(k, projectRoot).list('all')),
    ...listedEntries(layerRecords(projectRoot)),
  ]) {
    values.set(e.id, squash(e.value));
  }
  return compactLedger(projectRoot, sessionId, (row) => {
    const value = values.get(row.id);
    return text.includes(row.id.toLowerCase()) || (!!value && text.includes(value));
  });
}

export class RetrievalBackendError extends Error {}

/** Backends whose entries the local retrieval index serves for `related` and `graph`. */
const INDEX_BACKENDS: readonly string[] = ['files'];

/** Refuse, naming the backend, when it does not serve the local retrieval index. */
export function assertIndexBackend(projectRoot: string, command: string): void {
  const { backend } = loadKnowledgeConfig(projectRoot);
  if (INDEX_BACKENDS.includes(backend)) return;
  throw new RetrievalBackendError(
    `cli-context ${command} is not available on the '${backend}' backend: it reads the local retrieval index, which only the ${INDEX_BACKENDS.map((b) => `'${b}'`).join(', ')} backend serves`,
  );
}

/**
 * The store that may answer a relation read itself, or null when the local index serves the
 * backend. A backend without the method is refused by the index functions.
 */
function relationStore(projectRoot: string): KnowledgeStore | null {
  const k = loadKnowledgeConfig(projectRoot);
  return INDEX_BACKENDS.includes(k.backend) ? null : openKnowledgeStore(k, projectRoot);
}

function openReady(projectRoot: string, embedder?: Embedder) {
  // Opening a sqlite file creates it, so check first: a missing index is an error, not an empty graph.
  if (!existsSync(abs(projectRoot, loadRetrievalConfig(projectRoot).indexPath))) {
    throw new Error('retrieval index not found; build it with: cli-context index');
  }
  return open(projectRoot, embedder).index;
}

/** Related entries from the backend's `related` method when it has one, else the local index. */
export async function relatedEntries(
  projectRoot: string,
  id: string,
  opts: RelatedOptions = {},
  embedder?: Embedder,
): Promise<RelatedHit[]> {
  const store = relationStore(projectRoot);
  if (store?.related) return store.related(id, opts);
  return indexRelatedEntries(projectRoot, id, opts, embedder);
}

/** The local-index read; refused on a backend the index does not serve. */
export function indexRelatedEntries(
  projectRoot: string,
  id: string,
  opts: RelatedOptions = {},
  embedder?: Embedder,
): RelatedHit[] {
  assertIndexBackend(projectRoot, 'related');
  const index = openReady(projectRoot, embedder);
  try {
    return index.relatedEdges(id, opts, liveLayerEdges(layerRecords(projectRoot)));
  } finally {
    index.close();
  }
}

/** The graph from the backend's `graph` method when it has one, else the local index. */
export async function buildDistancedGraph(
  projectRoot: string,
  sel: GraphSelection,
  embedder?: Embedder,
): Promise<DistancedGraph> {
  const store = relationStore(projectRoot);
  if (store?.graph) return store.graph(sel);
  return indexDistancedGraph(projectRoot, sel, embedder);
}

/** The local-index read; refused on a backend the index does not serve. */
export function indexDistancedGraph(
  projectRoot: string,
  sel: GraphSelection,
  embedder?: Embedder,
): DistancedGraph {
  assertIndexBackend(projectRoot, 'graph');
  const index = openReady(projectRoot, embedder);
  try {
    const nodes = new Set<string>();
    const distance = new Map<string, number>();
    let beyond = 0;
    const records = layerRecords(projectRoot);
    const live = liveLayerEdges(records);
    if (sel.id) {
      nodes.add(sel.id);
      distance.set(sel.id, 0);
      const depth = sel.depth ?? 2;
      const reached = index.relatedEdges(
        sel.id,
        { depth: depth + 1, types: sel.relations, direction: 'both' },
        live,
      );
      for (const h of reached) {
        if (h.depth > depth) {
          beyond++;
        } else {
          nodes.add(h.id);
          distance.set(h.id, h.depth);
        }
      }
    } else {
      const k = loadKnowledgeConfig(projectRoot);
      const entries = [
        ...toEntries(openKnowledgeStore(k, projectRoot).list('all')),
        ...listedEntries(records),
      ];
      for (const e of entries) {
        if (e.superseded) continue;
        if (sel.trunk && e.trunk !== sel.trunk) continue;
        if (sel.type && e.type !== sel.type) continue;
        nodes.add(e.id);
        distance.set(e.id, 0);
      }
    }
    return {
      nodes: [...nodes].sort(),
      edges: index.edgesAmong(nodes, sel.relations, live),
      distance,
      beyond,
    };
  } finally {
    index.close();
  }
}

export async function buildGraph(
  projectRoot: string,
  sel: GraphSelection,
  embedder?: Embedder,
): Promise<Graph> {
  const { nodes, edges } = await buildDistancedGraph(projectRoot, sel, embedder);
  return { nodes, edges };
}

const q = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const mermaidId = (s: string): string => `n_${s.replace(/[^A-Za-z0-9_]/g, '_')}`;

export function renderGraph(g: Graph, format: 'mermaid' | 'dot' | 'json'): string {
  if (format === 'json') return JSON.stringify(g, null, 2);
  if (format === 'dot') {
    const lines = ['digraph knowledge {', ...g.nodes.map((n) => `  ${q(n)};`)];
    for (const e of g.edges) lines.push(`  ${q(e.src)} -> ${q(e.dst)} [label=${q(e.type)}];`);
    return [...lines, '}'].join('\n');
  }
  const lines = ['graph LR', ...g.nodes.map((n) => `  ${mermaidId(n)}[${q(n)}]`)];
  for (const e of g.edges) {
    lines.push(`  ${mermaidId(e.src)} -->|${e.type.replace(/[|"]/g, '')}| ${mermaidId(e.dst)}`);
  }
  return lines.join('\n');
}
