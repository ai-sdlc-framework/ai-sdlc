/**
 * Public surface of the knowledge-store seam (AISDLC-1422), published as
 * `@ai-sdlc/pipeline-cli/knowledge` so that a `knowledge.backendModule` package can type-check
 * against `KnowledgeStore` and register a backend (RFC-0053 amendment, DEC-0427).
 *
 * Only the seam is exported: the store contract, the entry and event shapes it carries, and
 * the backend registry, and the shapes of its optional relation reads. Ingest, promotion and
 * the retrieval index stay internal.
 */
export type { KnowledgeEntry, KnowledgeRelation, Scope } from './entry.js';
export type { KnowledgeEvent, KnowledgeEventKind } from './log.js';
export type {
  DistancedGraph,
  Graph,
  GraphEdge,
  GraphSelection,
  RelatedHit,
  RelatedOptions,
  RelationDirection,
} from './retrieval/types.js';
export {
  KnowledgeBackendError,
  openKnowledgeStore,
  registerKnowledgeBackend,
  WRITE_KINDS,
  type CreateOptions,
  type GetOptions,
  type KnowledgeBackendContext,
  type KnowledgeBackendFactory,
  type KnowledgeBackendRegistry,
  type KnowledgeBackendSelection,
  type KnowledgeRoots,
  type KnowledgeStore,
  type KnowledgeStoreRoots,
  type ListScope,
  type RawStoredEntry,
  type StoreScope,
  type StoredEntry,
  type WriteKind,
  type WriteOp,
  type WriteOptions,
  type WriteResult,
} from './knowledge-store.js';
export {
  knowledgeGet,
  knowledgeGraph,
  knowledgeQuery,
  knowledgeRelated,
  knowledgeTree,
  readKnowledgeGraph,
  readKnowledgeRelated,
  MAX_GRAPH_DEPTH,
  MAX_GRAPH_NODES,
  StoreReadUnsupportedError,
  type BoundedGraph,
  type KnowledgeEntryDetail,
  type KnowledgeGraphRequest,
  type KnowledgeRelationRow,
  type KnowledgeTree,
  type KnowledgeTreeRequest,
  type NodeSummary,
  type ProofKind,
  type KnowledgeQueryRequest,
} from './read-seam.js';
